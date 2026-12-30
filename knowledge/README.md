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
