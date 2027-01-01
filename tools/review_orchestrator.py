"""Deterministic planning and validation for the 101-role audio review team."""
from __future__ import annotations

import os
import argparse
import json
import math
from pathlib import Path
from typing import Any

DEFAULT_ROOT = Path(os.environ.get("AIA_RESOURCE_ROOT", Path(__file__).resolve().parents[1])).resolve()
DEFAULT_MANIFEST = DEFAULT_ROOT / "config" / "review-team.json"
VALID_STATUSES = {"no_finding", "finding", "listening_required", "insufficient_input"}
VALID_EVIDENCE_TYPES = {"measured", "inferred", "listening_required"}


class ReviewContractError(ValueError):
    """Raised when a review manifest or model result violates the review contract."""


def load_team_manifest(path: Path | str = DEFAULT_MANIFEST) -> dict[str, Any]:
    try:
        manifest = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ReviewContractError(f"Cannot load review-team manifest: {exc}") from exc

    departments = manifest.get("departments")
    if manifest.get("schema_version") != "1.0.0" or not isinstance(departments, list):
        raise ReviewContractError("Unsupported or malformed review-team manifest.")
    if len(departments) != 10 or manifest.get("total_review_contexts") != 101:
        raise ReviewContractError("The review team must contain 10 departments and 101 contexts.")

    role_ids = [manifest.get("chief", {}).get("role_id")]
    for department in departments:
        specialists = department.get("specialists", [])
        lead = department.get("lead", {})
        if len(specialists) != 9 or not lead.get("role_id"):
            raise ReviewContractError(f"Department {department.get('department_id')} must have one lead and nine specialists.")
        role_ids.append(lead["role_id"])
        role_ids.extend(role.get("role_id") for role in specialists)

    if len(role_ids) != 101 or len(set(role_ids)) != 101 or None in role_ids:
        raise ReviewContractError("Role IDs must be unique and total exactly 101.")
    return manifest


def _inputs_satisfied(required: list[str], available: set[str]) -> bool:
    if required == ["any_audio_input"]:
        return bool({"full_mix", "vocal_stem", "beat_stem", "instrument_stem"} & available)
    return set(required).issubset(available)


def build_review_plan(
    available_inputs: set[str] | list[str],
    max_concurrency: int = 3,
    manifest: dict[str, Any] | None = None,
    alignment_verified: bool = False,
) -> dict[str, Any]:
    """Plan all role contexts and schedule eligible specialists in bounded batches.

    Inputs are explicit source types, not claims that a stem has been separated.
    Missing-input roles remain visible in the plan as insufficient_input.
    """
    if not isinstance(max_concurrency, int) or isinstance(max_concurrency, bool) or max_concurrency < 1:
        raise ReviewContractError("max_concurrency must be a positive integer.")
    team = manifest or load_team_manifest()
    available = set(available_inputs)
    allowed_inputs = {"full_mix", "vocal_stem", "beat_stem", "instrument_stem"}
    unknown = available - allowed_inputs
    if unknown:
        raise ReviewContractError(f"Unsupported input types: {sorted(unknown)}")

    departments_out, specialist_batches, specialist_states, department_lead_jobs = [], [], [], []
    for department in team["departments"]:
        ready, unavailable = [], []
        for role in department["specialists"]:
            required = department["required_inputs"]
            if required == ["any_audio_input"]:
                missing = [] if _inputs_satisfied(required, available) else ["one_audio_input"]
            else:
                missing = sorted(set(required) - available)
            if department["department_id"] == "D05" and not alignment_verified:
                missing.append("verified_stem_alignment")
            if not missing:
                ready.append(role["role_id"])
                specialist_states.append({"role_id": role["role_id"], "status": "ready"})
            else:
                unavailable.append(role["role_id"])
                specialist_states.append({"role_id": role["role_id"], "status": "insufficient_input", "missing_inputs": missing})

        chunks = [ready[i:i + max_concurrency] for i in range(0, len(ready), max_concurrency)]
        for batch_index, chunk in enumerate(chunks, start=1):
            specialist_batches.append({"department_id": department["department_id"], "batch_index": batch_index, "role_ids": chunk})

        lead_status = "ready" if ready else "insufficient_input"
        department_lead_jobs.append({
            "role_id": department["lead"]["role_id"],
            "department_id": department["department_id"],
            "status": lead_status,
            "after_specialist_roles": ready + unavailable,
        })
        departments_out.append({
            "department_id": department["department_id"],
            "name": department["name"],
            "ready_specialist_count": len(ready),
            "insufficient_input_specialist_count": len(unavailable),
            "lead_status": lead_status,
        })

    runnable_departments = sum(job["status"] == "ready" for job in department_lead_jobs)
    return {
        "team_id": team["team_id"],
        "total_review_contexts": 101,
        "available_inputs": sorted(available),
        "alignment_verified": alignment_verified,
        "specialist_batch_size": max_concurrency,
        "specialist_batches": specialist_batches,
        "specialist_states": specialist_states,
        "departments": departments_out,
        "department_lead_jobs": department_lead_jobs,
        "chief_job": {
            "role_id": team["chief"]["role_id"],
            "status": "ready" if runnable_departments else "insufficient_input",
            "after_department_leads": [job["role_id"] for job in department_lead_jobs],
        },
        "completion_rule": "A complete sign-off requires every required specialist, department lead and the Chief to complete successfully. Otherwise the report is partial.",
    }


