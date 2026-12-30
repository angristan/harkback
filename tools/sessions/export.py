"""Build one private Harkback database from a quiescent session archive."""

import argparse
import hashlib
import json
import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime
from pathlib import Path

import claude
import codex
import pi
import vibe

SCHEMA = """
CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    revision TEXT NOT NULL,
    updated TEXT
);
CREATE TABLE messages (
    session_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','assistant')),
    text TEXT NOT NULL,
    created_ms TEXT,
    PRIMARY KEY (session_id, position),
    UNIQUE (session_id, id)
);
"""


def milliseconds(stamp):
    if stamp is None:
        return None
    if isinstance(stamp, str):
        date = datetime.fromisoformat(stamp)
        if date.tzinfo is None:
            raise ValueError("ambiguous timestamp")
        stamp = date.timestamp()
    if type(stamp) not in (int, float):
        raise ValueError("invalid timestamp")
    ms = round(stamp * 1000 if stamp < 100_000_000_000 else stamp)
    if not 0 <= ms <= 253402300799999:
        raise ValueError("timestamp out of range")
    return ms


def identifier(value):
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        raise ValueError("invalid identifier")
    return value


def store(db, sessions):
    db.executescript(SCHEMA)
    chats = messages = empty = 0
    for session, rows in sessions:
        identifier(session)
        digest = hashlib.sha256()
        updated = None
        count = 0
        for key, role, text, stamp in rows:
            if not text.strip():
                continue
            created = milliseconds(stamp)
            if created is not None and (updated is None or updated < created):
                updated = created
            message = (identifier(key), role, text, created)
            db.execute(
                "INSERT INTO messages VALUES (?,?,?,?,?,?)", (session, count, *message)
            )
            digest.update(json.dumps(message, ensure_ascii=False).encode())
            count += 1
        if not count:
            empty += 1
            continue
        db.execute(
            "INSERT INTO sessions VALUES (?,?,?)",
            (session, digest.hexdigest(), updated),
        )
        chats += 1
        messages += count
    if not chats:
        raise ValueError("no visible conversations")
    return {"sessions": chats, "messages": messages, "empty": empty}


def export(sessions, output):
    # Publish only a complete, closed database. Do not overwrite another
    # export or accidentally replace an input database on a path typo.
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        path = Path(temp) / "snapshot.db"
        with closing(sqlite3.connect(path)) as db, db:
            report = store(db, sessions)
        path.chmod(0o600)
        os.link(path, output)
    return report


def main():
    readers = {"pi": pi, "claude": claude, "codex": codex, "vibe": vibe}
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("format", choices=readers)
    parser.add_argument("root", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if not args.root.is_dir() or args.root.is_symlink():
        parser.error("expected a session directory")
    if args.output.exists():
        parser.error("choose a new output file")
    os.umask(0o077)
    reader = readers[args.format]
    print(json.dumps(export(reader.sessions(args.root), args.output)))


if __name__ == "__main__":
    main()
