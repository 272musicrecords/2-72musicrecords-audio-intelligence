import json
import tempfile
import unittest
from pathlib import Path

from review_orchestrator import (
    ReviewContractError, build_review_plan, load_team_manifest,
    summarize_review_completion, validate_chief_result, validate_department_result,
    validate_specialist_result,
)


class ReviewOrchestratorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = load_team_manifest()
        cls.departments = cls.manifest["departments"]
        cls.specialist = cls.departments[0]["specialists"][0]

    def test_manifest_has_exactly_101_unique_contexts(self):
        role_ids = [self.manifest["chief"]["role_id"]]
        for department in self.departments:
            role_ids.append(department["lead"]["role_id"])
            role_ids.extend(role["role_id"] for role in department["specialists"])
        self.assertEqual(len(role_ids), 101)
        self.assertEqual(len(set(role_ids)), 101)
        self.assertEqual(sum(len(d["specialists"]) for d in self.departments), 90)

    def test_manifest_rejects_wrong_team_size(self):
        broken = dict(self.manifest)
        broken["total_review_contexts"] = 100
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "manifest.json"
            path.write_text(json.dumps(broken), encoding="utf-8")
            with self.assertRaises(ReviewContractError):
                load_team_manifest(path)

    def test_full_mix_only_marks_beat_vocal_department_missing(self):
        plan = build_review_plan({"full_mix"}, max_concurrency=3, manifest=self.manifest)
        integration = next(d for d in plan["departments"] if d["department_id"] == "D05")
        self.assertEqual(integration["ready_specialist_count"], 0)
        self.assertEqual(integration["insufficient_input_specialist_count"], 9)
        self.assertEqual(plan["chief_job"]["status"], "ready")
        self.assertTrue(all(len(batch["role_ids"]) <= 3 for batch in plan["specialist_batches"]))

    def test_vocal_and_beat_make_integration_department_runnable(self):
        plan = build_review_plan({"vocal_stem", "beat_stem"}, manifest=self.manifest, alignment_verified=True)
        integration = next(d for d in plan["departments"] if d["department_id"] == "D05")
        self.assertEqual(integration["ready_specialist_count"], 9)
        self.assertEqual(integration["lead_status"], "ready")

    def test_vocal_beat_stems_without_alignment_verification_are_not_run(self):
        plan = build_review_plan({"vocal_stem", "beat_stem"}, manifest=self.manifest)
        integration = next(d for d in plan["departments"] if d["department_id"] == "D05")
        self.assertEqual(integration["ready_specialist_count"], 0)
        self.assertEqual(integration["insufficient_input_specialist_count"], 9)
        states = [s for s in plan["specialist_states"] if s["role_id"].startswith("SPEC-037")]
        self.assertEqual(states[0]["missing_inputs"], ["verified_stem_alignment"])

    def test_unknown_input_is_rejected(self):
        with self.assertRaises(ReviewContractError):
            build_review_plan({"mystery_track"}, manifest=self.manifest)

    def test_invalid_concurrency_is_rejected(self):
        with self.assertRaises(ReviewContractError):
            build_review_plan({"full_mix"}, max_concurrency=0, manifest=self.manifest)

    def test_valid_specialist_result(self):
        result = {
            "role_id": self.specialist["role_id"], "department_id": self.specialist["department_id"],
            "status": "finding", "summary": "One measured sample-peak finding.", "limitations": [],
            "evidence_ids": ["ev.sample_peak"],
            "findings": [{
                "finding_id": "F-001", "evidence_type": "measured", "severity": "medium", "confidence": 0.9,
                "description": "Sample peak exceeds the configured review threshold.",
                "evidence_ids": ["ev.sample_peak"], "limitations": ["Sample peak is not true peak."],
                "validation_step": "Check the original audio and meters in the DAW.",
                "recommendation": {"action": "Check the source gain.", "manual_only": True, "settings": []},
            }],
        }
        validate_specialist_result(result, {"ev.sample_peak"}, self.manifest)

    def test_valid_specialist_result_with_finite_time_range_and_setting(self):
        result = {
            "role_id": self.specialist["role_id"], "department_id": self.specialist["department_id"],
            "status": "finding", "summary": "A finding with bounded numeric values.", "limitations": [],
            "evidence_ids": ["ev.sample_peak"],
            "findings": [{
                "finding_id": "F-VALID-FINITE", "evidence_type": "measured", "severity": "medium", "confidence": 0.9,
                "description": "A finite measured finding.", "evidence_ids": ["ev.sample_peak"],
                "limitations": [], "validation_step": "Check the original audio in the DAW.",
                "time_range_seconds": {"start": 0.0, "end": 1.25},
                "recommendation": {
                    "action": "Review the source gain.", "manual_only": True,
                    "settings": [{"parameter": "threshold", "value": -6.0, "unit": "dB"}],
                },
            }],
        }
        validate_specialist_result(result, {"ev.sample_peak"}, self.manifest)

    def test_non_finite_recommendation_setting_is_rejected(self):
        result = {
            "role_id": self.specialist["role_id"], "department_id": self.specialist["department_id"],
            "status": "finding", "summary": "A finding with a non-finite setting.", "limitations": [],
            "evidence_ids": ["ev.sample_peak"],
            "findings": [{
                "finding_id": "F-INVALID-NON-FINITE", "evidence_type": "measured", "severity": "medium", "confidence": 0.9,
                "description": "A measured finding.", "evidence_ids": ["ev.sample_peak"],
                "limitations": [], "validation_step": "Check the original audio in the DAW.",
                "recommendation": {
                    "action": "Review the source gain.", "manual_only": True,
                    "settings": [{"parameter": "threshold", "value": float("inf"), "unit": "dB"}],
                },
            }],
        }
        with self.assertRaises(ReviewContractError):
            validate_specialist_result(result, {"ev.sample_peak"}, self.manifest)

    def test_unknown_evidence_is_rejected(self):
        result = {
            "role_id": self.specialist["role_id"], "department_id": self.specialist["department_id"],
            "status": "finding", "summary": "Unsupported claim.", "limitations": [],
            "evidence_ids": ["ev.not-real"],
            "findings": [{
                "finding_id": "F-002", "evidence_type": "measured", "severity": "high", "confidence": 0.8,
                "description": "Unsupported claim.", "evidence_ids": ["ev.not-real"],
                "limitations": [], "validation_step": "Review evidence.",
            }],
        }
        with self.assertRaises(ReviewContractError):
            validate_specialist_result(result, {"ev.sample_peak"}, self.manifest)

    def test_measured_finding_without_evidence_is_rejected(self):
        result = {
            "role_id": self.specialist["role_id"], "department_id": self.specialist["department_id"],
            "status": "finding", "summary": "Evidence-free claim.", "limitations": [],
            "evidence_ids": [],
            "findings": [{
                "finding_id": "F-003", "evidence_type": "measured", "severity": "high", "confidence": 0.8,
                "description": "Evidence-free claim.", "evidence_ids": [],
                "limitations": [], "validation_step": "Review evidence.",
            }],
        }
        with self.assertRaises(ReviewContractError):
            validate_specialist_result(result, set(), self.manifest)

    def test_department_lead_must_account_for_all_nine_specialists(self):
        department = self.departments[0]
        specialist_results = [
            {"role_id": role["role_id"], "execution_status": "completed", "review_status": "no_finding",
             "result": {"status": "no_finding"}}
            for role in department["specialists"]
        ]
        result = {
            "role_id": department["lead"]["role_id"], "department_id": department["department_id"],
            "status": "completed",
            "specialist_role_ids": [role["role_id"] for role in department["specialists"]],
            "summary": "All nine reviews were accounted for.",
            "accepted_finding_ids": [], "rejected_findings": [], "conflicts": [],
            "evidence_ids": [], "limitations": [],
            "specialist_completion": [
                {"role_id": item["role_id"], "execution_status": item["execution_status"], "review_status": item["review_status"]}
                for item in specialist_results
            ],
        }
        validate_department_result(result, department, specialist_results)
        with self.assertRaises(ReviewContractError):
            validate_department_result(result, department, specialist_results[:-1])
        specialist_results[0]["execution_status"] = "insufficient_input"
        specialist_results[0]["review_status"] = "insufficient_input"
        specialist_results[0]["result"]["status"] = "insufficient_input"
        result["specialist_completion"][0]["execution_status"] = "insufficient_input"
        result["specialist_completion"][0]["review_status"] = "insufficient_input"
        with self.assertRaises(ReviewContractError):
            validate_department_result(result, department, specialist_results)
        result["status"] = "partial"
        validate_department_result(result, department, specialist_results)

    def test_completion_accounting_requires_all_101_roles(self):
        role_states = [{"role_id": self.manifest["chief"]["role_id"], "status": "completed"}]
        for department in self.departments:
            role_states.append({"role_id": department["lead"]["role_id"], "status": "completed"})
            role_states.extend({"role_id": role["role_id"], "status": "completed"} for role in department["specialists"])
        complete = summarize_review_completion(role_states, self.manifest)
        self.assertEqual(complete["total"], 101)
        self.assertFalse(complete["partial"])
        role_states[-1]["status"] = "skipped"
        partial = summarize_review_completion(role_states, self.manifest)
        self.assertTrue(partial["partial"])
        self.assertEqual(partial["skipped"], 1)
        with self.assertRaises(ReviewContractError):
            summarize_review_completion(role_states[:-1], self.manifest)

    def test_chief_must_account_for_all_ten_department_leads(self):
        result = {
            "role_id": self.manifest["chief"]["role_id"], "status": "completed",
            "department_lead_role_ids": [department["lead"]["role_id"] for department in self.departments],
            "completion": {"total": 101, "completed": 101, "failed": 0, "timed_out": 0, "skipped": 0, "insufficient_input": 0, "partial": False},
            "readiness": "ready_for_engineer_review", "summary": "All roles completed.",
            "cross_domain_conflicts": [], "evidence_ids": [], "limitations": [],
        }
        validate_chief_result(result, self.manifest)
        result["department_lead_role_ids"].pop()
        with self.assertRaises(ReviewContractError):
            validate_chief_result(result, self.manifest)
        result["department_lead_role_ids"] = [department["lead"]["role_id"] for department in self.departments]
        result["completion"]["skipped"] = 1
        with self.assertRaises(ReviewContractError):
            validate_chief_result(result, self.manifest)


if __name__ == "__main__":
    unittest.main()