def validate_specialist_result(
    result: dict[str, Any],
    evidence_ids: set[str] | list[str],
    manifest: dict[str, Any] | None = None,
    valid_evidence_ids: set[str] | list[str] | None = None,
) -> None:
    """Reject unknown roles, malformed findings and evidence references."""
    team = manifest or load_team_manifest()
    specialist_roles = {
        role["role_id"]: department["department_id"]
        for department in team["departments"]
        for role in department["specialists"]
    }
    if not isinstance(result, dict):
        raise ReviewContractError("Specialist result must be an object.")
    allowed_result_keys = {"role_id", "department_id", "status", "summary", "evidence_ids", "missing_inputs", "findings", "limitations"}
    if set(result) - allowed_result_keys or not allowed_result_keys.issuperset(result):
        raise ReviewContractError("Specialist result contains unsupported or missing contract fields.")
    required_result_keys = {"role_id", "department_id", "status", "summary", "evidence_ids", "findings", "limitations"}
    if not required_result_keys.issubset(result):
        raise ReviewContractError("Specialist result is missing required fields.")
    role_id = result.get("role_id")
    if not isinstance(role_id, str) or role_id not in specialist_roles:
        raise ReviewContractError("Result role_id is not a registered specialist.")
    if result.get("department_id") != specialist_roles[role_id]:
        raise ReviewContractError("Specialist result references the wrong department.")

    if not isinstance(result.get("summary"), str) or not result["summary"].strip():
        raise ReviewContractError("Specialist result needs a non-empty summary.")
    if not isinstance(result.get("limitations"), list) or any(not isinstance(item, str) for item in result["limitations"]):
        raise ReviewContractError("Specialist result needs a string limitations list.")
    status = result.get("status")
    if status not in VALID_STATUSES:
        raise ReviewContractError("Unsupported specialist status.")
    findings = result.get("findings", [])
    if not isinstance(findings, list):
        raise ReviewContractError("findings must be a list.")
    if status == "finding" and not findings:
        raise ReviewContractError("A finding status requires at least one finding.")
    if status != "finding" and findings:
        raise ReviewContractError("Only a finding status may contain findings.")
    if status == "insufficient_input":
        missing_inputs = result.get("missing_inputs")
        if not isinstance(missing_inputs, list) or not missing_inputs or any(not isinstance(item, str) or not item for item in missing_inputs):
            raise ReviewContractError("insufficient_input requires a non-empty missing_inputs list.")
    if status == "listening_required" and not result["limitations"]:
        raise ReviewContractError("listening_required must explain its listening limitations.")

    known_evidence = set(evidence_ids)
    result_evidence = result.get("evidence_ids", [])
    if (
        not isinstance(result_evidence, list)
        or any(not isinstance(item, str) or not item for item in result_evidence)
        or len(result_evidence) != len(set(result_evidence))
        or not set(result_evidence).issubset(known_evidence)
    ):
        raise ReviewContractError("Result contains invalid, duplicate or unknown evidence IDs.")
    if status == "no_finding":
        if not result_evidence:
            raise ReviewContractError("no_finding requires evidence that was actually reviewed.")
        if valid_evidence_ids is not None and not set(result_evidence).intersection(set(valid_evidence_ids)):
            raise ReviewContractError("no_finding requires at least one valid measured evidence item.")

    finding_ids: set[str] = set()
    for finding in findings:
        if not isinstance(finding, dict):
            raise ReviewContractError("Each finding must be an object.")
        allowed_finding_keys = {"finding_id", "evidence_type", "description", "evidence_ids", "severity", "confidence", "time_range_seconds", "limitations", "recommendation", "validation_step"}
        required_finding_keys = {"finding_id", "evidence_type", "description", "evidence_ids", "severity", "confidence", "limitations", "validation_step"}
        if set(finding) - allowed_finding_keys or not required_finding_keys.issubset(finding):
            raise ReviewContractError("Finding contains unsupported or missing contract fields.")
        if not isinstance(finding.get("finding_id"), str) or not finding["finding_id"].strip():
            raise ReviewContractError("Each finding needs a stable finding_id.")
        if finding["finding_id"] in finding_ids:
            raise ReviewContractError("Finding IDs must be unique within a specialist result.")
        finding_ids.add(finding["finding_id"])
        if not isinstance(finding.get("description"), str) or not finding["description"].strip():
            raise ReviewContractError("Each finding needs a non-empty description.")
        if not isinstance(finding.get("limitations"), list) or any(not isinstance(item, str) for item in finding["limitations"]) or not isinstance(finding.get("validation_step"), str) or not finding["validation_step"].strip():
            raise ReviewContractError("Each finding needs limitations and a non-empty validation step.")
        if finding.get("severity") not in {"critical", "high", "medium", "low", "informational"}:
            raise ReviewContractError("Each finding needs a valid severity.")
        confidence = finding.get("confidence")
        if isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1:
            raise ReviewContractError("Each finding needs a confidence value between zero and one.")
        time_range = finding.get("time_range_seconds")
        if time_range is not None:
            if not isinstance(time_range, dict):
                raise ReviewContractError("Finding time range must be an object.")
            start, end = time_range.get("start"), time_range.get("end")
            if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in (start, end)) or start < 0 or end < start:
                raise ReviewContractError("Finding time range must be finite, non-negative and ordered.")
        if finding.get("evidence_type") not in VALID_EVIDENCE_TYPES:
            raise ReviewContractError("Unsupported evidence_type.")
        references = finding.get("evidence_ids", [])
        if (
            not isinstance(references, list)
            or any(not isinstance(item, str) or not item for item in references)
            or len(references) != len(set(references))
            or not set(references).issubset(known_evidence)
        ):
            raise ReviewContractError("Finding contains invalid, duplicate or unknown evidence IDs.")
        if finding["evidence_type"] in {"measured", "inferred"} and not references:
            raise ReviewContractError("Measured/inferred findings require evidence references.")
        if finding["evidence_type"] == "measured" and valid_evidence_ids is not None:
            if not set(references).issubset(set(valid_evidence_ids)):
                raise ReviewContractError("Measured findings may cite only valid numeric DSP evidence.")
        if not set(references).issubset(set(result_evidence)):
            raise ReviewContractError("Finding references must also appear in result evidence_ids.")
        if finding["evidence_type"] == "listening_required" and not finding.get("limitations"):
            raise ReviewContractError("Listening-required findings must state their limitations.")
        recommendation = finding.get("recommendation")
        if recommendation is not None:
            if not isinstance(recommendation, dict):
                raise ReviewContractError("recommendation must be an object.")
            recommendation_keys = {"action", "target_source", "rationale", "manual_only", "settings"}
            if set(recommendation) - recommendation_keys or not {"action", "rationale", "manual_only"}.issubset(recommendation):
                raise ReviewContractError("Recommendation contains unsupported or missing fields.")
            if not isinstance(recommendation.get("action"), str) or not recommendation["action"].strip() or not isinstance(recommendation.get("rationale"), str) or not recommendation["rationale"].strip():
                raise ReviewContractError("Recommendation requires a non-empty action and rationale.")
            if recommendation.get("manual_only") is not True:
                raise ReviewContractError("Recommendations must be manual_only.")
            if not isinstance(recommendation.get("settings", []), list):
                raise ReviewContractError("Recommendation settings must be a list.")
            for setting in recommendation.get("settings", []):
                if not isinstance(setting, dict):
                    raise ReviewContractError("Each recommendation setting must be an object.")
                if set(setting) != {"parameter", "value", "unit"}:
                    raise ReviewContractError("Recommendation setting requires parameter, value and unit only.")
                if not isinstance(setting["parameter"], str) or not setting["parameter"].strip() or not isinstance(setting["unit"], str) or not setting["unit"].strip():
                    raise ReviewContractError("Recommendation parameter and unit must be non-empty strings.")
                value = setting.get("value")
                if not isinstance(value, (int, float)) or isinstance(value, bool):
                    raise ReviewContractError("Recommendation setting values must be numeric.")
                if not math.isfinite(value):
                    raise ReviewContractError("Recommendation setting values must be finite.")


