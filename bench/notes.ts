import { createHash } from "node:crypto"
import { notes, withIndex } from "./capture"
import { collect, totals } from "./transfer"

type Fixture = {
  documents: { scope: string; id: string; title: string; body: string }[]
  queries: { scope: string; group: string; text: string; judgments: { id: string; grade: number }[] }[]
}

// Each question with a positive judgment has one target inside its own
// scope. The other scopes never supply distractors or missing evidence.
export function scopes({ documents, queries }: Fixture) {
  const names = new Set(documents.map(d => d.scope))
  if (queries.some(q => !names.has(q.scope))) throw Error("Unknown scope")
  return Array.from(names, scope => {
    const texts = documents.filter(d => d.scope === scope).map((d): [string, string] => [d.id, `${d.title}\n${d.body}`])
    const ids = new Set(texts.map(([id]) => id))
    if (ids.size !== texts.length) throw Error("Duplicate document")
    const probes = queries.flatMap(({ scope: name, group, text, judgments }) => {
      if (name !== scope || !judgments.length) return []
      const { id, grade } = judgments[0]
      if (judgments.length !== 1 || grade !== 1 || !ids.has(id)) throw Error("Invalid note judgment")
      return [{ query: text, group, source: id, answer: "" }]
    })
    return { texts, probes }
  })
}

export async function noteCases(path: string) {
  const bytes = await Bun.file(path).bytes()
  if (createHash("sha256").update(bytes).digest("hex") !==
      "53ea4521c2ee7f6a19d409e7603b2dca982b6f715597dfed570b2b9c97ee841c") {
    throw Error("Expected the pinned Tallyho notes fixture")
  }
  return scopes(JSON.parse(new TextDecoder().decode(bytes)))
}

if (import.meta.main) {
  const [binary, encoder, path, weights] = Bun.argv.slice(2)
  if (!binary || !encoder || !path || Bun.argv.length > 6) {
    throw Error("Usage: bun bench/notes.ts /path/to/harkback ENCODER notes-blind.json [L:V]")
  }
  const all: Awaited<ReturnType<typeof collect>> = {}
  for (const { texts, probes } of await noteCases(path)) {
    await withIndex(binary, encoder, root => ({ ...notes(root, texts), weights }), async lookup => {
      const results = await collect(lookup, { sessions: [], probes })
      for (const [group, rows] of Object.entries(results)) (all[group] ??= []).push(...rows)
    })
  }
  console.log(JSON.stringify(totals(all), null, 2))
}
