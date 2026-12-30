import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).resolve().parents[2]
SCHEMA_DIR = ROOT / "schemas"


def load_schema(name):
    schema = json.loads((SCHEMA_DIR / name).read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


class ReviewSchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.specialist = load_schema("reviewer-result.schema.json")
        cls.evidence = load_schema("evidence-package.schema.json")
        cls.department = load_schema("department-result.schema.json")
        cls.chief = load_schema("chief-result.schema.json")
        cls.knowledge = load_schema("knowledge-proposal.schema.json")
        cls.team = load_schema("review-team.schema.json")

    def test_review_team_manifest_matches_exact_101_role_schema(self):
        manifest = json.loads((ROOT / "config" / "review-team.json").read_text(encoding="utf-8"))
        self.assertFalse(list(self.team.iter_errors(manifest)))
        role_ids = [manifest["chief"]["role_id"]]
        for department in manifest["departments"]:
            role_ids.append(department["lead"]["role_id"])
            role_ids.extend(role["role_id"] for role in department["specialists"])
        self.assertEqual(len(role_ids), 101)
        self.assertEqual(len(set(role_ids)), 101)

    def test_measured_finding_requires_evidence(self):
        result = {
            "role_id": "SPEC-001", "department_id": "D01", "status": "finding",
            "summary": "A test finding.", "evidence_ids": [],
            "findings": [{
                "finding_id": "F-1", "evidence_type": "measured", "severity": "medium", "confidence": 0.8,
                "description": "A measured claim.", "evidence_ids": [],
                "limitations": [], "validation_step": "Check the meter.",
            }],
            "limitations": [],
        }
        self.assertTrue(list(self.specialist.iter_errors(result)))

    def test_valid_listening_required_result(self):
        result = {
            "role_id": "SPEC-088", "department_id": "D10", "status": "listening_required",
            "summary": "Listening review is required: assess beat/vocal cohesion in the DAW.",
            "evidence_ids": [], "findings": [],
            "limitations": ["No perceptual listening occurred."],
        }
        # The schema permits a listening-required finding as a finding object,
        # even though its evidence type is not a measured/inferred claim.
        self.assertFalse(list(self.specialist.iter_errors(result)))

    def test_valid_evidence_package(self):
        package = {
            "schema_version": "1.0.0", "analysis_id": "A-001",
            "engine": {"name": "272MusicRecords Audio Intelligence DSP Core", "version": "0.1.0"},
            "audio_inputs": [{
                "input_id": "mix-1", "role": "full_mix", "sample_rate_hz": 48000,
                "channels": 2, "duration_seconds": 30.0, "sample_count": 1440000,
            }],
            "available_inputs": ["full_mix"],
            "alignment": {"status": "not_applicable"},
            "evidence_items": [{
                "evidence_id": "E-1", "domain": "signal_integrity", "metric": "sample_peak",
                "evidence_type": "measured", "value": 0.9, "unit": "linear",
                "method": "sample scan", "valid": True, "limitations": [],
            }],
        }
        self.assertFalse(list(self.evidence.iter_errors(package)))

    def test_invalid_evidence_package_rejects_missing_metric_value(self):
        package = {
            "schema_version": "1.0.0", "analysis_id": "A-002",
            "engine": {"name": "272MusicRecords Audio Intelligence DSP Core", "version": "0.1.0"},
            "audio_inputs": [{
                "input_id": "mix-1", "role": "full_mix", "sample_rate_hz": 48000,
                "channels": 2, "duration_seconds": 30.0, "sample_count": 1440000,
            }],
            "available_inputs": ["full_mix"],
            "alignment": {"status": "not_applicable"},
            "evidence_items": [{
                "evidence_id": "E-1", "domain": "signal_integrity", "metric": "sample_peak",
                "evidence_type": "measured", "method": "sample scan", "valid": True, "limitations": [],
            }],
        }
        self.assertTrue(list(self.evidence.iter_errors(package)))

    def test_valid_pending_knowledge_proposal(self):
        proposal = {
            "proposal_id": "K-2", "knowledge_id": "vocal-note-002",
            "title": "Validated resonance note", "claim": "Verified source-backed note.",
            "domain": "vocal_tonality", "status": "pending", "evidence_ids": ["E-RESO"],
            "sources": [{
                "title": "Official manual", "url": "https://example.com/manual",
                "retrieved_at_utc": "2026-12-30T12:00:00Z", "source_type": "official_manual",
            }],
            "validation": {"test_required": True, "test_status": "passed", "test_reference": "tests/reference_audio/RESO-02", "notes": "Regression passed."},
            "created_at_utc": "2026-12-30T12:00:00Z",
        }
        self.assertFalse(list(self.knowledge.iter_errors(proposal)))

    def test_valid_department_result(self):
        department = {
            "role_id": "LEAD-01", "department_id": "D01", "status": "completed",
            "specialist_role_ids": [f"SPEC-{index:03d}" for index in range(1, 10)],
            "summary": "All specialist reviews completed.",
            "accepted_finding_ids": [], "rejected_findings": [], "conflicts": [],
            "evidence_ids": [], "limitations": [],
            "specialist_completion": [
                {"role_id": f"SPEC-{index:03d}", "execution_status": "completed", "review_status": "no_finding"}
                for index in range(1, 10)
            ],
        }
        self.assertFalse(list(self.department.iter_errors(department)))

    def test_valid_chief_result(self):
        chief = {
            "role_id": "CHIEF-001", "status": "completed",
            "department_lead_role_ids": [f"LEAD-{index:02d}" for index in range(1, 11)],
            "completion": {
                "total": 101, "completed": 101, "failed": 0, "timed_out": 0,
                "skipped": 0, "insufficient_input": 0, "partial": False,
            },
            "readiness": "ready_for_engineer_review", "summary": "All required reviews completed.",
            "cross_domain_conflicts": [], "evidence_ids": [], "limitations": [],
        }
        self.assertFalse(list(self.chief.iter_errors(chief)))

    def test_approved_knowledge_requires_validation_and_attribution(self):
        proposal = {
            "proposal_id": "K-1", "knowledge_id": "vocal-note-001", "title": "Validated note", "claim": "Claim with evidence.",
            "domain": "vocal", "status": "approved", "evidence_ids": ["E-1"],
            "sources": [{
                "title": "Official manual", "url": "https://example.com/manual",
                "retrieved_at_utc": "2026-12-30T12:00:00Z", "source_type": "official_manual",
            }],
            "validation": {"test_required": True, "test_status": "not_run", "test_reference": "tests/reference_audio/RESO-01", "notes": "Pending"},
            "created_at_utc": "2026-12-30T12:00:00Z", "reviewed_at_utc": "2026-12-30T13:00:00Z",
            "approved_by": "maintainer", "version": 1,
        }
        self.assertTrue(list(self.knowledge.iter_errors(proposal)))


if __name__ == "__main__":
    unittest.main()