def validate_department_result(
    result: dict[str, Any],
    department: dict[str, Any],
    specialist_results: list[dict[str, Any]],
    evidence_ids: set[str] | list[str] | None = None,
) -> None:
    """Ensure the lead accounts for all nine specialist executions and review states."""
    if not isinstance(result, dict):
        raise ReviewContractError("Department result must be an object.")
    allowed_department_keys = {"role_id", "department_id", "status", "specialist_role_ids", "summary", "accepted_finding_ids", "rejected_findings", "conflicts", "evidence_ids", "limitations", "specialist_completion"}
    if set(result) - allowed_department_keys or not allowed_department_keys.issubset(result):
        raise ReviewContractError("Department result contains unsupported or missing contract fields.")
    if result.get("role_id") != department["lead"]["role_id"]:
        raise ReviewContractError("Department result has the wrong lead role.")
    if result.get("department_id") != department["department_id"]:
        raise ReviewContractError("Department result has the wrong department.")
    if not isinstance(result.get("summary"), str) or not result["summary"].strip():
        raise ReviewContractError("Department summary must be non-empty.")
    if not isinstance(result.get("limitations"), list) or any(not isinstance(value, str) for value in result["limitations"]):
        raise ReviewContractError("Department limitations must be a string list.")
    expected = {role["role_id"] for role in department["specialists"]}
    if not isinstance(specialist_results, list) or len(specialist_results) != 9:
        raise ReviewContractError("Department lead must account for all nine specialists.")
    if any(not isinstance(item, dict) or not isinstance(item.get("role_id"), str) for item in specialist_results):
        raise ReviewContractError("Each specialist execution record needs a string role_id.")
    supplied = {item["role_id"] for item in specialist_results}
    if supplied != expected:
        raise ReviewContractError("Department lead must account for each registered specialist exactly once.")
    listed = result.get("specialist_role_ids", [])
    if not isinstance(listed, list) or len(listed) != 9 or any(not isinstance(value, str) for value in listed) or set(listed) != expected:
        raise ReviewContractError("Department summary must preserve all nine specialist role IDs.")

    allowed_execution = {"completed", "failed", "timed_out", "skipped", "insufficient_input"}
    allowed_review = {*VALID_STATUSES, "not_returned"}
    expected_completion = []
    for item in specialist_results:
        execution = item.get("execution_status")
        review = item.get("review_status")
        if execution not in allowed_execution or review not in allowed_review:
            raise ReviewContractError("Specialist completion record contains an unsupported status.")
        specialist_result = item.get("result")
        if execution == "completed":
            if review == "not_returned" or not isinstance(specialist_result, dict) or specialist_result.get("status") != review:
                raise ReviewContractError("Completed specialist execution must contain its matching review result.")
        elif execution == "insufficient_input":
            if review != "insufficient_input" or not isinstance(specialist_result, dict) or specialist_result.get("status") != "insufficient_input":
                raise ReviewContractError("Missing-input specialists must include an explicit insufficient-input record.")
        elif review != "not_returned" or specialist_result is not None:
            raise ReviewContractError("Failed/skipped specialist executions cannot claim a review result.")
        if execution == "insufficient_input" and review != "insufficient_input":
            raise ReviewContractError("Missing-input specialists must be marked insufficient_input.")
        expected_completion.append({
            "role_id": item["role_id"],
            "execution_status": execution,
            "review_status": review,
        })
    supplied_completion = result.get("specialist_completion")
    if not isinstance(supplied_completion, list) or len(supplied_completion) != 9:
        raise ReviewContractError("Department result must list the status of all nine specialists.")
    if any(not isinstance(entry, dict) or not isinstance(entry.get("role_id"), str) for entry in supplied_completion):
        raise ReviewContractError("Specialist completion entries need string role IDs.")
    completion_by_id = {entry["role_id"]: entry for entry in supplied_completion}
    if len(completion_by_id) != 9 or set(completion_by_id) != expected:
        raise ReviewContractError("Department result completion list must contain exactly its nine specialists.")
    for expected_entry in expected_completion:
        if completion_by_id[expected_entry["role_id"]] != expected_entry:
            raise ReviewContractError("Department result changed a specialist execution or review status.")

    all_specialist_findings: dict[str, str] = {}
    for item in specialist_results:
        specialist_result = item.get("result")
        if isinstance(specialist_result, dict):
            for finding in specialist_result.get("findings", []):
                if isinstance(finding, dict) and isinstance(finding.get("finding_id"), str):
                    if finding["finding_id"] in all_specialist_findings:
                        raise ReviewContractError("Finding IDs must be unique across the full department.")
                    all_specialist_findings[finding["finding_id"]] = item["role_id"]
    accepted = result.get("accepted_finding_ids", [])
    rejected = result.get("rejected_findings", [])
    if not isinstance(accepted, list) or any(not isinstance(value, str) for value in accepted) or len(accepted) != len(set(accepted)):
        raise ReviewContractError("accepted_finding_ids must be a unique string list.")
    if not set(accepted).issubset(set(all_specialist_findings)):
        raise ReviewContractError("Department lead accepted a finding that no specialist submitted.")
    if not isinstance(rejected, list):
        raise ReviewContractError("rejected_findings must be a list.")
    rejected_ids: set[str] = set()
    for item in rejected:
        if not isinstance(item, dict) or set(item) != {"finding_id", "origin_role_id", "reason"}:
            raise ReviewContractError("Rejected finding entries must match the strict schema.")
        finding_id = item.get("finding_id")
        origin_role_id = item.get("origin_role_id")
        if not isinstance(finding_id, str) or not isinstance(origin_role_id, str):
            raise ReviewContractError("Rejected finding IDs and origin roles must be strings.")
        if finding_id in rejected_ids or finding_id in accepted:
            raise ReviewContractError("A finding cannot be rejected twice or both accepted and rejected.")
        rejected_ids.add(finding_id)
        if finding_id not in all_specialist_findings or all_specialist_findings[finding_id] != origin_role_id:
            raise ReviewContractError("Rejected finding must point to its actual specialist origin.")
        if not isinstance(item.get("reason"), str) or not item["reason"].strip():
            raise ReviewContractError("Rejected findings need a reason.")
    conflicts = result.get("conflicts")
    if not isinstance(conflicts, list):
        raise ReviewContractError("conflicts must be a list.")
    for conflict in conflicts:
        if not isinstance(conflict, dict) or not isinstance(conflict.get("involved_role_ids"), list):
            raise ReviewContractError("Conflict records must identify involved specialist roles.")
        involved = conflict["involved_role_ids"]
        if any(not isinstance(value, str) for value in involved) or not involved or not set(involved).issubset(expected):
            raise ReviewContractError("Department conflict references a role outside its department.")
        if not isinstance(conflict.get("description"), str) or not isinstance(conflict.get("resolution"), str):
            raise ReviewContractError("Conflict records need a description and resolution.")
    department_evidence = result.get("evidence_ids", [])
    if not isinstance(department_evidence, list) or any(not isinstance(value, str) for value in department_evidence) or len(department_evidence) != len(set(department_evidence)):
        raise ReviewContractError("Department evidence_ids must be a unique string list.")
    if evidence_ids is not None and not set(department_evidence).issubset(set(evidence_ids)):
        raise ReviewContractError("Department summary contains unknown evidence IDs.")

    unavailable_count = sum(
        item["execution_status"] != "completed" or item["review_status"] == "insufficient_input"
        for item in specialist_results
    )
    all_unavailable = all(
        item["execution_status"] == "insufficient_input" or
        (item["execution_status"] == "completed" and item["review_status"] == "insufficient_input")
        for item in specialist_results
    )
    required_status = "insufficient_input" if all_unavailable else ("partial" if unavailable_count else "completed")
    if result.get("status") != required_status:
        raise ReviewContractError(f"Department status must be {required_status} for the supplied specialist completion states.")

