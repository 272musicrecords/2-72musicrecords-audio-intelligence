import tempfile
import unittest
from pathlib import Path

from knowledge_store import KnowledgeStore, KnowledgeStoreError


def proposal(proposal_id="P-1", knowledge_id="K-VOCAL-RESO", claim="A resonance is a narrow-band peak.", test_status="passed"):
    return {
        "proposal_id": proposal_id,
        "knowledge_id": knowledge_id,
        "title": "Narrow-band resonance review",
        "claim": claim,
        "domain": "vocal_tonality",
        "status": "pending",
        "evidence_ids": ["E-RESO-01"],
        "sources": [{
            "title": "Official audio engineering reference",
            "url": "https://example.com/audio-reference",
            "retrieved_at_utc": "2026-12-30T12:00:00Z",
            "source_type": "official_manual",
            "excerpt_or_reference": "Section 4.2",
        }],
        "validation": {
            "test_required": True,
            "test_status": test_status,
            "test_reference": "tests/reference_audio/resonance_case",
            "notes": "Validated against a controlled reference case.",
        },
        "created_at_utc": "2026-12-30T12:00:00Z",
    }


class KnowledgeStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "knowledge.db"
        self.store = KnowledgeStore(self.path)

    def test_pending_proposal_is_not_searchable_until_approved(self):
        self.store.add_proposal(proposal())
        self.assertEqual(self.store.proposal_status("P-1"), "pending")
        self.assertEqual(self.store.search_approved("resonance"), [])
        approved = self.store.approve("P-1", "local-user")
        self.assertEqual(approved["version"], 1)
        self.assertEqual(self.store.proposal_status("P-1"), "approved")
        found = self.store.search_approved("resonance", domain="vocal_tonality")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["knowledge_id"], "K-VOCAL-RESO")
        self.assertEqual(found[0]["version"], 1)

    def test_required_validation_must_pass_before_approval(self):
        self.store.add_proposal(proposal(test_status="not_run"))
        with self.assertRaises(KnowledgeStoreError):
            self.store.approve("P-1", "local-user")
        self.assertEqual(self.store.proposal_status("P-1"), "pending")
        self.assertEqual(self.store.search_approved("resonance"), [])

    def test_revisions_are_immutable_and_versioned(self):
        self.store.add_proposal(proposal("P-1", claim="A resonance is a narrow-band peak."))
        first = self.store.approve("P-1", "local-user")
        self.store.add_proposal(proposal("P-2", claim="Recheck the resonance at matched playback level."))
        second = self.store.approve("P-2", "local-user")
        self.assertEqual(first["version"], 1)
        self.assertEqual(second["version"], 2)
        versions = self.store.versions("K-VOCAL-RESO")
        self.assertEqual([item["version"] for item in versions], [1, 2])
        latest = self.store.search_approved("resonance")
        self.assertEqual(latest[0]["version"], 2)
        self.assertEqual(latest[0]["claim"], "Recheck the resonance at matched playback level.")

    def test_rejected_proposal_never_enters_retrieval(self):
        self.store.add_proposal(proposal())
        self.store.reject("P-1", "local-user", "The source does not support the claim.")
        self.assertEqual(self.store.proposal_status("P-1"), "rejected")
        self.assertEqual(self.store.search_approved("resonance"), [])

    def test_sql_injection_like_search_is_parameterized(self):
        self.store.add_proposal(proposal())
        self.store.approve("P-1", "local-user")
        self.assertEqual(self.store.search_approved("' OR 1=1 --"), [])

    def test_unknown_fields_and_raw_audio_are_rejected(self):
        payload = proposal()
        payload["raw_audio"] = "not accepted"
        with self.assertRaises(KnowledgeStoreError):
            self.store.add_proposal(payload)

    def test_approval_is_attributed_in_audit_history(self):
        self.store.add_proposal(proposal())
        self.store.approve("P-1", "local-user")
        history = self.store.audit_history("P-1")
        self.assertEqual([item["action"] for item in history], ["created", "approved"])
        self.assertEqual(history[-1]["actor"], "local-user")


if __name__ == "__main__":
    unittest.main()
