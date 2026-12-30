import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import vibe


def encode(data):
    return json.dumps(
        data, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    ).encode()


def digest(data):
    return hashlib.sha256(encode(data)).hexdigest()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encode(data) + b"\n")


def message(key, text="hidden", **fields):
    return {
        "type": "message",
        "id": key,
        "role": "user",
        "content": [{"type": "text", "text": text}],
        **fields,
    }


def snapshot(entries):
    return {
        "session": {"id": "chat"},
        "history": {"range": "latest", "entries": entries},
    }


class VibeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.chat = self.root / "unified" / "chat"
        self.folder = self.chat / "generations" / "0000000000000009"
        self.journal = self.chat / "journal" / "0000000000000008.jsonl"

    def read(self):
        return [(key, list(rows)) for key, rows in vibe.sessions(self.root)]

    def publish(self, entries=(), chunks=None, kind="root", lifetime="persistent"):
        common = {"session_id": "chat", "snapshot_sequence": 7}
        runtime = {
            **common,
            "runtime_state_version": 3,
            "session_metadata": {},
            "identity": {"kind": kind, "session_id": "chat"},
            "storage_lifetime": lifetime,
        }
        projection = {
            **common,
            "projection_state_version": 1,
            "watermark": 5,
            "snapshot": snapshot(list(entries)),
        }
        refs = None
        if chunks is not None:
            refs = []
            for chunk in chunks:
                refs.append(digest(chunk))
                write(self.chat / "chunks" / (refs[-1] + ".json"), chunk)
        write(self.folder / "runtime-state.json", runtime)
        write(self.folder / "projection-state.json", projection)
        self.journal.parent.mkdir(exist_ok=True)
        self.journal.write_bytes(b"")
        self.manifest = {
            **common,
            "manifest_version": 1,
            "generation": self.folder.name,
            "runtime_state": {"path": "runtime-state.json", "sha256": digest(runtime)},
            "projection_state": {
                "path": "projection-state.json",
                "sha256": digest(projection),
                "chunks": refs,
            },
            "recovery_journal_segment": {
                "path": "journal/" + self.journal.name,
                "first_sequence": 8,
            },
        }
        self.current = {
            **common,
            "store_format": "mistral.vibe.unified-session-store/v1",
            "generation": self.folder.name,
        }
        self.commit_manifest()

    def commit_manifest(self):
        write(self.folder / "manifest.json", self.manifest)
        self.current["manifest_sha256"] = digest(self.manifest)
        write(self.chat / "CURRENT", self.current)

    def replay(self, *records):
        previous = None
        with self.journal.open("wb") as stream:
            for number, record in enumerate(records, 8):
                row = {
                    "recovery_journal_record_version": 1,
                    "sequence": number,
                    "previous_record_sha256": previous,
                    "type": "projection_delta",
                    **record,
                }
                previous = row["record_sha256"] = digest(row)
                stream.write(encode(row) + b"\n")

    def test_legacy(self):
        folder = self.root / "session_old"
        write(folder / "meta.json", {"session_id": "old"})
        write(self.root / "session_child" / "meta.json", {"parent_session_id": "old"})
        records = [
            {"message_id": "same", "role": "user", "content": "question"},
            {"role": "tool", "content": "hidden"},
            {"role": "user", "content": "hidden", "injected": True},
            {"role": "assistant", "tool_calls": []},
            {"message_id": "same", "role": "assistant", "content": "reply"},
        ]
        (folder / "messages.jsonl").write_bytes(b"\n".join(map(encode, records)))
        self.assertEqual(
            self.read(),
            [
                (
                    "old",
                    [
                        ("line:1", "user", "question", None),
                        ("line:5", "assistant", "reply", None),
                    ],
                )
            ],
        )

    def test_current_chunks_and_journal(self):
        self.publish(
            chunks=[
                [
                    message("u", "question", createdAt=1700000000000),
                    {"type": "tool_call", "id": "t"},
                ],
                [message("a"), message("b", "next")],
            ]
        )
        write(self.folder.parent / "0000000000000010" / "manifest.json", {})
        self.replay(
            {"type": "core_input", "payload": {"text": "hidden"}},
            {
                "payload": {
                    "watermark": 6,
                    "delta": [
                        {
                            "op": "replace_entry",
                            "id": "a",
                            "entry": message("a", "café", role="assistant"),
                        },
                        {"op": "remove_entry", "id": "t"},
                        {"op": "set_envelope", "state": snapshot([])},
                        {
                            "op": "append_entry",
                            "entry": message("c", "last", role="assistant"),
                        },
                    ],
                }
            },
        )
        self.assertEqual(
            self.read(),
            [
                (
                    "chat",
                    [
                        ("u", "user", "question", 1700000000000),
                        ("a", "assistant", "café", None),
                        ("b", "user", "next", None),
                        ("c", "assistant", "last", None),
                    ],
                )
            ],
        )

    def test_resets(self):
        self.publish([message("old")])
        self.replay(
            {
                "type": "projection_advanced",
                "payload": {
                    "watermark": 6,
                    "snapshot": snapshot([message("middle")]),
                },
            },
            {
                "type": "session_relocated",
                "payload": {
                    "watermark": 7,
                    "delta": [
                        {"op": "remove_entry", "id": "middle"},
                        {
                            "op": "set_history_entries",
                            "entries": [message("new", "final")],
                        },
                    ],
                },
            },
        )
        self.assertEqual(self.read(), [("chat", [("new", "user", "final", None)])])

    def test_visibility(self):
        def part(**meta):
            return {"type": "text", "text": "hidden", "_meta": meta}

        self.publish(
            [
                message("x", content=[part(), part(**{"vibe.injected": True})]),
                message("y", hidden=True),
                message("z", role="context"),
                message("d", generationStatus="in_progress"),
                message("e", outcome={"type": "cancelled"}),
                message(
                    "u",
                    content=[
                        {"type": "text", "hidden": True, "text": "hidden"},
                        part(**{"vibe.hookContext": True}),
                        part(**{"vibe.loopInstructions": True}),
                        {"type": "image", "text": "hidden"},
                        part(**{"vibe.hookOriginalText": "original"}),
                    ],
                ),
            ]
        )
        self.assertEqual(self.read(), [("chat", [("u", "user", "original", None)])])
        for flags in [{"kind": "subagent"}, {"lifetime": "ephemeral"}]:
            self.publish([message("u")], **flags)
            self.assertEqual(self.read(), [])

    def test_bad_journal(self):
        self.publish([message("u")])
        for changes in [
            {"sequence": 9},
            {"previous_record_sha256": "a" * 64},
            {"type": "unknown"},
            {"payload": {"watermark": 4, "delta": []}},
            {
                "payload": {
                    "watermark": 6,
                    "delta": [{"op": "remove_entry", "id": "missing"}],
                }
            },
            {
                "payload": {
                    "watermark": 6,
                    "delta": [{"op": "append_entry", "entry": message("u")}],
                }
            },
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.replay({"payload": {"watermark": 6, "delta": []}, **changes})
                self.read()
        self.journal.write_bytes(b"{")
        with self.assertRaises(ValueError):
            self.read()

    def test_bad_projection(self):
        for entries in [
            [message("a", sessionId="other")],
            [message("a"), message("a")],
        ]:
            self.publish(entries)
            with self.assertRaises(ValueError):
                self.read()
        self.publish([message("a")], chunks=[])
        with self.assertRaises(ValueError):
            self.read()

    def test_bad_generation(self):
        self.publish(chunks=[[message("u")]])
        chunk = next((self.chat / "chunks").iterdir())
        write(chunk, [])
        with self.assertRaises(ValueError):
            self.read()
        self.manifest["projection_state"]["chunks"] = ["../other"]
        self.commit_manifest()
        with self.assertRaises(ValueError):
            self.read()
        self.current["generation"] = "../other"
        write(self.chat / "CURRENT", self.current)
        with self.assertRaises(ValueError):
            self.read()
        self.publish()
        self.journal.unlink()
        self.journal.symlink_to(self.root / "elsewhere")
        with self.assertRaises(ValueError):
            self.read()