def validate_chief_result(
    result: dict[str, Any],
    manifest: dict[str, Any] | None = None,
    evidence_ids: set[str] | list[str] | None = None,
) -> None:
    """Ensure the Chief review covers all ten department summaries."""
    team = manifest or load_team_manifest()
    if not isinstance(result, dict):
        raise ReviewContractError("Chief result must be an object.")
    allowed_chief_keys = {"role_id", "status", "department_lead_role_ids", "completion", "readiness", "summary", "cross_domain_conflicts", "evidence_ids", "limitations"}
    if set(result) - allowed_chief_keys or not allowed_chief_keys.issubset(result):
        raise ReviewContractError("Chief result contains unsupported or missing contract fields.")
    if result.get("role_id") != team["chief"]["role_id"]:
        raise ReviewContractError("Final review has the wrong Chief role.")
    if not isinstance(result.get("summary"), str) or not result["summary"].strip():
        raise ReviewContractError("Chief summary must be non-empty.")
    if result.get("readiness") not in {"ready_for_engineer_review", "review_required", "not_ready", "insufficient_data"}:
        raise ReviewContractError("Chief readiness status is unsupported.")
    if not isinstance(result.get("limitations"), list) or any(not isinstance(value, str) for value in result["limitations"]):
        raise ReviewContractError("Chief limitations must be a string list.")
    expected = {department["lead"]["role_id"] for department in team["departments"]}
    lead_ids = result.get("department_lead_role_ids", [])
    if not isinstance(lead_ids, list) or len(lead_ids) != 10:
        raise ReviewContractError("Chief review must list exactly ten department leads.")
    if any(not isinstance(value, str) for value in lead_ids):
        raise ReviewContractError("Department lead IDs must be strings.")
    supplied = set(lead_ids)
    if supplied != expected:
        raise ReviewContractError("Chief review must account for all ten department leads.")
    if result.get("status") not in {"completed", "partial"}:
        raise ReviewContractError("Unsupported Chief review status.")
    completion = result.get("completion")
    if not isinstance(completion, dict) or completion.get("total") != 101:
        raise ReviewContractError("Chief review must provide completion counts for all 101 contexts.")
    count_keys = ("completed", "failed", "timed_out", "skipped", "insufficient_input")
    counts = [completion.get(key) for key in count_keys]
    if any(not isinstance(value, int) or isinstance(value, bool) or value < 0 for value in counts):
        raise ReviewContractError("Chief completion counts must be non-negative integers.")
    if sum(counts) != 101:
        raise ReviewContractError("Chief completion counts must add up to 101.")
    complete = completion["completed"] == 101
    if (result["status"] == "completed") != complete:
        raise ReviewContractError("Chief status must be partial unless all 101 contexts completed.")
    if not isinstance(completion.get("partial"), bool) or completion["partial"] is not (not complete):
        raise ReviewContractError("Chief completion.partial must match the completion counts.")
    cross_conflicts = result.get("cross_domain_conflicts")
    if not isinstance(cross_conflicts, list):
        raise ReviewContractError("Chief cross_domain_conflicts must be a list.")
    for conflict in cross_conflicts:
        if not isinstance(conflict, dict) or set(conflict) != {"description", "involved_departments", "resolution"}:
            raise ReviewContractError("Chief conflict records must match the strict schema.")
        departments = conflict["involved_departments"]
        if not isinstance(departments, list) or any(not isinstance(value, str) for value in departments):
            raise ReviewContractError("Chief conflict departments must be string IDs.")
        if not set(departments).issubset({department["department_id"] for department in team["departments"]}):
            raise ReviewContractError("Chief conflict references an unknown department.")
    chief_evidence = result.get("evidence_ids", [])
    if not isinstance(chief_evidence, list) or any(not isinstance(value, str) for value in chief_evidence) or len(chief_evidence) != len(set(chief_evidence)):
        raise ReviewContractError("Chief evidence_ids must be a unique string list.")
    if evidence_ids is not None and not set(chief_evidence).issubset(set(evidence_ids)):
        raise ReviewContractError("Chief result contains unknown evidence IDs.")


