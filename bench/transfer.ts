import { parseArgs } from "node:util"
import { opencode, withIndex, type Lookup } from "./capture"
import { changes, verifyReads } from "./earlier"
import { hasMarker } from "./languages"
import { LookupError } from "../plugin/lookup"
import fixtures from "./transfer.json"

// Each target is a unique substring of one user message. The two
// questions share the same chat, marker, distractors and index.
export function transferCases(set: keyof typeof fixtures) {
  const rows = fixtures[set]
  const sessions = rows.map(({ source: id, messages }) => ({
    id, title: "", messages: messages.map(({ role, text }, i) => ({ id: `${id}-${i}`, user: role === "user", text })),
  }))
  if (new Set(sessions.map(s => s.id)).size !== rows.length) throw Error("Duplicate source")
  const probes = rows.flatMap((row, i) => {
    if ("distractor" in row && row.distractor) return []
    const { source, query, local, answer } = row
    if (!answer || !query?.trim() || !local?.trim()) throw Error("Missing marker or question")
    const matches = sessions.flatMap(s => s.messages.filter(m => m.text.includes(answer)))
    if (matches.length !== 1 || !matches[0].user || !sessions[i].messages.includes(matches[0]) ||
        query === local || query.includes(answer) || local.includes(answer)) {
      throw Error("Ambiguous user marker or question")
    }
    return [{ source, answer, query, group: "translated" }, { source, answer, query: local, group: "local" }]
  })
  return { sessions, probes }
}

type Score = { first: number; top5: number; rejected: number; verifiedCitations: number; shown?: number; any?: number }
type Results = Record<string, Score[]>

export async function collect(lookup: Lookup, { sessions, probes }: ReturnType<typeof transferCases>,
  observe?: (group: string, sources: string[]) => void) {
  const rows: Results = {}
  for (const { source, query, answer, group } of probes) {
    let order: string | undefined
    for (const command of ["find-hybrid", "explore-hybrid"] as const) {
      let hits, rejected = 0
      try {
        hits = (await lookup(command, [query])).hits
      } catch (error) {
        if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
        rejected = 1
        hits = []
      }
      const ids = hits.map((h: { source: string }) => h.source)
      const sources = JSON.stringify(ids)
      if (order !== undefined && order !== sources) throw Error("Expansion changed the source order")
      if (command === "find-hybrid") observe?.(group, ids)
      order = sources
      const position = hits.findIndex((h: { source: string }) => h.source === source)
      const visible = hasMarker(hits[position], source, answer)
      const row = rows[`${group}/${command}`] ??= []
      row.push({
        first: Number(position === 0), top5: Number(position >= 0),
        // A passage judgment alone says nothing about answer visibility.
        ...answer && { shown: Number(position === 0 && visible), any: Number(visible) },
        rejected,
        verifiedCitations: (await verifyReads(lookup, hits, sessions)).verified,
      })
    }
  }
  return rows
}

export function totals(rows: Results) {
  return Object.fromEntries(Object.entries(rows).map(([key, group]) => {
    const sums: Record<string, number> = { n: group.length }
    for (const row of group) {
      for (const [k, n] of Object.entries(row)) sums[k] = (sums[k] ?? 0) + n
    }
    return [key, sums]
  }))
}

export function summarize(current: Results, baseline?: Results) {
  const labeled = current["translated/find-hybrid"][0].any !== undefined
  for (const rows of baseline ? [current, baseline] : [current]) {
    if (Object.values(rows).some(group => group.some(row => (row.any !== undefined) !== labeled))) {
      throw Error("Inconsistent answer markers")
    }
  }
  if (!baseline) return totals(current)
  const measures = labeled ? ["first", "top5", "shown", "any"] as const : ["first", "top5"] as const
  const compare = (before: Score[], group: string) => Object.fromEntries(measures.map(k => [k, changes(
    before.map(r => r[k]!),
    current[`${group}/find-hybrid`].map(r => r[k]!),
    current[`${group}/explore-hybrid`].map(r => r[k]!),
  )]))
  const paired = Object.fromEntries(["translated", "local"].map(group =>
    [group, compare(baseline[`${group}/find-hybrid`], group)]))
  const sourceLanguage = compare(current["translated/find-hybrid"], "local")
  return { baseline: totals(baseline), current: totals(current), paired, sourceLanguage }
}

if (import.meta.main) {
  const { positionals, values: { baseline } } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true, options: { baseline: { type: "string" } },
  })
  const [binary, encoder, set, weights] = positionals
  if (!binary || !encoder || (set !== "holdout" && set !== "long") || positionals.length > 4 || baseline === "") {
    throw Error("Usage: bun bench/transfer.ts /path/to/harkback ENCODER holdout|long [L:V] [--baseline CLI]")
  }
  const cases = transferCases(set)
  const runs: Results[] = []
  let source: ReturnType<typeof opencode> | undefined
  await withIndex(step => step ? baseline! : binary, encoder, root => {
    source ??= opencode(root, cases.sessions)
    return { ...source, weights }
  }, async lookup => {
    runs.push(await collect(lookup, cases))
  }, baseline ? 2 : 1)
  console.log(JSON.stringify(summarize(runs[0], runs[1]), null, 2))
}
