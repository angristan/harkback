import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

import export


@unittest.skipUnless(os.getenv("HARKBACK"), "set HARKBACK to the release CLI")
class AdapterTests(unittest.TestCase):
    def test_find_and_read_snapshot(self):
        def run(*args):
            return json.loads(subprocess.check_output([os.environ["HARKBACK"], *args]))

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            db = root / "input.db"
            library = root / "library.json"
            source = {
                "name": "chats",
                "source": str(db),
                "adapter": str(Path("adapters/sessions.lua").resolve()),
                "cache": str(root / "cache"),
            }
            library.write_text(json.dumps({"sources": [source]}))
            question = ("q", "user", "Where is the lighthouse?", 1704067200)
            answer = ("a", "assistant", "By the port.", None)
            export.export([("trip", [question, answer])], db)
            run("sync-all", library)
            hit = run("find", library, "lighthouse")["hits"][0]
            self.assertEqual(hit["source"], "trip")
            result = run("read", library, "chats", "trip", "--message", "q")
            self.assertEqual(result["messages"][0]["created_ms"], 1704067200000)
            self.assertEqual(result["messages"][0]["text"], question[2])
            turn = run("read", library, "chats", "trip", "--turn", "q")
            self.assertEqual([m["id"] for m in turn["messages"]], ["q", "a"])
