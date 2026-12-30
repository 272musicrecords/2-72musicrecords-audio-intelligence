# Local Knowledge Library

This directory defines the controlled, local knowledge store for 272MusicRecords Audio Intelligence.

## What belongs here

- Curated technical notes with reliable source references.
- Manufacturer manuals and official documentation only where storage/reuse is permitted.
- Validated reference-audio case notes and expected DSP evidence.
- Approved review findings that generalize beyond one song.
- Explicit version history and test coverage for analytical rules.

## Approval workflow

1. An AI reviewer may draft a proposal, but may not publish it.
2. The proposal must contain stable DSP evidence IDs and verifiable source references.
3. A maintainer checks the claim, source quality, applicability and limitations.
4. If the note changes an analytical rule, add or update a regression test using reference audio.
5. The proposal remains `pending` until the checks pass and a human approves it.
6. Approved items are versioned, attributed and retained with their approval metadata.
7. Rejected proposals remain excluded from retrieval.

The schema is `schemas/knowledge-proposal.schema.json`. A generated answer, repeated model claim or high confidence score is not independent verification.

## Privacy

The knowledge library is local to the user's Mac by default. Do not commit unreleased music, stems, client/customer content, account credentials or private reports to this public repository. Only the smallest relevant approved excerpts should be included in an AI request.

## Local storage implementation

The local SQLite store is implemented in `tools/knowledge_store.py`. It keeps proposals, immutable approved versions and an audit log in the user's local application data directory. It enforces private parent-directory/file permissions on POSIX systems.

Example:

```python
from pathlib import Path
from tools.knowledge_store import KnowledgeStore

store = KnowledgeStore(
    Path.home() / "Library/Application Support/272MusicRecords Audio Intelligence/knowledge.db"
)

store.add_proposal({
    "proposal_id": "proposal-001",
    "knowledge_id": "vocal-resonance-review",
    "title": "Vocal resonance review",
    "claim": "Store the verified technical conclusion here.",
    "domain": "vocal_tonality",
    "status": "pending",
    "evidence_ids": ["E-RESO-01"],
    "sources": [{
        "title": "Official manufacturer documentation",
        "url": "https://example.com/manual",
        "retrieved_at_utc": "2026-12-30T12:00:00Z",
        "source_type": "official_manual"
    }],
    "validation": {
        "test_required": True,
        "test_status": "passed",
        "test_reference": "tests/reference_audio/RESO-01",
        "notes": "Reference-audio regression passed."
    },
    "created_at_utc": "2026-12-30T12:00:00Z"
})

# Only an explicit user approval makes the item retrievable.
store.approve("proposal-001", "local-user")
notes = store.search_approved("resonance", domain="vocal_tonality")
```

This example is illustrative; the application must generate timestamps and evidence IDs from the actual analysis session. Do not copy example data into a real knowledge record. Search returns only the latest approved version of each knowledge item.