def summarize_review_completion(
    role_states: list[dict[str, str]],
    manifest: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Count all 101 contexts and make partial completion impossible to hide."""
    team = manifest or load_team_manifest()
    expected = {team["chief"]["role_id"]}
    for department in team["departments"]:
        expected.add(department["lead"]["role_id"])
        expected.update(role["role_id"] for role in department["specialists"])
    if len(role_states) != 101 or any(not isinstance(item, dict) for item in role_states):
        raise ReviewContractError("Completion tracking must contain exactly 101 role states.")
    role_ids = [item.get("role_id") for item in role_states]
    if any(not isinstance(role_id, str) for role_id in role_ids):
        raise ReviewContractError("Every completion entry must have a string role_id.")
    if len(set(role_ids)) != 101 or set(role_ids) != expected:
        raise ReviewContractError("Completion tracking must contain each registered role exactly once.")
    allowed = {"completed", "failed", "timed_out", "skipped", "insufficient_input"}
    if any(item.get("status") not in allowed for item in role_states):
        raise ReviewContractError("A role has an unsupported completion status.")
    counts = {status: sum(item["status"] == status for item in role_states) for status in sorted(allowed)}
    counts["total"] = 101
    counts["partial"] = counts["completed"] != 101
    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description="Build an auditable 101-role review plan.")
    parser.add_argument(
        "--inputs", nargs="+", required=True,
        choices=["full_mix", "vocal_stem", "beat_stem", "instrument_stem"],
        help="Audio sources that are actually available to the local DSP engine.",
    )
    parser.add_argument("--max-concurrency", type=int, default=3)
    parser.add_argument("--alignment-verified", action="store_true", help="Only set after the vocal/beat stems are sample-aligned and validated.")
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--output", type=Path, help="Optional path for the JSON plan; stdout when omitted.")
    args = parser.parse_args()
    try:
        manifest = load_team_manifest(args.manifest)
        plan = build_review_plan(set(args.inputs), args.max_concurrency, manifest, alignment_verified=args.alignment_verified)
    except ReviewContractError as exc:
        parser.error(str(exc))
    rendered = json.dumps(plan, indent=2, ensure_ascii=False) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
    else:
        print(rendered, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
