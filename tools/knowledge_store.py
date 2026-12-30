"""Local, approval-gated and versioned knowledge store.

This module stores reviewed technical notes, not audio files, API credentials
or raw recordings. Only explicitly approved proposals are available for retrieval.
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit


_ALLOWED_PROPOSAL_KEYS = {
    "proposal_id", "knowledge_id", "title", "claim", "domain", "status",
    "evidence_ids", "sources", "validation", "created_at_utc",
    "reviewed_at_utc", "approved_by", "version",
}
_SOURCE_TYPES = {"manufacturer", "official_manual", "standard", "peer_reviewed", "reference_audio", "other"}


class KnowledgeStoreError(ValueError):
    """Raised when a knowledge proposal violates the approval contract."""


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _valid_timestamp(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None and parsed.utcoffset() == timedelta(0)


def _required_text(value: Any, field: str, max_length: int = 4000) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > max_length:
        raise KnowledgeStoreError(f"{field} must be a non-empty string no longer than {max_length} characters.")
    if any(ord(char) < 32 and char not in "\t\n\r" for char in value):
        raise KnowledgeStoreError(f"{field} contains unsupported control characters.")
    return value.strip()


def validate_proposal(payload: dict[str, Any]) -> dict[str, Any]:
    """Validate a pending knowledge proposal; no approval happens here."""
    if not isinstance(payload, dict) or set(payload) - _ALLOWED_PROPOSAL_KEYS:
        raise KnowledgeStoreError("Proposal must be a JSON object with only supported fields.")
    proposal = dict(payload)
    proposal["proposal_id"] = _required_text(proposal.get("proposal_id"), "proposal_id", 160)
    proposal["knowledge_id"] = _required_text(proposal.get("knowledge_id"), "knowledge_id", 160)
    proposal["title"] = _required_text(proposal.get("title"), "title", 240)
    proposal["claim"] = _required_text(proposal.get("claim"), "claim", 8000)
    proposal["domain"] = _required_text(proposal.get("domain"), "domain", 120)
    if proposal.get("status") != "pending":
        raise KnowledgeStoreError("A new knowledge proposal must start in pending status.")
    created = proposal.get("created_at_utc")
    if not _valid_timestamp(created):
        raise KnowledgeStoreError("created_at_utc must be an ISO 8601 timestamp with timezone.")
    evidence_ids = proposal.get("evidence_ids")
    if not isinstance(evidence_ids, list) or not evidence_ids or any(not isinstance(item, str) or not item for item in evidence_ids):
        raise KnowledgeStoreError("evidence_ids must be a non-empty array of non-empty IDs.")
    if len(evidence_ids) != len(set(evidence_ids)):
        raise KnowledgeStoreError("evidence_ids must be unique.")
    sources = proposal.get("sources")
    if not isinstance(sources, list) or not sources:
        raise KnowledgeStoreError("At least one verifiable source is required.")
    normalized_sources = []
    for source in sources:
        if not isinstance(source, dict) or set(source) - {"title", "url", "retrieved_at_utc", "source_type", "excerpt_or_reference"}:
            raise KnowledgeStoreError("Each source must contain only supported reference fields.")
        title = _required_text(source.get("title"), "source title", 300)
        url = _required_text(source.get("url"), "source URL", 2000)
        parsed = urlsplit(url)
        if parsed.scheme not in {"https", "http"} or not parsed.netloc:
            raise KnowledgeStoreError("Source URL must be an absolute HTTP(S) URL.")
        retrieved = source.get("retrieved_at_utc")
        if not _valid_timestamp(retrieved):
            raise KnowledgeStoreError("Source retrieved_at_utc must be an ISO 8601 timestamp with timezone.")
        source_type = source.get("source_type")
        if source_type not in _SOURCE_TYPES:
            raise KnowledgeStoreError("Source type is not supported.")
        excerpt = source.get("excerpt_or_reference", "")
        if not isinstance(excerpt, str) or len(excerpt) > 4000:
            raise KnowledgeStoreError("Source excerpt_or_reference must be a string of at most 4000 characters.")
        normalized_sources.append({
            "title": title,
            "url": url,
            "retrieved_at_utc": retrieved,
            "source_type": source_type,
            "excerpt_or_reference": excerpt,
        })
    validation = proposal.get("validation")
    if not isinstance(validation, dict) or set(validation) - {"test_required", "test_status", "test_reference", "notes"}:
        raise KnowledgeStoreError("validation must contain only supported fields.")
    if not isinstance(validation.get("test_required"), bool):
        raise KnowledgeStoreError("validation.test_required must be a boolean.")
    if validation.get("test_status") not in {"not_run", "passed", "failed", "not_applicable"}:
        raise KnowledgeStoreError("validation.test_status is unsupported.")
    if validation["test_required"] and validation["test_status"] not in {"not_run", "passed", "failed"}:
        raise KnowledgeStoreError("A required test must be not_run, passed or failed.")
    if not validation["test_required"] and validation["test_status"] != "not_applicable":
        raise KnowledgeStoreError("A proposal without required tests must use not_applicable.")
    test_reference = validation.get("test_reference", "")
    notes = validation.get("notes", "")
    if not isinstance(test_reference, str) or len(test_reference) > 1000:
        raise KnowledgeStoreError("validation.test_reference must be a string of at most 1000 characters.")
    if not isinstance(notes, str) or len(notes) > 4000:
        raise KnowledgeStoreError("validation.notes must be a string of at most 4000 characters.")
    if validation["test_required"] and validation["test_status"] == "passed" and not test_reference.strip():
        raise KnowledgeStoreError("A passed required test must include a test_reference.")
    proposal["sources"] = normalized_sources
    proposal["validation"] = {
        "test_required": validation["test_required"],
        "test_status": validation["test_status"],
        "test_reference": test_reference,
        "notes": notes,
    }
    return proposal


class KnowledgeStore:
    """SQLite-backed local knowledge library with immutable approved versions."""

    def __init__(self, path: str | Path):
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if os.name == "posix":
            os.chmod(self.path.parent, 0o700)
        self._initialize()

    @contextmanager
    def _connect(self):
        connection = sqlite3.connect(self.path, timeout=10.0, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 10000")
        try:
            yield connection
        finally:
            connection.close()

    def _initialize(self) -> None:
        with self._connect() as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS proposals (
                    proposal_id TEXT PRIMARY KEY,
                    knowledge_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    domain TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
                    payload_json TEXT NOT NULL,
                    created_at_utc TEXT NOT NULL,
                    reviewed_at_utc TEXT,
                    approved_by TEXT
                );
                CREATE TABLE IF NOT EXISTS knowledge_versions (
                    knowledge_id TEXT NOT NULL,
                    version INTEGER NOT NULL CHECK(version > 0),
                    source_proposal_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    domain TEXT NOT NULL,
                    claim TEXT NOT NULL,
                    evidence_ids_json TEXT NOT NULL,
                    sources_json TEXT NOT NULL,
                    validation_json TEXT NOT NULL,
                    approved_by TEXT NOT NULL,
                    approved_at_utc TEXT NOT NULL,
                    content_sha256 TEXT NOT NULL,
                    PRIMARY KEY (knowledge_id, version),
                    FOREIGN KEY (source_proposal_id) REFERENCES proposals(proposal_id)
                );
                CREATE TABLE IF NOT EXISTS audit_log (
                    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    proposal_id TEXT NOT NULL,
                    action TEXT NOT NULL CHECK(action IN ('created','approved','rejected')),
                    actor TEXT NOT NULL,
                    occurred_at_utc TEXT NOT NULL,
                    detail TEXT NOT NULL,
                    FOREIGN KEY (proposal_id) REFERENCES proposals(proposal_id)
                );
                CREATE INDEX IF NOT EXISTS idx_knowledge_domain ON knowledge_versions(domain, knowledge_id, version);
                CREATE INDEX IF NOT EXISTS idx_audit_proposal ON audit_log(proposal_id, audit_id);
            """)
        if os.name == "posix" and self.path.exists():
            os.chmod(self.path, 0o600)

    def add_proposal(self, payload: dict[str, Any]) -> dict[str, Any]:
        proposal = validate_proposal(payload)
        serialized = json.dumps(proposal, sort_keys=True, ensure_ascii=False)
        now = proposal["created_at_utc"]
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                db.execute(
                    "INSERT INTO proposals(proposal_id, knowledge_id, title, domain, status, payload_json, created_at_utc) VALUES(?,?,?,?,?,?,?)",
                    (proposal["proposal_id"], proposal["knowledge_id"], proposal["title"], proposal["domain"], "pending", serialized, now),
                )
                db.execute(
                    "INSERT INTO audit_log(proposal_id, action, actor, occurred_at_utc, detail) VALUES(?,?,?,?,?)",
                    (proposal["proposal_id"], "created", "system", _utc_now(), "Proposal submitted for review."),
                )
                db.commit()
            except sqlite3.IntegrityError as exc:
                db.rollback()
                raise KnowledgeStoreError("proposal_id already exists or proposal violates storage constraints.") from exc
        return {"proposal_id": proposal["proposal_id"], "knowledge_id": proposal["knowledge_id"], "status": "pending"}

    def approve(self, proposal_id: str, approved_by: str) -> dict[str, Any]:
        proposal_id = _required_text(proposal_id, "proposal_id", 160)
        approved_by = _required_text(approved_by, "approved_by", 160)
        now = _utc_now()
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT * FROM proposals WHERE proposal_id = ?", (proposal_id,)).fetchone()
                if row is None:
                    raise KnowledgeStoreError("Proposal does not exist.")
                if row["status"] != "pending":
                    raise KnowledgeStoreError("Only a pending proposal can be approved or rejected.")
                proposal = json.loads(row["payload_json"])
                validation = proposal["validation"]
                if validation["test_required"] and validation["test_status"] != "passed":
                    raise KnowledgeStoreError("Required validation tests must pass before approval.")
                if not validation["test_required"] and validation["test_status"] != "not_applicable":
                    raise KnowledgeStoreError("A proposal without required tests must be marked not_applicable.")
                version_row = db.execute(
                    "SELECT COALESCE(MAX(version), 0) AS version FROM knowledge_versions WHERE knowledge_id = ?",
                    (proposal["knowledge_id"],),
                ).fetchone()
                version = int(version_row["version"]) + 1
                content = {
                    "knowledge_id": proposal["knowledge_id"],
                    "version": version,
                    "title": proposal["title"],
                    "domain": proposal["domain"],
                    "claim": proposal["claim"],
                    "evidence_ids": proposal["evidence_ids"],
                    "sources": proposal["sources"],
                    "validation": validation,
                }
                digest = hashlib.sha256(json.dumps(content, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
                approved_payload = dict(proposal)
                approved_payload.update({"status": "approved", "reviewed_at_utc": now, "approved_by": approved_by, "version": version})
                db.execute(
                    "INSERT INTO knowledge_versions(knowledge_id,version,source_proposal_id,title,domain,claim,evidence_ids_json,sources_json,validation_json,approved_by,approved_at_utc,content_sha256) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        proposal["knowledge_id"], version, proposal_id, proposal["title"], proposal["domain"],
                        proposal["claim"], json.dumps(proposal["evidence_ids"]), json.dumps(proposal["sources"]),
                        json.dumps(validation), approved_by, now, digest,
                    ),
                )
                db.execute(
                    "UPDATE proposals SET status='approved', payload_json=?, reviewed_at_utc=?, approved_by=? WHERE proposal_id=? AND status='pending'",
                    (json.dumps(approved_payload, sort_keys=True, ensure_ascii=False), now, approved_by, proposal_id),
                )
                db.execute(
                    "INSERT INTO audit_log(proposal_id, action, actor, occurred_at_utc, detail) VALUES(?,?,?,?,?)",
                    (proposal_id, "approved", approved_by, now, f"Published {proposal['knowledge_id']} version {version}. SHA-256 {digest}."),
                )
                db.commit()
            except Exception:
                db.rollback()
                raise
        return {"proposal_id": proposal_id, "knowledge_id": proposal["knowledge_id"], "version": version, "status": "approved", "content_sha256": digest}

    def reject(self, proposal_id: str, rejected_by: str, reason: str) -> dict[str, Any]:
        proposal_id = _required_text(proposal_id, "proposal_id", 160)
        rejected_by = _required_text(rejected_by, "rejected_by", 160)
        reason = _required_text(reason, "reason", 2000)
        now = _utc_now()
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT status FROM proposals WHERE proposal_id = ?", (proposal_id,)).fetchone()
                if row is None:
                    raise KnowledgeStoreError("Proposal does not exist.")
                if row["status"] != "pending":
                    raise KnowledgeStoreError("Only a pending proposal can be rejected.")
                db.execute(
                    "UPDATE proposals SET status='rejected', reviewed_at_utc=?, approved_by=? WHERE proposal_id=? AND status='pending'",
                    (now, rejected_by, proposal_id),
                )
                db.execute(
                    "INSERT INTO audit_log(proposal_id, action, actor, occurred_at_utc, detail) VALUES(?,?,?,?,?)",
                    (proposal_id, "rejected", rejected_by, now, reason),
                )
                db.commit()
            except Exception:
                db.rollback()
                raise
        return {"proposal_id": proposal_id, "status": "rejected"}

    def search_approved(self, query: str, *, domain: str | None = None, limit: int = 10) -> list[dict[str, Any]]:
        query = _required_text(query, "query", 300).lower()
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 50:
            raise KnowledgeStoreError("limit must be an integer from 1 to 50.")
        terms = [term for term in query.split() if term]
        clauses, params = [], []
        for term in terms:
            clauses.append("lower(title || ' ' || claim || ' ' || domain) LIKE ?")
            params.append(f"%{term}%")
        where = "(" + " OR ".join(clauses) + ")" if clauses else "1=0"
        if domain is not None:
            where += " AND domain = ?"
            params.append(_required_text(domain, "domain", 120))
        params.append(limit)
        sql = f"""
            SELECT knowledge_id, version, title, domain, claim, evidence_ids_json,
                   sources_json, validation_json, approved_by, approved_at_utc, content_sha256
            FROM knowledge_versions AS current_version
            WHERE {where}
              AND version = (
                  SELECT MAX(latest.version)
                  FROM knowledge_versions AS latest
                  WHERE latest.knowledge_id = current_version.knowledge_id
              )
            ORDER BY knowledge_id ASC
            LIMIT ?
        """
        with self._connect() as db:
            rows = db.execute(sql, params).fetchall()
        latest: dict[str, dict[str, Any]] = {}
        for row in rows:
            if row["knowledge_id"] not in latest:
                latest[row["knowledge_id"]] = {
                    "knowledge_id": row["knowledge_id"], "version": row["version"],
                    "title": row["title"], "domain": row["domain"], "claim": row["claim"],
                    "evidence_ids": json.loads(row["evidence_ids_json"]),
                    "sources": json.loads(row["sources_json"]),
                    "validation": json.loads(row["validation_json"]),
                    "approved_by": row["approved_by"], "approved_at_utc": row["approved_at_utc"],
                    "content_sha256": row["content_sha256"],
                }
        return list(latest.values())

    def versions(self, knowledge_id: str) -> list[dict[str, Any]]:
        knowledge_id = _required_text(knowledge_id, "knowledge_id", 160)
        with self._connect() as db:
            rows = db.execute(
                "SELECT version, title, domain, claim, approved_by, approved_at_utc, content_sha256 FROM knowledge_versions WHERE knowledge_id=? ORDER BY version ASC",
                (knowledge_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def proposal_status(self, proposal_id: str) -> str | None:
        proposal_id = _required_text(proposal_id, "proposal_id", 160)
        with self._connect() as db:
            row = db.execute("SELECT status FROM proposals WHERE proposal_id=?", (proposal_id,)).fetchone()
        return row["status"] if row else None

    def audit_history(self, proposal_id: str) -> list[dict[str, Any]]:
        proposal_id = _required_text(proposal_id, "proposal_id", 160)
        with self._connect() as db:
            rows = db.execute(
                "SELECT action, actor, occurred_at_utc, detail FROM audit_log WHERE proposal_id=? ORDER BY audit_id ASC",
                (proposal_id,),
            ).fetchall()
        return [dict(row) for row in rows]
