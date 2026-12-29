import { parseArgs } from "node:util"
import { createLookup, LookupError } from "../plugin/lookup"
import { notes, opencode, replayEncoder, withIndex } from "./capture"
import { conversation, dialogs } from "./earlier"
import { languageCases } from "./languages"
import { longMemEval } from "./longmemeval"
import { noteCases } from "./notes"
import { corpus, mixed } from "./respubliqa"
import { cases, fictionalSessions } from "./selector"
import { translatedQuestions } from "./translations"

type Probe = { query: string; group: string; targets: string[] }
type Scores = ReturnType<typeof page>
type Totals = Record<string, Record<string, number>>

// A rejected hybrid query has no page. An incomplete result could inflate
// the measured benefit of a second search, so reject it in either method.
export function page(ids: Set<string>, targets: string[], hits?: { source: string }[]) {
  if (!targets.length || targets.some(id => !ids.has(id))) throw Error("Invalid target")
  const order = hits?.map(h => h.source) ?? []
  if (hits && (order.length !== Math.min(ids.size, 5) || new Set(order).size !== order.length ||
      order.some(id => !ids.has(id)))) throw Error("Incomplete source page")
  return {
    first: Number(targets.includes(order[0])), any: Number(targets.some(id => order.includes(id))),
    all: Number(targets.every(id => order.includes(id))), rejected: Number(!hits),
  }
}

export function compare(totals: Totals, group: string, hybrid: Scores, cosine: Scores) {
  if (cosine.rejected) throw Error("Missing semantic comparison")
  const row = totals[group] ??= {}
  const add = (name: string, n: number) => { row[name] = (row[name] ?? 0) + n }
  add("n", 1)
  add("rejected", hybrid.rejected)
  for (const k of ["first", "any", "all"] as const) {
    add(`hybrid/${k}`, hybrid[k])
    add(`cosine/${k}`, cosine[k])
    add(`cosineOnly/${k}`, Number(cosine[k] > hybrid[k]))
    add(`hybridOnly/${k}`, Number(hybrid[k] > cosine[k]))
    add(`afterRejection/${k}`, hybrid.rejected * cosine[k])
  }
}

if (import.meta.main) {
  const { positionals, values: { questions, histories } } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true, options: { questions: { type: "string" }, histories: { type: "string" } },
  })
  const [binary, encoder, set, path, newer] = positionals
  if (!binary || !encoder || !["development", "notes", "clef", "mixed", "locomo", "longmemeval"].includes(set) ||
      positionals.length !== (set === "development" ? 3 : set === "clef" ? 5 : 4) ||
      (questions !== undefined && (!questions || (set !== "locomo" && set !== "longmemeval"))) ||
      (histories !== undefined && (!histories || set !== "locomo"))) {
    throw Error("Usage: bun bench/semantic.ts /path/to/harkback ENCODER (development | notes JSON | clef XML2009 XML2010 | mixed XML2009 | locomo JSON [--histories FILE] | longmemeval JSON) [--questions FILE]")
  }
  const totals: Totals = {}
  const measure = async (ids: Set<string>, probes: Probe[], prepare: (root: string) => ReturnType<typeof notes>) => {
    let source: ReturnType<typeof notes> | undefined
    const semantic: Scores[] = []
    const profile = replayEncoder(encoder)
    // Only the pinned public questions and fictional controls go in CLI
    // arguments. Keep all method labels and expected sources in this process.
    await withIndex(binary, encoder, (root, i) => {
      source ??= prepare(root)
      return { ...source, weights: i ? "1:8" : "1:1" }
    }, async (lookup, step, _, library) => {
      const cli = createLookup({ binary, library })
      for (const [j, { group, query, targets }] of probes.entries()) {
        if (!step) semantic.push(page(ids, targets, (await cli("find", [query, "--semantic", profile])).hits))
        let hits
        try {
          hits = (await lookup("find-hybrid", [query])).hits
        } catch (error) {
          if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
        }
        compare(totals, `${group}/${step ? "1:8" : "1:1"}`, page(ids, targets, hits), semantic[j])
      }
    }, 2)
  }
  const single = ({ source, query, group }: { source: string; query: string; group: string }) =>
    ({ query, group, targets: [source] })
  if (set === "development") {
    const sessions = fictionalSessions()
    const probes = [
      ...languageCases().filter(p => p.source).map(p => single({ ...p, group: p.language === "sourceLanguage" ? "local" : "translated" })),
      ...cases().filter(p => p.source && p.kind !== "translated").map(p => single({ ...p, group: p.kind })),
    ]
    await measure(new Set(sessions.map(s => s.id)), probes, dir => opencode(dir, sessions))
  } else if (set === "notes") {
    for (const { texts, probes } of await noteCases(path)) {
      await measure(new Set(texts.map(([id]) => id)), probes.map(single), dir => notes(dir, texts))
    }
  } else if (set === "clef" || set === "mixed") {
    const data = set === "clef" ? await corpus(path, newer) : await mixed(path)
    const probes = data.sets.flatMap(s => s.probes.map(p => {
      if (!("languages" in data)) return single(p)
      const local = p.group === data.languages[Number(p.source)]
      return single({ ...p, group: local ? "local" : "translated" })
    }))
    await measure(new Set(data.documents.map(([id]) => id)), probes, dir => notes(dir, data.documents))
  } else {
    const load = async () => {
      if (set === "locomo") return dialogs(path, questions, histories)
      const rows = await longMemEval(path)
      return (questions ? await translatedQuestions(rows, questions) : rows).flatMap(r => conversation(r))
    }
    for (const { sessions, questions } of await load()) {
      const sources = new Map(sessions.flatMap(s => s.messages.map(m => [m.id, s.id] as const)))
      const probes = questions.map(q => ({
        query: q.question, group: set, targets: [...new Set(q.evidence.map(id => sources.get(id)!))],
      }))
      await measure(new Set(sessions.map(s => s.id)), probes, dir => opencode(dir, sessions))
    }
  }
  console.log(JSON.stringify(totals, null, 2))
}
