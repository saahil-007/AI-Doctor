import json
import logging
import os
import uuid
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

try:
    import psycopg2  # pyright: ignore[reportMissingImports]
    from psycopg2.extras import Json, RealDictCursor  # pyright: ignore[reportMissingImports]
    PSYCOPG2_AVAILABLE = True
except ImportError:
    psycopg2 = None
    Json = None
    RealDictCursor = None
    PSYCOPG2_AVAILABLE = False
    logger.warning("psycopg2-binary is not installed; Neon PostgreSQL persistence disabled.")

_schema_initialized = False

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT 'New Consultation',
    patient_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
    summary TEXT NOT NULL DEFAULT '',
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_order
    ON conversations (user_id, is_pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conv_created
    ON messages (conversation_id, created_at ASC);
"""


def get_database_url() -> Optional[str]:
    url = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL")
    return url.strip() if url and url.strip() else None


def is_db_configured() -> bool:
    return bool(PSYCOPG2_AVAILABLE and get_database_url())


def validate_uuid(value: Optional[str]) -> Optional[str]:
    if not value or not isinstance(value, str):
        return None
    try:
        return str(uuid.UUID(value.strip()))
    except (ValueError, AttributeError):
        return None


def _serialize_row(row: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    result: Dict[str, Any] = {}
    for key, val in row.items():
        if isinstance(val, datetime):
            result[key] = val.isoformat()
        elif isinstance(val, uuid.UUID):
            result[key] = str(val)
        else:
            result[key] = val
    return result


@contextmanager
def get_connection():
    db_url = get_database_url()
    if not PSYCOPG2_AVAILABLE or not db_url:
        raise RuntimeError("Neon database is not configured (missing DATABASE_URL or psycopg2).")

    connect_kwargs: Dict[str, Any] = {
        "dsn": db_url,
        "connect_timeout": 10,
    }
    if "sslmode=" not in db_url:
        connect_kwargs["sslmode"] = "require"

    conn = psycopg2.connect(**connect_kwargs)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def ensure_schema() -> None:
    global _schema_initialized
    if _schema_initialized or not is_db_configured():
        return
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
    _schema_initialized = True


def list_conversations(user_id: str, search: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    ensure_schema()
    safe_limit = max(1, min(int(limit), 100))
    search_term = (search or "").strip()

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            if search_term:
                like_pattern = f"%{search_term}%"
                cur.execute(
                    """
                    SELECT c.id, c.title, c.is_pinned, c.patient_profile, c.summary,
                           c.created_at, c.updated_at,
                           (
                               SELECT LEFT(m.content, 120)
                               FROM messages m
                               WHERE m.conversation_id = c.id
                               ORDER BY m.created_at DESC
                               LIMIT 1
                           ) AS last_message_preview
                    FROM conversations c
                    WHERE c.user_id = %s
                      AND (
                          c.title ILIKE %s
                          OR EXISTS (
                              SELECT 1 FROM messages m
                              WHERE m.conversation_id = c.id
                                AND m.content ILIKE %s
                          )
                      )
                    ORDER BY c.is_pinned DESC, c.updated_at DESC
                    LIMIT %s
                    """,
                    (user_id, like_pattern, like_pattern, safe_limit),
                )
            else:
                cur.execute(
                    """
                    SELECT c.id, c.title, c.is_pinned, c.patient_profile, c.summary,
                           c.created_at, c.updated_at,
                           (
                               SELECT LEFT(m.content, 120)
                               FROM messages m
                               WHERE m.conversation_id = c.id
                               ORDER BY m.created_at DESC
                               LIMIT 1
                           ) AS last_message_preview
                    FROM conversations c
                    WHERE c.user_id = %s
                    ORDER BY c.is_pinned DESC, c.updated_at DESC
                    LIMIT %s
                    """,
                    (user_id, safe_limit),
                )
            rows = cur.fetchall()
            return [_serialize_row(dict(r)) for r in rows]


def create_conversation(
    user_id: str,
    title: str = "New Consultation",
    patient_profile: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    ensure_schema()
    conv_id = str(uuid.uuid4())
    clean_title = (title or "New Consultation").strip()[:120] or "New Consultation"
    profile_obj = patient_profile if isinstance(patient_profile, dict) else {}

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                INSERT INTO conversations (id, user_id, title, patient_profile)
                VALUES (%s, %s, %s, %s)
                RETURNING id, title, is_pinned, patient_profile, summary, created_at, updated_at
                """,
                (conv_id, user_id, clean_title, Json(profile_obj)),
            )
            row = cur.fetchone()
            return _serialize_row(dict(row))


def get_conversation_with_messages(user_id: str, conversation_id: str) -> Optional[Dict[str, Any]]:
    ensure_schema()
    valid_id = validate_uuid(conversation_id)
    if not valid_id:
        return None

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT id, title, is_pinned, patient_profile, summary, created_at, updated_at
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (valid_id, user_id),
            )
            conv_row = cur.fetchone()
            if not conv_row:
                return None

            cur.execute(
                """
                SELECT id, conversation_id, role, content, metadata, created_at
                FROM messages
                WHERE conversation_id = %s AND user_id = %s
                ORDER BY created_at ASC
                """,
                (valid_id, user_id),
            )
            msg_rows = cur.fetchall()

            conv = _serialize_row(dict(conv_row))
            conv["messages"] = [_serialize_row(dict(m)) for m in msg_rows]
            return conv


