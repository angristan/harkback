"""Exercise the compiled engine with a disposable WAL database. No agent data."""
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

BINARY = Path(sys.argv.pop(1)).resolve()
ADAPTER = Path(__file__).resolve().parents[1] / "adapters/opencode.lua"


class Prototype(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = sqlite3.connect(self.root / "source.db")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA wal_autocheckpoint=0;
            CREATE TABLE session_v2(id TEXT PRIMARY KEY, parent_id TEXT);
            CREATE TABLE session_message(
              id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INT,
              time_updated INT NOT NULL, data TEXT NOT NULL);
            CREATE TABLE session_part(
              message_id TEXT, session_id TEXT, ordinal INT, type TEXT,
              time_updated INT NOT NULL, data TEXT NOT NULL,
              PRIMARY KEY(message_id, ordinal));
            INSERT INTO session_v2 VALUES ('a',NULL), ('b',NULL), ('sub','a');
        """)
        self.message("a", "m1", "user", 1, text="Où est le café ?")
        self.message("a", "m2", "assistant", 2, content=[])
        self.message("a", "hidden", "synthetic", 3, text="syntheticpayload")
        self.message("sub", "child", "user", 1, text="childpayload")
        self.message("b", "m3", "user", 1, text="Railway?")
        self.message("b", "m4", "assistant", 2, content=[
            {"type": "reasoning", "text": "privatepayload"},
            {"type": "text", "text": "Tramway."}])
        for pos, kind, value in [(3, "text", "Montmartre."), (1, "text", "Paris,"),
                                  (0, "reasoning", "privatepayload"), (2, "tool", "toolpayload")]:
            self.db.execute("INSERT INTO session_part VALUES ('m2','a',?,?,1,?)",
                            (pos, kind, json.dumps({"text": value})))
        self.db.commit()
        self.script = self.root / "adapter.lua"
        self.script.write_bytes(ADAPTER.read_bytes())

    def message(self, source, mid, role, seq, **data):
        self.db.execute("INSERT INTO session_message VALUES (?,?,?,?,1,?)",
                        (mid, source, role, seq, json.dumps(data)))

    def invoke(self, *args, fail=False):
        result = subprocess.run([BINARY, *args], cwd=self.root, timeout=15,
                                capture_output=True, text=True)
        if fail:
            self.assertNotEqual(result.returncode, 0)
            self.assertGreater(result.returncode, 0, "signal")
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def sync(self, *, fail=False, force=False):
        return self.invoke("rescan" if force else "sync", "cache", self.script,
                           "source.db", fail=fail)

    def hits(self, word):
        return self.invoke("search", "cache", word)["hits"]

    def test_citations_and_visibility(self):
        self.assertEqual(self.sync()["extracted"], 2)
        hit, = self.hits("Montmartre")
        self.assertEqual(hit["source"], "a")
        self.assertEqual(hit["passage"]["text"], "Où est le café ?\nParis,\nMontmartre.")
        self.assertEqual([p["message_id"] for p in hit["passage"]["parts"]], ["m1", "m2"])
        self.assertEqual([p["role"] for p in hit["passage"]["parts"]], ["user", "assistant"])
        self.assertEqual(hit["passage"]["parts"][0]["end"], len("Où est le café ?".encode()))
        self.assertEqual(self.hits("tramway")[0]["source"], "b")
        for needle in ["privatepayload", "toolpayload", "syntheticpayload", "childpayload"]:
            self.assertFalse(self.hits(needle))

    def test_incremental_wal(self):
        first = self.sync()
        self.db.execute("""UPDATE session_part SET data='{"text":"Lyon"}', time_updated=2
                           WHERE message_id='m2' AND ordinal=3""")
        idle = self.sync()
        self.assertEqual(idle["extracted"], 0)
        self.assertEqual(idle["index"]["generation"], first["index"]["generation"])
        self.db.commit()
        changed = self.sync()
        self.assertEqual(changed["extracted"], 1)
        self.assertEqual(changed["index"]["upserts"], 1)
        self.assertTrue(self.hits("lyon"))
        self.assertFalse(self.hits("montmartre"))
        self.message("a", "m5", "user", 4, text="Météorite")
        self.db.commit()
        report = self.sync()
        self.assertEqual(report["index"]["unchanged"], 1)
        self.assertEqual(report["index"]["upserts"], 1)
        self.db.executescript("""
            DELETE FROM session_part WHERE ordinal=1;
            DELETE FROM session_v2 WHERE id='b';
        """)
        report = self.sync()
        self.assertEqual((report["extracted"], report["removed"]), (1, 1))
        self.assertFalse(self.hits("paris"))
        self.assertFalse(self.hits("tramway"))
        self.assertTrue(self.hits("lyon"))

    def test_runtime_adapter(self):
        before = hashlib.sha256(BINARY.read_bytes()).digest()
        self.sync()
        self.script.write_text("""
            assert(api_version == 1)
            function discover(rows) return {complete=true, items=rows} end
            function read(rows)
                return {complete=true, items={{id='msg', role='user', text='Waterlily'}}}
            end
            return {inventory_sql="SELECT 'new' AS id, 'one' AS revision",
                    messages_sql="SELECT ?1 AS id"}
        """)
        self.assertEqual(self.sync()["extracted"], 1)
        self.assertFalse(self.hits("montmartre"))
        self.assertTrue(self.hits("waterlily"))
        self.script.write_text(self.script.read_text().replace("Waterlily", "Orchid"))
        self.assertEqual(self.sync()["extracted"], 1)
        self.assertTrue(self.hits("orchid"))
        self.assertFalse(self.hits("waterlily"))
        self.assertEqual(before, hashlib.sha256(BINARY.read_bytes()).digest())

    def test_failed_sync_keeps_previous_generation(self):
        self.sync()
        state = self.root / "cache/state.json"
        previous = state.read_bytes()
        adapter = ADAPTER.read_text()
        for bad in ["not lua!", adapter.replace("local sources = {}", "error('broken')"),
                    adapter.replace("complete = true", "complete = false"),
                    adapter.replace("items = sources", "items = {[2] = sources[1]}"),
                    adapter.replace("local messages = {}", "error('bad row')"),
                    adapter.replace("local messages = {}", "while true do end"),
                    adapter.replace("return {complete = true, items = sources}",
                                    "return {complete = true, items = {sources[1], sources[1]}}"),
                    adapter.replace("inventory_sql = [[", "inventory_sql = [[DELETE FROM session_v2; "),
                    adapter.replace("inventory_sql = [[", "inventory_sql = [[ATTACH ':memory:' AS other; ")]:
            self.script.write_text(bad)
            self.sync(fail=True)
            self.assertEqual(state.read_bytes(), previous)
            self.assertTrue(self.hits("montmartre"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM session_v2").fetchone()[0], 3)
        self.script.write_bytes(ADAPTER.read_bytes())
        self.db.execute("UPDATE session_message SET data='bad', time_updated=3 WHERE id='m1'")
        self.db.commit()
        self.sync(fail=True)
        self.assertEqual(state.read_bytes(), previous)
        self.assertTrue(self.hits("tramway"))

    def test_incomplete_inventory_preserves_index(self):
        self.sync()
        state = self.root / "cache/state.json"
        previous = state.read_bytes()
        self.db.execute("DELETE FROM session_v2 WHERE id='b'")
        self.db.commit()
        self.script.write_text(ADAPTER.read_text().replace("complete = true", "complete = false"))
        self.sync(fail=True)
        self.assertEqual(state.read_bytes(), previous)
        self.assertTrue(self.hits("tramway"))

    def test_recover_after_publication(self):
        self.sync()
        state = self.root / "cache/state.json"
        pending = json.loads(state.read_bytes())
        self.db.execute("INSERT INTO session_v2 VALUES ('c',NULL)")
        self.message("c", "m5", "user", 1, text="Meridian")
        self.db.commit()
        self.sync()
        self.assertTrue(self.hits("meridian"))
        # Simulate the durable state immediately after index publication
        # and before the successful sync replaces the pending inventory.
        pending.update(adapter="", pending=["c"])
        state.write_text(json.dumps(pending))
        self.db.execute("DELETE FROM session_v2 WHERE id='c'")
        self.db.commit()
        report = self.sync()
        self.assertEqual((report["extracted"], report["removed"]), (2, 1))
        self.assertFalse(self.hits("meridian"))
        self.assertTrue(self.hits("tramway"))
        self.assertEqual(self.sync()["extracted"], 0)

    def test_refuse_another_database(self):
        self.sync()
        self.invoke("sync", "cache", self.script, "other.db", fail=True)
        self.assertFalse((self.root / "other.db").exists())
        with sqlite3.connect(self.root / "other.db") as db:
            db.execute("CREATE TABLE unrelated(id TEXT)")
        self.invoke("sync", "cache", self.script, "other.db", fail=True)
        self.assertTrue(self.hits("tramway"))

    def test_mixed_assistant(self):
        self.db.execute("""UPDATE session_message
            SET data='{"content":[{"type":"tool"},{"type":"text","text":"Bistro"}]}'
            WHERE id='m2'""")
        self.db.commit()
        self.sync()
        hit, = self.hits("bistro")
        self.assertTrue(hit["passage"]["text"].endswith("Paris,\nMontmartre.\nBistro"))
        self.db.execute("UPDATE session_message SET data='{}', time_updated=3 WHERE id='m2'")
        self.db.commit()
        self.sync(fail=True)
        self.assertTrue(self.hits("bistro"))

    def test_empty(self):
        self.db.execute("DELETE FROM session_v2")
        self.db.commit()
        self.assertEqual(self.sync()["discovered"], 0)
        self.assertFalse(self.hits("tramway"))

    def test_empty_after_deletion(self):
        self.sync()
        self.db.execute("DELETE FROM session_v2")
        self.db.commit()
        self.assertEqual(self.sync()["removed"], 2)
        self.sync(force=True)
        self.assertFalse(self.hits("tramway"))

    def test_mismatched_restore(self):
        self.sync()
        path = self.root / "cache/state.json"
        previous = path.read_bytes()
        self.message("a", "m5", "user", 4, text="Meridian")
        self.db.commit()
        self.sync()
        path.write_bytes(previous)
        self.sync(fail=True)
        self.sync(fail=True, force=True)
        self.invoke("search", "cache", "meridian", fail=True)

    def test_rescan(self):
        self.sync()
        self.db.execute("""UPDATE session_message SET data='{"text":"Changed"}' WHERE id='m1'""")
        self.db.commit()
        self.assertEqual(self.sync(force=True)["extracted"], 2)
        self.assertTrue(self.hits("changed"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
