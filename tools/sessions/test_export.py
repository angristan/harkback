import json
import sqlite3
import tempfile
import unittest
from compression import zstd
from contextlib import closing
from pathlib import Path

import codex
import export


def event(kind, **fields):
    return json.dumps({"type": "event_msg", "payload": {"type": kind, **fields}})


def header(**fields):
    return json.dumps({"type": "session_meta", "payload": {"id": "chat", **fields}})


class CodexTests(unittest.TestCase):
    def test_compressed_and_plain(self):
        item = {
            "type": "AgentMessage",
            "id": "a",
            "content": [{"type": "Text", "text": "yes"}],
        }
        lines = [header(), event("item_completed", item=item)]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            plain = root / "rollout-test.jsonl"
            with zstd.open(str(plain) + ".zst", "wt") as f:
                f.write("\n".join(lines))
            sibling = root / "unrelated"
            sibling.write_text("skip")
            plain.symlink_to(sibling)
            self.assertEqual(
                list(codex.sessions(root)),
                [("chat", [("item:a", "assistant", "yes", None)])],
            )
            plain.unlink()
            plain.write_text(
                "\n".join([header(), event("user_message", message="plain")])
            )
            self.assertEqual(
                list(codex.sessions(root)),
                [("chat", [("record:2", "user", "plain", None)])],
            )

    def test_visible_turns_only(self):
        lines = [
            header(),
            event("user_message", message="context\n## My request for Codex: keep"),
            event("agent_message", message="hidden", moderation={"status": "blocked"}),
            json.dumps({"type": "response_item", "payload": {"type": "message"}}),
            event("user_message", message=""),
            event("agent_message", message="undone"),
            event("thread_rolled_back", num_turns=1),
        ]
        self.assertEqual(
            codex.rollout(lines), ("chat", [("record:2", "user", "keep", None)])
        )
        self.assertIsNone(codex.rollout([header(source={"subagent": {}})]))
        item = {"type": "UserMessage", "id": "b", "content": []}
        with self.assertRaises(ValueError):
            codex.rollout([*lines, event("item_completed", item=item)])

    def test_large_tool_record(self):
        tool = json.dumps(
            {"type": "response_item", "payload": {"output": "x" * (16 << 20)}}
        )
        lines = [header(), tool, event("user_message", message="hello")]
        self.assertEqual(codex.rollout(lines)[1], [("record:3", "user", "hello", None)])


class SnapshotTests(unittest.TestCase):
    def test_revision_and_timestamps(self):
        def revision(text, stamp):
            with closing(sqlite3.connect(":memory:")) as db:
                export.store(db, [("chat", [("1", "user", text, stamp)])])
                return db.execute("SELECT revision, updated FROM sessions").fetchone()

        initial = revision("a", "2024-01-01T01:00:00+01:00")
        self.assertEqual(initial[1], "1704067200000")
        self.assertEqual(initial, revision("a", 1704067200))
        self.assertEqual(initial, revision("a", 1704067200000))
        self.assertNotEqual(initial[0], revision("a", None)[0])
        self.assertNotEqual(initial[0], revision("b", 1704067200)[0])

    def test_atomic_export(self):
        row = ("1", "user", "question", None)
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "chat.db"
            with self.assertRaises(sqlite3.IntegrityError):
                export.export([("chat", [row, row])], output)
            self.assertEqual(list(Path(tmp).iterdir()), [])
            report = export.export([("chat", [row]), ("empty", [])], output)
            self.assertEqual(report, {"sessions": 1, "messages": 1, "empty": 1})
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(FileExistsError):
                export.export([("another", [row])], output)