def update_conversation(
    user_id: str,
    conversation_id: str,
    *,
    title: Optional[str] = None,
    is_pinned: Optional[bool] = None,
    patient_profile: Optional[Dict[str, Any]] = None,
    summary: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    ensure_schema()
    valid_id = validate_uuid(conversation_id)
    if not valid_id:
        return None

    updates: List[str] = []
    params: List[Any] = []

    if title is not None:
        clean_title = str(title).strip()[:120]
        if clean_title:
            updates.append("title = %s")
            params.append(clean_title)

    if is_pinned is not None:
        updates.append("is_pinned = %s")
        params.append(bool(is_pinned))

    if patient_profile is not None and isinstance(patient_profile, dict):
        updates.append("patient_profile = COALESCE(patient_profile, '{}'::jsonb) || %s::jsonb")
        params.append(json.dumps(patient_profile))

    if summary is not None:
        updates.append("summary = %s")
        params.append(str(summary)[:4000])

    if not updates:
        return get_conversation_with_messages(user_id, valid_id)

    updates.append("updated_at = NOW()")
    params.extend([valid_id, user_id])

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                f"""
                UPDATE conversations
                SET {", ".join(updates)}
                WHERE id = %s AND user_id = %s
                RETURNING id, title, is_pinned, patient_profile, summary, created_at, updated_at
                """,
                tuple(params),
            )
            row = cur.fetchone()
            return _serialize_row(dict(row)) if row else None


def delete_conversation(user_id: str, conversation_id: str) -> bool:
    ensure_schema()
    valid_id = validate_uuid(conversation_id)
    if not valid_id:
        return False

    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM conversations WHERE id = %s AND user_id = %s",
                (valid_id, user_id),
            )
            return cur.rowcount > 0


def add_message(
    user_id: str,
    conversation_id: str,
    role: str,
    content: str,
    metadata: Optional[Dict[str, Any]] = None,
    message_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    ensure_schema()
    valid_conv_id = validate_uuid(conversation_id)
    if not valid_conv_id:
        return None
    if role not in ("user", "assistant"):
        raise ValueError("Invalid message role")

    msg_id = validate_uuid(message_id) or str(uuid.uuid4())
    meta_obj = metadata if isinstance(metadata, dict) else {}

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            # Verify conversation ownership before inserting
            cur.execute(
                "SELECT id FROM conversations WHERE id = %s AND user_id = %s",
                (valid_conv_id, user_id),
            )
            if not cur.fetchone():
                return None

            cur.execute(
                """
                INSERT INTO messages (id, conversation_id, user_id, role, content, metadata)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id, conversation_id, role, content, metadata, created_at
                """,
                (msg_id, valid_conv_id, user_id, role, str(content), Json(meta_obj)),
            )
            inserted = cur.fetchone()

            cur.execute(
                "UPDATE conversations SET updated_at = NOW() WHERE id = %s AND user_id = %s",
                (valid_conv_id, user_id),
            )
            return _serialize_row(dict(inserted))


def update_message_metadata(
    user_id: str,
    conversation_id: str,
    message_id: str,
    metadata_patch: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    ensure_schema()
    valid_conv_id = validate_uuid(conversation_id)
    valid_msg_id = validate_uuid(message_id)
    if not valid_conv_id or not valid_msg_id or not isinstance(metadata_patch, dict):
        return None

    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                UPDATE messages
                SET metadata = COALESCE(metadata, '{}'::jsonb) || %s::jsonb
                WHERE id = %s AND conversation_id = %s AND user_id = %s
                RETURNING id, conversation_id, role, content, metadata, created_at
                """,
                (json.dumps(metadata_patch), valid_msg_id, valid_conv_id, user_id),
            )
            row = cur.fetchone()
            return _serialize_row(dict(row)) if row else None


def get_recent_messages_for_context(
    user_id: str,
    conversation_id: str,
    limit: int = 16,
) -> Dict[str, Any]:
    """Fetch patient_profile, summary, title, and recent messages for sliding-window AI context."""
    ensure_schema()
    valid_conv_id = validate_uuid(conversation_id)
    if not valid_conv_id:
        return {}

    safe_limit = max(1, min(int(limit), 40))
    with get_connection() as conn:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT id, title, patient_profile, summary
                FROM conversations
                WHERE id = %s AND user_id = %s
                """,
                (valid_conv_id, user_id),
            )
            conv = cur.fetchone()
            if not conv:
                return {}

            cur.execute(
                """
                SELECT role, content
                FROM (
                    SELECT role, content, created_at
                    FROM messages
                    WHERE conversation_id = %s AND user_id = %s
                    ORDER BY created_at DESC
                    LIMIT %s
                ) sub
                ORDER BY created_at ASC
                """,
                (valid_conv_id, user_id, safe_limit),
            )
            msgs = cur.fetchall()
            return {
                "title": conv["title"],
                "patient_profile": conv["patient_profile"] or {},
                "summary": conv["summary"] or "",
                "messages": [{"role": m["role"], "content": m["content"]} for m in msgs],
            }
