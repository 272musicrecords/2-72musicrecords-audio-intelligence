import asyncio
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from knowledge_store import KnowledgeStore
from review_runtime import ReviewContractError, run_review_team, validate_evidence_package
from review_orchestrator import load_team_manifest


def sample_package():
    inputs = []
    for input_id, role in [("mix", "full_mix"), ("vox", "vocal_stem"), ("beat", "beat_stem"), ("kick", "instrument_stem")]:
        inputs.append({
            "input_id": input_id, "role": role, "sample_rate_hz": 48000,
            "channels": 2 if role != "vocal_stem" else 1, "duration_seconds": 30.0,
            "sample_count": 1440000,
        })
    for item in inputs:
        if item["role"] in {"vocal_stem", "beat_stem"}:
            item["time_origin_seconds"] = 0.0
            item["alignment_group"] = "session-export-001"
    return {
        "schema_version": "1.0.0",
        "analysis_id": "TEST-ANALYSIS-001",
        "engine": {"name": "272MusicRecords Audio Intelligence DSP Core", "version": "0.1.0"},
        "audio_inputs": inputs,
        "available_inputs": ["full_mix", "vocal_stem", "beat_stem", "instrument_stem"],
        "alignment": {"status": "verified", "method": "test fixture exact sample alignment", "input_ids": ["vox", "beat"], "limitations": []},
        "evidence_items": [
            {
                "evidence_id": "E-MIX-PEAK", "domain": "sample_peak", "metric": "sample_peak",
                "evidence_type": "measured", "value": 0.9, "unit": "linear",
                "method": "test fixture", "input_id": "mix", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-INVALID", "domain": "true_peak", "metric": "true_peak",
                "evidence_type": "measured", "method": "not calculated", "input_id": "mix",
                "valid": False, "limitations": ["True peak is not implemented yet."],
            },
            {
                "evidence_id": "E-D02", "domain": "recording_noise", "metric": "noise_floor",
                "evidence_type": "measured", "value": -70.0, "unit": "dBFS",
                "method": "test fixture", "input_id": "vox", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D03", "domain": "vocal_fundamental", "metric": "fundamental_energy",
                "evidence_type": "measured", "value": 0.1, "unit": "linear",
                "method": "test fixture", "input_id": "vox", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D04", "domain": "compression", "metric": "dynamic_variation",
                "evidence_type": "measured", "value": 3.0, "unit": "dB",
                "method": "test fixture", "input_id": "vox", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D05", "domain": "beat_vocal", "metric": "relative_band_level",
                "evidence_type": "measured", "value": 2.0, "unit": "dB",
                "method": "test fixture", "input_id": "beat", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D06", "domain": "reverb", "metric": "reverb_tail_energy",
                "evidence_type": "measured", "value": 0.02, "unit": "linear",
                "method": "test fixture", "input_id": "vox", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D07", "domain": "stereo_width", "metric": "stereo_width_indicator",
                "evidence_type": "measured", "value": 0.7, "unit": "ratio",
                "method": "test fixture", "input_id": "mix", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D08", "domain": "saturation", "metric": "harmonic_energy",
                "evidence_type": "measured", "value": 0.03, "unit": "linear",
                "method": "test fixture", "input_id": "mix", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D09", "domain": "integrated_loudness", "metric": "integrated_loudness",
                "evidence_type": "measured", "value": -14.0, "unit": "LUFS",
                "method": "test fixture", "input_id": "mix", "valid": True, "limitations": [],
            },
            {
                "evidence_id": "E-D10", "domain": "delivery_integrity", "metric": "checksum_validity",
                "evidence_type": "measured", "value": 1.0, "unit": "ratio",
                "method": "test fixture", "input_id": "mix", "valid": True, "limitations": [],
            },
        ],
    }


