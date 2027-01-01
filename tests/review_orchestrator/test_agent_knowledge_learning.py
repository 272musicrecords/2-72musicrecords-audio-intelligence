from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import agent_knowledge_learning as learning
from agent_knowledge_learning import (
    discover_links,
    empty_specialist_bundle,
    load_sources,
    rejected_chief_audit,
    rejected_lead_audit,
    robots_allowed,
    validate_chief_audit,
    validate_lead_audit,
    validate_specialist_bundle,
    model_json,
)
from review_runtime import _load_public_research


ROOT = Path(__file__).resolve().parents[2]


class AgentKnowledgeLearningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.policy, cls.catalog = load_sources(ROOT / "config" / "learning-sources.json")
        cls.manifest = json.loads((ROOT / "config" / "review-team.json").read_text(encoding="utf-8"))

    def test_model_json_retries_truncated_json_with_a_larger_output_budget(self):
        class FakeModel:
            def __init__(self):
                self.calls = []
                self.responses = [
                    {
                        "choices": [{
                            "finish_reason": "length",
                            "message": {"content": '{"department_id":"D01","summary":"truncated'},
                        }]
                    },
                    {
                        "choices": [{
                            "finish_reason": "stop",
                            "message": {"content": '{"department_id":"D01","approved_note_ids":[]}'},
                        }]
                    },
                ]

            def create_chat_completion(self, **kwargs):
                self.calls.append(kwargs)
                return self.responses.pop(0)

        model = FakeModel()
        result = model_json(model, "system instructions", "audit request", max_tokens=100)

        self.assertEqual(result, {"department_id": "D01", "approved_note_ids": []})
        self.assertEqual(len(model.calls), 2)
        self.assertEqual([call["max_tokens"] for call in model.calls], [100, 900])
        self.assertIn("previous JSON response was incomplete", model.calls[1]["messages"][0]["content"])

    def test_model_json_fails_after_bounded_retries_instead_of_accepting_partial_json(self):
        class FakeModel:
            def __init__(self):
                self.calls = []

            def create_chat_completion(self, **kwargs):
                self.calls.append(kwargs)
                return {
                    "choices": [{
                        "finish_reason": "length",
                        "message": {"content": '{"approved_note_ids":['},
                    }]
                }

        model = FakeModel()
        with self.assertRaisesRegex(ValueError, "complete valid JSON after 3 attempts"):
            model_json(model, "system instructions", "audit request", max_tokens=100)

        self.assertEqual(len(model.calls), 3)
        self.assertEqual([call["max_tokens"] for call in model.calls], [100, 900, 1700])

    def test_learning_catalog_uses_only_https_allowlisted_hosts(self):
        self.assertGreaterEqual(len(self.catalog), 10)
        allowlisted = set(self.policy["allowed_hosts"])
        from urllib.parse import urlsplit
        for source in self.catalog:
            parsed = urlsplit(source["url"])
            self.assertEqual(parsed.scheme, "https")
            self.assertIn(parsed.hostname, allowlisted)

    def test_discovery_follows_relevant_links_only_on_allowlisted_same_host(self):
        policy = {
            "allowed_hosts": ["tech.ebu.ch"],
            "follow_relevant_links": True,
            "max_discovered_links_per_source": 4,
        }
        parent = {
            "url": "https://tech.ebu.ch/publications/r128",
            "status": "retrieved",
            "links": [
                {"href": "/publications/tech3341", "text": "Loudness meter measurement"},
                {"href": "https://evil.example/audio-mixing", "text": "Mixing guide"},
                {"href": "mailto:hello@example.com", "text": "Audio engineering contact"},
                {"href": "/privacy", "text": "Privacy policy"},
            ],
        }
        discovered = discover_links(parent, policy, ["loudness", "metering"], "EBU-R128")
        self.assertEqual(len(discovered), 1)
        self.assertEqual(discovered[0]["url"], "https://tech.ebu.ch/publications/tech3341")
        self.assertEqual(discovered[0]["discovered_from"], "EBU-R128")

    def test_robots_txt_rules_are_respected_and_cached(self):
        class FakeResponse:
            def __init__(self, url, body):
                self.url = url
                self.body = body

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def geturl(self):
                return self.url

            def read(self, _limit):
                return self.body

        policy = {"allowed_hosts": ["tech.ebu.ch"]}
        robots_url = "https://tech.ebu.ch/robots.txt"
        response = FakeResponse(robots_url, b"User-agent: *\nDisallow: /private\n")
        learning._ROBOTS_CACHE.clear()
        try:
            with patch("agent_knowledge_learning.urlopen", return_value=response) as mocked:
                self.assertTrue(robots_allowed("https://tech.ebu.ch/publications/r128", policy))
                self.assertFalse(robots_allowed("https://tech.ebu.ch/private/draft", policy))
                mocked.assert_called_once()
        finally:
            learning._ROBOTS_CACHE.clear()

    def test_robots_txt_cross_host_redirect_fails_closed(self):
        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def geturl(self):
                return "https://fabfilter.com/robots.txt"

            def read(self, _limit):
                return b"User-agent: *\\n"

        policy = {"allowed_hosts": ["tech.ebu.ch", "fabfilter.com"]}
        learning._ROBOTS_CACHE.clear()
        try:
            with patch("agent_knowledge_learning.urlopen", return_value=FakeResponse()):
                self.assertFalse(robots_allowed("https://tech.ebu.ch/publications/r128", policy))
        finally:
            learning._ROBOTS_CACHE.clear()

    def test_invalid_specialist_output_fails_closed_with_all_roles_accounted_for(self):
        department = self.manifest["departments"][0]

        result = empty_specialist_bundle(department)

        expected = [role["role_id"] for role in department["specialists"]]
        self.assertEqual(result["department_id"], department["department_id"])
        self.assertEqual([row["role_id"] for row in result["specialists"]], expected)
        self.assertTrue(all(row["notes"] == [] for row in result["specialists"]))
        self.assertEqual(result["omitted_role_ids"], expected)
        self.assertEqual(result["malformed_role_entry_count"], 0)

    def test_invalid_department_lead_output_rejects_every_specialist_proposal(self):
        department = self.manifest["departments"][0]
        note_ids = {"SPEC-001-N01", "SPEC-002-N01"}

        result = rejected_lead_audit(department, note_ids, "invalid JSON response")

        self.assertEqual(result["approved_note_ids"], [])
        self.assertEqual(result["rejected_note_ids"], sorted(note_ids))
        self.assertIn("invalid", result["summary"].lower())
        self.assertTrue(result["rejection_reasons"])

    def test_invalid_chief_output_rejects_every_lead_approved_note(self):
        note_ids = {"SPEC-001-N01", "SPEC-002-N01"}

        result = rejected_chief_audit(self.manifest["chief"], note_ids, "invalid JSON response")

        self.assertEqual(result["approved_note_ids"], [])
        self.assertEqual(result["rejected_note_ids"], sorted(note_ids))
        self.assertIn("no knowledge was published", result["summary"].lower())
        self.assertTrue(result["conflicts"])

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

    def test_missing_specialist_role_is_accounted_for_without_inventing_notes(self):
        department = self.manifest["departments"][0]
        source_ids = {source["id"] for source in self.catalog}
        omitted_role = department["specialists"][4]["role_id"]
        payload = {
            "department_id": department["department_id"],
            "specialists": [
                {"role_id": role["role_id"], "notes": []}
                for role in department["specialists"]
                if role["role_id"] != omitted_role
            ],
        }

        result = validate_specialist_bundle(payload, department, source_ids)

        self.assertEqual(len(result["specialists"]), 9)
        self.assertEqual(result["omitted_role_ids"], [omitted_role])
        omitted = next(row for row in result["specialists"] if row["role_id"] == omitted_role)
        self.assertEqual(omitted["notes"], [])

    def test_specialist_bundle_ignores_non_object_rows_and_keeps_role_accounting(self):
        department = self.manifest["departments"][0]
        source_ids = {source["id"] for source in self.catalog}
        omitted_role = department["specialists"][4]["role_id"]
        valid_rows = [
            {"role_id": role["role_id"], "notes": []}
            for role in department["specialists"]
            if role["role_id"] != omitted_role
        ]

        result = validate_specialist_bundle(
            {
                "department_id": department["department_id"],
                "specialists": valid_rows + [None, "not-a-role-object", []],
            },
            department,
            source_ids,
        )

        self.assertEqual(len(result["specialists"]), 9)
        self.assertEqual(result["malformed_role_entry_count"], 3)
        self.assertEqual(result["omitted_role_ids"], [omitted_role])
        self.assertTrue(all(not row["notes"] for row in result["specialists"]))

    def test_specialist_bundle_rejects_unknown_and_duplicate_roles(self):
        department = self.manifest["departments"][0]
        source_ids = {source["id"] for source in self.catalog}
        valid_rows = [
            {"role_id": role["role_id"], "notes": []}
            for role in department["specialists"]
        ]

        with self.assertRaises(ValueError):
            validate_specialist_bundle(
                {
                    "department_id": department["department_id"],
                    "specialists": valid_rows + [{"role_id": "SPEC-UNKNOWN", "notes": []}],
                },
                department,
                source_ids,
            )

        with self.assertRaises(ValueError):
            validate_specialist_bundle(
                {
                    "department_id": department["department_id"],
                    "specialists": valid_rows + [valid_rows[0]],
                },
                department,
                source_ids,
            )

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
                {"source_id": "GOOD-WWW", "url": "https://www.itu.int/rec/R-REC-BS.1770-6-202612-I/en", "content_sha256": "ghi"},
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
                ],
                "SPEC-002": [
                    {
                        "note_id": "SPEC-002-N01",
                        "role_id": "SPEC-002",
                        "title": "ITU source host",
                        "claim": "Use the official ITU source only for its documented measurement scope.",
                        "domain": "metering",
                        "source_refs": [{"source_id": "GOOD-WWW"}],
                        "validation_status": "approved_by_department_lead_and_chief",
                        "confidence": 0.9,
                        "limitations": [],
                    }
                ],
            },
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "learned.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            result = _load_public_research(path)
        self.assertEqual(result["status"], "loaded")
        self.assertEqual(result["approved_note_count"], 2)
        self.assertEqual(len(result["role_knowledge"]["SPEC-001"]), 1)
        self.assertEqual(result["role_knowledge"]["SPEC-001"][0]["note_id"], "SPEC-001-N01")
        self.assertEqual(result["role_knowledge"]["SPEC-002"][0]["note_id"], "SPEC-002-N01")

    def test_missing_learning_file_degrades_safely(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            result = _load_public_research(Path(temp_dir) / "does-not-exist.json")
        self.assertEqual(result["status"], "not_available")
        self.assertEqual(result["approved_note_count"], 0)


if __name__ == "__main__":
    unittest.main()
