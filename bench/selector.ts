import { Database } from "bun:sqlite"
import { join } from "node:path"
import { privateOutput, withIndex } from "./capture"
import type { Hit } from "../plugin/recall"
import type { Corpus } from "../plugin/terms"
import dialogue from "./dialogue.json"
import fusion from "./fusion.json"
import holdout from "./holdout.json"
import recall from "./recall.json"
import translated from "./translated.json"

export type Row = {
  query: string
  kind: string
  source: string
  answer: string
  result: { hits: Hit[]; corpus?: Corpus }
}

// Each probe starts a fresh session, even on a change of topic.
export function cases(): Omit<Row, "result">[] {
  return [
    ...recall.queries,
    ...fusion.queries,
    ...holdout.queries,
    ...translated.queries.map(q => ({ ...q, kind: "translated" })),
    ...dialogue.queries.filter(q => q.kind !== "followup"),
  ].map(({ text, kind, source, answer }) => ({ query: text, kind, source, answer }))
}

// Same inline OpenCode envelopes as replay's seed(), retaining the chat titles.
function seed(path: string) {
  const db = new Database(path)
  try {
    db.exec(`
      CREATE TABLE session_v2(id TEXT PRIMARY KEY, parent_id TEXT, title TEXT);
      CREATE TABLE session_message(
        id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INT, time_updated INT, data TEXT, time_created INT);
      CREATE TABLE session_part(
        message_id TEXT, session_id TEXT, ordinal INT, type TEXT, time_updated INT, data TEXT);
    `)
    const chat = db.prepare("INSERT INTO session_v2 VALUES (?, NULL, ?)")
    const message = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, 1, ?, NULL)")
    db.transaction(() => {
      for (const { id, title, turns } of [...recall.sources, ...fusion.sources]) {
        chat.run(id, title)
        for (const [i, { question, answer }] of turns.entries()) {
          message.run(`${id}-q${i}`, id, "user", 2 * i, JSON.stringify({ text: question }))
          message.run(`${id}-a${i}`, id, "assistant", 2 * i + 1,
            JSON.stringify({ content: [{ type: "text", text: answer }] }))
        }
      }
    })()
  } finally {
    db.close()
  }
}

if (import.meta.main) {
  const [binary, port] = Bun.argv.slice(2)
  if (Bun.argv.length !== 4) throw Error("Usage: bun bench/selector.ts /path/to/harkback PORT > private.jsonl")
  privateOutput()
  await withIndex(binary, port, root => {
    const source = join(root, "source.db")
    seed(source)
    return { name: "opencode", source, adapter: join(import.meta.dir, "../adapters/opencode.lua"), count: 20 }
  }, async lookup => {
    for (const label of cases()) {
      const result = await lookup("suggest-hybrid", [label.query], undefined, performance.now() + 1000)
      if (result.corpus?.documents !== 68) throw Error("Expected 68 indexed passages")
      console.log(JSON.stringify({ ...label, result }))
    }
  })
}
