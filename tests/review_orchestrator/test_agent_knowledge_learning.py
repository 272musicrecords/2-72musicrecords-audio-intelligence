from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from agent_knowledge_learning import (
    load_sources,
    validate_chief_audit,
    validate_lead_audit,
    validate_specialist_bundle,
)
from review_runtime import _load_public_research


ROOT = Path(__file__).resolve().parents[2]


class AgentKnowledgeLearningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.policy, cls.catalog = load_sources(ROOT / "config" / "learning-sources.json")
        cls.manifest = json.loads((ROOT / "config" / "review-team.json").read_text(encoding="utf-8"))

    def test_learning_catalog_uses_only_https_allowlisted_hosts(self):
        self.assertGreaterEqual(len(self.catalog), 10)
        allowlisted = set(self.policy["allowed_hosts"])
        from urllib.parse import urlsplit
        for source in self.catalog:
            parsed = urlsplit(source["url"])
            self.assertEqual(parsed.scheme, "https")
            self.assertIn(parsed.hostname, allowlisted)

    def test_specialist_bundle_requires_all_nine_roles(self):
        department = self.manifest["departments"][0]
        source_ids = {source["id"] for source in self.catalog}
        result = validate_specialist_bundle(
            {
                "department_id": department["department_id"],
                "specialists": [
                    {"role_id": role["role_id"], "notes": []}
                    for role in department["specialists"]
                ],
            },
            department,
            source_ids,
        )
        self.assertEqual(len(result["specialists"]), 9)

    def test_specialist_note_must_reference_a_known_source(self):
        department = self.manifest["departments"][0]
        first_role = department["specialists"][0]
        payload = {
            "department_id": department["department_id"],
            "specialists": [
                {
                    "role_id": role["role_id"],
                    "notes": ([{
                        "title": "Unsupported source claim",
                        "claim": "A test statement that has no valid source.",
                        "domain": "sample_peak",
                        "source_ids": ["unknown-source"],
                        "confidence": 0.5,
                        "limitations": [],
                    }] if role["role_id"] == first_role["role_id"] else []),
                }
                for role in department["specialists"]
            ],
        }
        with self.assertRaises(ValueError):
            validate_specialist_bundle(payload, department, {s["id"] for s in self.catalog})

    def test_department_lead_must_account_for_every_note(self):
        department = self.manifest["departments"][0]
        audit = validate_lead_audit(
            {
                "department_id": department["department_id"],
                "approved_note_ids": ["SPEC-001-N01"],
                "rejected_note_ids": [],
                "summary": "One note approved.",
            },
            department,
            {"SPEC-001-N01"},
        )
        self.assertEqual(audit["approved_note_ids"], ["SPEC-001-N01"])
        with self.assertRaises(ValueError):
            validate_lead_audit(
                {
                    "department_id": department["department_id"],
                    "approved_note_ids": [],
                    "rejected_note_ids": [],
                    "summary": "Missing accounting.",
                },
                department,
                {"SPEC-001-N01"},
            )

    def test_chief_must_account_for_every_lead_approved_note(self):
        audit = validate_chief_audit(
            {
                "approved_note_ids": ["SPEC-001-N01"],
                "rejected_note_ids": [],
                "summary": "Cross-domain review passed.",
            },
            {"SPEC-001-N01"},
            {"SPEC-001-N01"},
        )
        self.assertEqual(audit["approved_note_ids"], ["SPEC-001-N01"])
        with self.assertRaises(ValueError):
            validate_chief_audit(
                {"approved_note_ids": [], "rejected_note_ids": [], "summary": "Unaccounted note."},
                {"SPEC-001-N01"},
                {"SPEC-001-N01"},
            )

    def test_runtime_accepts_only_chief_approved_notes_from_allowed_hosts(self):
        payload = {
            "schema_version": "1.0.0",
            "generated_at_utc": "2027-01-01T00:00:00Z",
            "model": {"name": "Qwen3-4B-GGUF-Q4_K_M"},
            "sources": [
                {"source_id": "GOOD", "url": "https://tech.ebu.ch/publications/r128", "content_sha256": "abc"},
                {"source_id": "BAD", "url": "https://untrusted.example/path", "content_sha256": "def"},
            ],
            "role_knowledge": {
                "SPEC-001": [
                    {
                        "note_id": "SPEC-001-N01",
                        "role_id": "SPEC-001",
                        "title": "Loudness measurement",
                        "claim": "Use the cited standard for its defined measurement method.",
                        "domain": "loudness",
                        "source_refs": [{"source_id": "GOOD"}],
                        "validation_status": "approved_by_department_lead_and_chief",
                        "confidence": 0.9,
                        "limitations": [],
                    },
                    {
                        "note_id": "SPEC-001-N02",
                        "role_id": "SPEC-001",
                        "title": "Unapproved claim",
                        "claim": "This must never enter runtime.",
                        "domain": "loudness",
                        "source_refs": [{"source_id": "GOOD"}],
                        "validation_status": "awaiting_department_audit",
                    },
                    {
                        "note_id": "SPEC-001-N03",
                        "role_id": "SPEC-001",
                        "title": "Untrusted host claim",
                        "claim": "This source is not trusted.",
                        "domain": "loudness",
                        "source_refs": [{"source_id": "BAD"}],
                        "validation_status": "approved_by_department_lead_and_chief",
                    },
                ]
            },
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "learned.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            result = _load_public_research(path)
        self.assertEqual(result["status"], "loaded")
        self.assertEqual(result["approved_note_count"], 1)
        self.assertEqual(len(result["role_knowledge"]["SPEC-001"]), 1)
        self.assertEqual(result["role_knowledge"]["SPEC-001"][0]["note_id"], "SPEC-001-N01")

    def test_missing_learning_file_degrades_safely(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            result = _load_public_research(Path(temp_dir) / "does-not-exist.json")
        self.assertEqual(result["status"], "not_available")
        self.assertEqual(result["approved_note_count"], 0)


if __name__ == "__main__":
    unittest.main()
