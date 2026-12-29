import { candidates, opencode, privateOutput, withIndex } from "./capture"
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

// A replay interrupted after a complete line is still valid JSONL.
export function verifyDevelopment(rows: Omit<Row, "result">[]) {
  const expected = cases()
  if (rows.length !== expected.length || rows.some(({ query, kind, source, answer }, i) => {
    const label = expected[i]
    return query !== label.query || kind !== label.kind || source !== label.source || answer !== label.answer
  })) throw Error("Incomplete or mismatched development capture")
}

export function fictionalSessions() {
  return [...recall.sources, ...fusion.sources].map(({ id, title, turns }) => ({
    id, title, messages: turns.flatMap(({ question, answer }, i) => [
      { id: `${id}-q${i}`, user: true, text: question },
      { id: `${id}-a${i}`, user: false, text: answer },
    ]),
  }))
}

if (import.meta.main) {
  const [binary, encoder, weights] = Bun.argv.slice(2)
  if (Bun.argv.length < 4 || Bun.argv.length > 5) throw Error("Usage: bun bench/selector.ts /path/to/harkback ENCODER [L:V] > private.jsonl")
  privateOutput()
  const sessions = fictionalSessions()
  await withIndex(binary, encoder, root => ({ ...opencode(root, sessions), weights }), async lookup => {
    for (const label of cases()) {
      const result = await candidates(lookup, label.query)
      if (result.corpus?.documents !== 68) throw Error("Expected 68 indexed passages")
      console.log(JSON.stringify({ ...label, result }))
    }
  })
}
