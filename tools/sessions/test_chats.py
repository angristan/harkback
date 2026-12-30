import json
import tempfile
import unittest
from pathlib import Path

import claude
import pi
from transcript import branch


def lines(*rows):
    return map(json.dumps, rows)


def text(value, **flags):
    return {"type": "text", "text": value, **flags}


def entry(key, parent, role, content, **fields):
    return {
        "type": role,
        "message": {"role": role, "content": content},
        "uuid": key,
        "parentUuid": parent,
        "sessionId": "chat",
        **fields,
    }


class PiTests(unittest.TestCase):
    def test_active_branch_across_compaction(self):
        def message(key, parent, role, content):
            return {
                "type": "message",
                "id": key,
                "parentId": parent,
                "message": {"role": role, "content": content, "timestamp": 123},
            }

        blocks = [
            text("first"),
            {"type": "thinking", "thinking": "skip"},
            {"type": "toolCall", "text": "skip"},
            text("skip", hidden=True),
            text("last"),
        ]
        rows = lines(
            {"type": "session", "version": 3, "id": "chat"},
            message("u", None, "user", [text("ask"), {"type": "image"}]),
            message("old", "u", "assistant", "discarded"),
            {"type": "compaction", "id": "c", "parentId": "u", "summary": "skip"},
            message("t", "c", "toolResult", "skip"),
            message("s", "t", "system", "skip"),
            message("a", "s", "assistant", blocks),
            {"type": "custom_message", "id": "x", "parentId": "a", "content": "skip"},
        )
        self.assertEqual(
            next(pi.transcript(rows)),
            (
                "chat",
                [("u", "user", "ask", 123), ("a", "assistant", "first\nlast", 123)],
            ),
        )

    def test_unversioned_linear_log(self):
        rows = lines(
            {"type": "session", "id": "old"},
            {"type": "model_change"},
            {"type": "message", "message": {"role": "user", "content": "ask"}},
        )
        self.assertEqual(
            next(pi.transcript(rows)), ("old", [("record:3", "user", "ask", None)])
        )

    def test_linear_gaps_do_not_pair_unrelated_messages(self):
        header = {"type": "session", "version": 2, "id": "chat"}
        first = {
            "type": "message",
            "id": "u",
            "parentId": None,
            "message": {"role": "user", "content": "question"},
        }
        last = {
            "type": "message",
            "id": "a",
            "parentId": "missing",
            "message": {"role": "assistant", "content": "reply"},
        }
        self.assertEqual(
            list(pi.transcript(lines(header, first, last))),
            [
                ("chat:fragment:u", [("u", "user", "question", None)]),
                ("chat", [("a", "assistant", "reply", None)]),
            ],
        )
        reset = {**last, "parentId": None}
        self.assertEqual(
            list(pi.transcript(lines(header, first, reset))),
            [("chat", [("a", "assistant", "reply", None)])],
        )

    def test_no_guessing_at_gaps_or_cycles(self):
        row = ("a", "user", "ask", None)
        with self.assertWarnsRegex(UserWarning, "missing parent"):
            self.assertEqual(branch({"a": (None, row), "b": ("missing", None)}), [])
        with self.assertRaises(ValueError):
            branch({"a": ("b", row), "b": ("a", None)})


class ClaudeTests(unittest.TestCase):
    def test_branch_and_compact_boundary(self):
        stamp = "2024-01-01T00:00:00Z"
        rows = lines(
            entry("u", None, "user", "ask", timestamp=stamp),
            entry("old", "u", "assistant", "discarded"),
            {
                "type": "system",
                "uuid": "boundary",
                "parentUuid": None,
                "logicalParentUuid": "u",
            },
            entry("c", "boundary", "user", "summary", isCompactSummary=True),
            entry("a", "c", "assistant", [text("answer"), {"type": "tool_use"}]),
            entry("side", "u", "assistant", "skip", isSidechain=True),
            {"type": "last-prompt", "uuid": "metadata", "lastPrompt": "ignore"},
        )
        self.assertEqual(
            claude.transcript(rows),
            ("chat", [("u", "user", "ask", stamp), ("a", "assistant", "answer", None)]),
        )

    def test_injected_user_entries_and_synthetic_replies(self):
        for row in [
            entry("k", None, "user", "skill", isMeta=True),
            entry("k", None, "user", "status", origin={"kind": "task-notification"}),
            entry("k", None, "user", "<local-command-stdout>result"),
            entry("k", None, "user", "[Request interrupted by user]"),
            entry("k", None, "user", [{"type": "tool_result"}, text("attachment")]),
            entry("k", None, "assistant", "error", isApiErrorMessage=True),
        ]:
            self.assertIsNone(claude.message(row))
        prompt = "<task-notification> example"
        human = entry("k", None, "user", [text(prompt)], origin={"kind": "human"})
        self.assertEqual(claude.message(human), ("k", "user", prompt, None))

    def test_discovery_ignores_agents_and_symlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            project = root / "project"
            agents = project / "chat" / "subagents"
            agents.mkdir(parents=True)
            chat = project / "chat.jsonl"
            chat.write_text(json.dumps(entry("u", None, "user", "ask")))
            (agents / "nested.jsonl").write_text("skip")
            (project / "agent-side.jsonl").write_text("skip")
            (project / "link.jsonl").symlink_to(chat)
            (root / "link").symlink_to(project)
            self.assertEqual(
                list(claude.sessions(root)), [("chat", [("u", "user", "ask", None)])]
            )
