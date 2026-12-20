from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

DEFAULT_CACHE_PATH = Path(__file__).resolve().parent / "cache" / "civic_cache.sqlite"


class CivicCache:
    """Lightweight SQLite cache for raw civic API/FTP/PDF responses."""

    def __init__(self, db_path: Path = DEFAULT_CACHE_PATH) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self.db_path))
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS raw_artifacts (
                cache_key TEXT PRIMARY KEY,
                source_name TEXT NOT NULL,
                url TEXT NOT NULL,
                fetched_at TEXT NOT NULL,
                payload TEXT NOT NULL
            )
            """
        )
        self._conn.commit()

    @staticmethod
    def make_key(source_name: str, url: str) -> str:
        digest = hashlib.sha256(f"{source_name}:{url}".encode("utf-8")).hexdigest()[:24]
        return f"{source_name}:{digest}"

    def get(self, source_name: str, url: str) -> Optional[dict[str, Any]]:
        key = self.make_key(source_name, url)
        row = self._conn.execute(
            "SELECT fetched_at, payload FROM raw_artifacts WHERE cache_key = ?", (key,)
        ).fetchone()
        if not row:
            return None
        return {"fetched_at": row[0], "payload": json.loads(row[1])}

    def set(self, source_name: str, url: str, payload: Any) -> str:
        key = self.make_key(source_name, url)
        fetched_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        self._conn.execute(
            """
            INSERT OR REPLACE INTO raw_artifacts (cache_key, source_name, url, fetched_at, payload)
            VALUES (?, ?, ?, ?, ?)
            """,
            (key, source_name, url, fetched_at, json.dumps(payload)),
        )
        self._conn.commit()
        return fetched_at

    def close(self) -> None:
        self._conn.close()