class ReviewRuntimeTests(unittest.IsolatedAsyncioTestCase):
    async def test_full_hierarchy_executes_101_contexts_in_order(self):
        manifest = load_team_manifest()
        package = sample_package()
        # This hierarchy test exercises all 101 provider contexts. Supply one
        # deterministic synthetic measurement for every registered department
        # domain so no specialist is skipped for lack of fixture evidence.
        covered_domains = {item["domain"] for item in package["evidence_items"]}
        for department in manifest["departments"]:
            required = set(department["required_inputs"])
            if required == {"any_audio_input"}:
                input_id = "mix"
            elif "vocal_stem" in required:
                input_id = "vox"
            elif "beat_stem" in required:
                input_id = "beat"
            else:
                input_id = "mix"
            for domain in department.get("evidence_domains", []):
                if domain in covered_domains:
                    continue
                package["evidence_items"].append({
                    "evidence_id": f"E-FIXTURE-{domain.upper()}",
                    "domain": domain,
                    "metric": domain,
                    "evidence_type": "measured",
                    "value": 0.0,
                    "unit": "fixture",
                    "method": "deterministic unit-test fixture",
                    "input_id": input_id,
                    "valid": True,
                    "limitations": ["Synthetic fixture value; not an audio measurement."],
                })
                covered_domains.add(domain)
        calls = []
        progress_events = []
        public_role_id = manifest["departments"][2]["specialists"][0]["role_id"]
        public_note = {
            "note_id": "PUBLIC-D03-001",
            "role_id": public_role_id,
            "title": "Source-grounded vocal analysis note",
            "claim": "Treat the cited reference as background knowledge and verify the actual signal with measured evidence.",
            "domain": "vocal_tonality",
            "confidence": 0.9,
            "limitations": ["This note does not replace listening or measurement."],
            "source_refs": [{
                "source_id": "EBU-R128",
                "title": "EBU R 128",
                "url": "https://tech.ebu.ch/publications/r128",
            }],
        }
        research_fixture = {
            "status": "loaded",
            "generated_at_utc": "2027-01-01T00:00:00Z",
            "model_name": "Qwen3-4B-GGUF-Q4_K_M",
            "source_count": 1,
            "approved_note_count": 1,
            "role_knowledge": {public_role_id: [public_note]},
            "references": [{
                "source_id": "EBU-R128",
                "url": "https://tech.ebu.ch/publications/r128",
                "content_sha256": "fixture",
            }],
        }

        async def fake_provider(request):
            calls.append(request["role"]["role_id"])
            phase = request["phase"]
            role = request["role"]
            if phase == "specialist":
                if role["role_id"] == public_role_id:
                    self.assertEqual(
                        request["payload"]["public_research_knowledge"][0]["note_id"],
                        "PUBLIC-D03-001",
                    )
                scoped_items = request["payload"]["evidence_package"]["evidence_items"]
                valid_ids = set(request["payload"]["valid_measurement_evidence_ids"])
                supported_items = [
                    item for item in scoped_items
                    if item["evidence_id"] in valid_ids
                ]
                self.assertTrue(supported_items)
                if role["department_id"] == "D03" and request["payload"]["approved_knowledge"]:
                    self.assertEqual(request["payload"]["approved_knowledge"][0]["version"], 1)
                return {
                    "role_id": role["role_id"], "department_id": role["department_id"],
                    "status": "no_finding", "summary": "No supported finding in supplied evidence.",
                    "evidence_ids": [supported_items[0]["evidence_id"]], "findings": [],
                    "limitations": [],
                }
            if phase == "department_lead":
                dept = next(d for d in manifest["departments"] if d["department_id"] == role["department_id"])
                if role["department_id"] == "D03":
                    self.assertTrue(any(
                        item["note_id"] == "PUBLIC-D03-001"
                        for item in request["payload"]["public_research_knowledge"]
                    ))
                return {
                    "role_id": role["role_id"], "department_id": role["department_id"],
                    "status": "completed",
                    "specialist_role_ids": [s["role_id"] for s in dept["specialists"]],
                    "specialist_completion": [
                        {"role_id": x["role_id"], "execution_status": x["execution_status"], "review_status": x["review_status"]}
                        for x in request["payload"]["specialist_reviews"]
                    ],
                    "summary": "All nine specialist reviews completed.",
                    "accepted_finding_ids": [], "rejected_findings": [], "conflicts": [],
                    "evidence_ids": [], "limitations": [],
                }
            counts = request["payload"]["expected_completion_if_final_review_succeeds"]
            self.assertTrue(any(
                item["note_id"] == "PUBLIC-D03-001"
                for item in request["payload"]["public_research_knowledge"]
            ))
            return {
                "role_id": "CHIEF-001", "status": "completed",
                "department_lead_role_ids": [d["lead"]["role_id"] for d in manifest["departments"]],
                "completion": counts, "readiness": "ready_for_engineer_review",
                "summary": "The simulated review hierarchy completed its structured checks.",
                "cross_domain_conflicts": [], "evidence_ids": [], "limitations": [],
            }

        with tempfile.TemporaryDirectory() as temp_dir:
            knowledge_store = KnowledgeStore(Path(temp_dir) / "knowledge.db")
            knowledge_store.add_proposal({
                "proposal_id": "P-RUNTIME-001",
                "knowledge_id": "vocal-fundamental-baseline",
                "title": "Vocal fundamental review note",
                "claim": "Use the supplied evidence; confirm any perceptual conclusion by listening.",
                "domain": "vocal_tonality",
                "status": "pending",
                "evidence_ids": ["E-D03"],
                "sources": [{
                    "title": "Approved technical reference",
                    "url": "https://example.com/vocal-reference",
                    "retrieved_at_utc": "2026-12-30T12:00:00Z",
                    "source_type": "official_manual",
                }],
                "validation": {
                    "test_required": True,
                    "test_status": "passed",
                    "test_reference": "tests/reference_audio/VOCAL-001",
                    "notes": "Controlled reference test passed.",
                },
                "created_at_utc": "2026-12-30T12:00:00Z",
            })
            knowledge_store.approve("P-RUNTIME-001", "local-user")

            with patch("review_runtime._load_public_research", return_value=research_fixture):
                result = await run_review_team(
                    package, fake_provider, manifest=manifest, max_concurrency=3,
                    knowledge_store=knowledge_store, progress_callback=progress_events.append,
                )
            expected_role_ids = {manifest['chief']['role_id']}
            for department in manifest['departments']:
                expected_role_ids.add(department['lead']['role_id'])
                expected_role_ids.update(role['role_id'] for role in department['specialists'])
            self.assertEqual(len(expected_role_ids), 101)
            self.assertEqual(set(calls), expected_role_ids)
            self.assertTrue(all(calls.count(role_id) <= 2 for role_id in expected_role_ids))
            self.assertEqual({event["role_id"] for event in progress_events}, expected_role_ids)
            self.assertEqual(len(progress_events), 101)
            self.assertTrue(all(event["status"] == "completed" for event in progress_events))
            self.assertEqual(
                result["completion"]["completed"], 101,
                msg=str([state for state in result["role_states"] if state["status"] != "completed"]),
            )
            self.assertFalse(result["completion"]["partial"])
            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["knowledge_retrieval"]["status"], "loaded")
            self.assertEqual(result["knowledge_retrieval"]["unique_versions_presented"], 1)
            self.assertEqual(result["knowledge_retrieval"]["references"][0]["knowledge_id"], "vocal-fundamental-baseline")
            public_metadata = result["knowledge_retrieval"]["public_research"]
            self.assertEqual(public_metadata["status"], "loaded")
            self.assertEqual(public_metadata["approved_note_count"], 1)
            self.assertEqual(public_metadata["references"][0]["source_id"], "EBU-R128")


    async def test_missing_alignment_prevents_beat_vocal_specialists(self):
        package = sample_package()
        package["alignment"] = {"status": "not_verified", "limitations": ["No alignment proof."]}
        _, _, aligned = validate_evidence_package(package)
        self.assertFalse(aligned)
        manifest = load_team_manifest()
        plan_inputs = package["available_inputs"]
        from review_orchestrator import build_review_plan
        plan = build_review_plan(plan_inputs, manifest=manifest, alignment_verified=aligned)
        self.assertEqual(next(d for d in plan["departments"] if d["department_id"] == "D05")["ready_specialist_count"], 0)

    async def test_unknown_evidence_is_rejected_before_provider_call(self):
        package = sample_package()
        package["evidence_items"][0]["evidence_id"] = "E-INVALID"
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_raw_audio_is_not_accepted_in_ai_evidence_package(self):
        package = sample_package()
        package["raw_audio"] = "base64-audio-placeholder"
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_mismatched_stem_sample_rates_rejected(self):
        package = sample_package()
        package["audio_inputs"][2]["sample_rate_hz"] = 44100
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_misaligned_stem_sample_counts_rejected(self):
        package = sample_package()
        package["audio_inputs"][2]["sample_count"] -= 1
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_mismatched_stem_time_origin_rejected(self):
        package = sample_package()
        package["audio_inputs"][2]["time_origin_seconds"] = 0.25
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_different_alignment_groups_rejected(self):
        package = sample_package()
        package["audio_inputs"][2]["alignment_group"] = "different-session"
        with self.assertRaises(ReviewContractError):
            validate_evidence_package(package)

    async def test_invalid_measured_evidence_cannot_be_used_as_numeric_finding(self):
        package = sample_package()
        manifest = load_team_manifest()
        role = manifest["departments"][0]["specialists"][0]
        from review_orchestrator import validate_specialist_result
        result = {
            "role_id": role["role_id"], "department_id": role["department_id"],
            "status": "finding", "summary": "Claim without valid evidence.",
            "evidence_ids": ["E-INVALID"], "limitations": [],
            "findings": [{
                "finding_id": "F-1", "description": "Unmeasured true peak.", "severity": "high", "confidence": 0.7,
                "evidence_type": "measured", "evidence_ids": ["E-INVALID"],
                "limitations": ["True peak unavailable."], "validation_step": "Measure true peak.",
            }],
        }
        with self.assertRaises(ReviewContractError):
            validate_specialist_result(result, {"E-MIX-PEAK", "E-INVALID"}, manifest, {"E-MIX-PEAK"})


if __name__ == "__main__":
    unittest.main()
