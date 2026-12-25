"""Exercise the file adapter with disposable Markdown notes only."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

BINARY = Path(sys.argv.pop(1)).resolve()
ADAPTER = Path(__file__).resolve().parents[1] / "adapters/obsidian.lua"


class Obsidian(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.vault = self.root / "vault"
        self.vault.mkdir()

    def note(self, name, text):
        path = self.vault / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode())
        return path

    def invoke(self, *args, fail=False):
        result = subprocess.run([BINARY, *args], cwd=self.root, timeout=15,
                                capture_output=True, text=True)
        if fail:
            self.assertGreater(result.returncode, 0, result)
            return
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def sync(self, *, force=False, fail=False, adapter=ADAPTER):
        return self.invoke("rescan" if force else "sync", "cache", adapter,
                           self.vault, fail=fail)

    def hits(self, word):
        return self.invoke("search", "cache", word)["hits"]

    def snapshot(self):
        return {p: p.lstat().st_ctime_ns for p in (self.vault, *self.vault.rglob("*"))}

    def test_visibility_and_citations(self):
        name = "Dossiers/Été/Café Montmartre.v2.Md"
        title = Path(name).stem
        body = "---\r\ntag: forêt\r\n---\r\n# Étape 🚲\r\n[[Tramway]] **ici**  \r\n"
        note = self.note(name, body)
        self.note("Blankpage.md", "")
        for hidden in [".hidden.md", "Dossiers/.private/note.md", "note.md.bak", "raw.txt"]:
            self.note(hidden, "excludedpayload")
        outside = self.root / "outside"
        outside.mkdir()
        (outside / "secret.md").write_bytes(b"excludedpayload")
        (self.vault / "alias.md").symlink_to(outside / "secret.md")
        (self.vault / "hardlink.md").hardlink_to(outside / "secret.md")
        (self.vault / "linked").symlink_to(outside, target_is_directory=True)
        before = self.snapshot()
        self.assertEqual(self.sync()["discovered"], 2)
        self.assertFalse(self.hits("excludedpayload"))
        hit, = self.hits("tramway")
        self.assertEqual(hit["source"], name)
        self.assertEqual(self.hits("montmartre")[0]["source"], name)
        self.assertEqual(hit["passage"]["text"], title + "\n" + body)
        self.assertEqual(hit["passage"]["parts"], [
            {"message_id": "title", "role": "title", "start": 0, "end": len(title.encode())},
            {"message_id": "body", "role": "note", "start": 0, "end": len(body.encode())},
        ])
        empty, = self.hits("blankpage")
        self.assertEqual(empty["passage"]["text"], "Blankpage")
        self.assertEqual(note.read_bytes(), body.encode())
        self.assertEqual(self.snapshot(), before)

    def test_long_note_offsets(self):
        body = ("Été 🚲\r\n" * 500 + "Dernière halte : terminus\r\n").encode()
        (self.vault / "route.md").write_bytes(body)
        self.sync()
        hit, = self.hits("terminus")
        part, = hit["passage"]["parts"]
        self.assertEqual((part["message_id"], part["role"]), ("body", "note"))
        self.assertGreater(part["start"], 0)
        self.assertEqual(part["end"], len(body))
        self.assertEqual(hit["passage"]["text"].encode(), body[part["start"]:part["end"]])

    def test_incremental_sync_and_rename(self):
        path = self.note("oldname.md", "orchid")
        self.note("stable.md", "untouched")
        first = self.sync()
        idle = self.sync()
        self.assertEqual(idle["extracted"], 0)
        self.assertEqual(idle["index"]["generation"], first["index"]["generation"])
        stat = path.stat()
        path.write_bytes(b"violet")
        os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        self.assertEqual(self.sync()["extracted"], 1)
        self.assertFalse(self.hits("orchid"))
        self.assertEqual(self.hits("violet")[0]["source"], "oldname.md")
        self.assertEqual(self.sync(force=True)["extracted"], 2)
        moved = path.rename(self.vault / "newname.md")
        report = self.sync()
        self.assertEqual((report["removed"], report["extracted"]), (1, 1))
        self.assertFalse(self.hits("oldname"))
        hit, = self.hits("violet")
        self.assertEqual(hit["source"], "newname.md")
        moved.unlink()
        self.assertEqual(self.sync()["removed"], 1)
        self.assertFalse(self.hits("violet"))
        self.assertTrue(self.hits("untouched"))

    def test_invalid_utf8_preserves_index(self):
        old = self.note("before.md", "primrose")
        self.sync()
        old.unlink()
        self.note("after.md", "daffodil")
        (self.vault / "broken.md").write_bytes(b"bad \xff")
        self.sync(fail=True)
        self.assertTrue(self.hits("primrose"))
        self.assertFalse(self.hits("daffodil"))

    def test_incomplete_or_invented_inventory(self):
        self.note("note.md", "meadow")
        (self.root / "outside.md").write_bytes(b"outsidepayload")
        script = self.root / "inventory.lua"
        # Keep the real adapter's read function, replacing only discovery.
        base = "local config = (function()\n" + ADAPTER.read_text() + "\nend)()\n"
        for complete, items, fail in [
            ("true", "{{id='note.md'}}", False),
            ("false", "{}", True),
            ("true", "{{id='invented.md'}}", True),
            ("true", "{{id='note.md'}, {id='note.md'}}", True),
            ("true", "{{id='../outside.md'}}", True),
        ]:
            with self.subTest(complete=complete, items=items):
                script.write_text(base + """
                    function discover(rows)
                        return {complete=%s, items=%s}
                    end
                    return config
                """ % (complete, items))
                self.sync(adapter=script, fail=fail)
                self.assertTrue(self.hits("meadow"))
                self.assertFalse(self.hits("outsidepayload"))

    def test_reject_cache_in_vault_before_writing(self):
        self.note("notes/a.md", "meadow")
        (self.root / "alias").symlink_to(self.vault, target_is_directory=True)
        before = self.snapshot()
        for cache in ["vault", "vault/cache", "vault/notes", "alias/cache",
                      "alias/notes", "alias/../vault/cache"]:
            with self.subTest(cache=cache):
                self.invoke("sync", cache, ADAPTER, self.vault, fail=True)
                self.assertEqual(self.snapshot(), before)

    def test_validate_source_before_creating_cache(self):
        note = self.note("a.md", "meadow")
        before = self.snapshot()
        self.invoke("sync", self.vault, ADAPTER, note, fail=True)
        self.assertEqual(self.snapshot(), before)
        self.invoke("sync", "missing", ADAPTER.with_name("opencode.lua"), self.vault, fail=True)
        self.assertFalse((self.root / "missing").exists())

    def test_directory_flag_survives_interrupted_sync(self):
        self.note("old.md", "meadow")
        self.sync()
        state = self.root / "cache/state.json"
        pending = json.loads(state.read_bytes())
        pending.update(adapter="", pending=["old.md"])
        state.write_text(json.dumps(pending))
        previous = state.read_bytes()
        self.vault.rename(self.root / "original")
        # A valid SQLite file with an adapter that needs no specific schema.
        with sqlite3.connect(self.vault) as db:
            db.execute("CREATE TABLE example(id TEXT)")
        script = self.root / "other.lua"
        script.write_text("""
            function discover(rows) return {complete=true, items={}} end
            return {inventory_sql="SELECT id FROM example"}
        """)
        self.sync(adapter=script, fail=True)
        self.assertEqual(state.read_bytes(), previous)

    def test_duplicate_names_and_runtime_filter(self):
        self.note("A/plan.md", "tramway")
        self.note("B/plan.md", "railway")
        self.sync()
        self.assertEqual({h["source"] for h in self.hits("plan")}, {"A/plan.md", "B/plan.md"})
        adapter = self.root / "filter.lua"
        adapter.write_text(ADAPTER.read_text().replace(
            'if row.id:sub(-3)', 'if row.id:sub(1, 2) == "A/" and row.id:sub(-3)'))
        report = self.sync(adapter=adapter)
        self.assertEqual((report["extracted"], report["removed"]), (1, 1))
        self.assertEqual(self.hits("plan")[0]["source"], "A/plan.md")
        self.assertFalse(self.hits("railway"))

    def test_reject_another_vault(self):
        self.note("note.md", "meadow")
        self.sync()
        other = self.root / "other"
        other.mkdir()
        (other / "note.md").write_bytes(b"mountain")
        for command in ["sync", "rescan"]:
            self.invoke(command, "cache", ADAPTER, other, fail=True)
            self.assertTrue(self.hits("meadow"))
            self.assertFalse(self.hits("mountain"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
