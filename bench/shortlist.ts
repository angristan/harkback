import { isDeepStrictEqual } from "node:util"
import { evidence, selectionCapture, selectionChange, suggest } from "./compare"
import type { Hit } from "../plugin/recall"

// Single-collection controls only. Use the second capture to recover the
// two cosine leaders, never to change how the plugin scores a shared hit.
export function shortlists(fused: Hit[], cosine: Hit[]) {
  const library = fused[0]?.library
  for (const hits of [fused, cosine]) {
    if (hits.length !== 5 || new Set(hits.map(h => h.source)).size !== 5 || hits.some(h => h.library !== library)) {
      throw Error("Expected five distinct sources from one collection")
    }
  }
  // Fusion scores and contributions depend on the weights. The selector
  // uses raw ranks and cosine scores, plus the passages at those ranks.
  const input = (h: Hit) => [h.title, h.passage, h.other_passage, h.second_match, h.lexical,
    h.profileVector, h.vector?.rank, h.vector?.score, h.vector?.ordinal]
  for (const [i, hit] of cosine.entries()) {
    if ((hit.profileVector ?? hit.vector)?.rank !== i + 1) throw Error("Expected cosine order in the second capture")
    const shared = fused.find(h => h.source === hit.source)
    if (shared && !isDeepStrictEqual(input(hit), input(shared))) throw Error("Inconsistent shared passage or score")
  }
  const leaders = cosine.slice(0, 2)
  const union = fused.concat(leaders.filter(h => !fused.some(f => f.source === h.source)))
  const keep = new Set(leaders.map(h => h.source))
  for (const hit of fused) if (keep.size < fused.length) keep.add(hit.source)
  return { fused, bounded: union.filter(h => keep.has(h.source)), union }
}

if (import.meta.main) {
  const [first, second] = Bun.argv.slice(2)
  if (Bun.argv.length !== 4) throw Error("Usage: bun bench/shortlist.ts fused.jsonl cosine.jsonl")
  const [a, b] = await Promise.all([selectionCapture(first), selectionCapture(second)])
  if (a.length !== b.length) throw Error("Expected captures of the same benchmark")
  const totals: Record<string, Record<string, number>> = {}
  for (const [i, row] of a.entries()) {
    const other = b[i]
    if ("calibration" in row) continue
    if ("calibration" in other || row.query !== other.query || !isDeepStrictEqual(row.result.corpus, other.result.corpus)) {
      throw Error("Mismatched query or corpus")
    }
    const gold = row.gold ?? (row.source ? [row.source] : [])
    const lists = shortlists(row.result.hits, other.result.hits)
    const baseline = await suggest(row, {})
    for (const [name, hits] of Object.entries(lists)) {
      const selected = hits === row.result.hits ? baseline : await suggest({ ...row, result: { ...row.result, hits } }, {})
      const key = `${name}/${gold.length ? "positive" : "negative"}`
      const counts = totals[key] ??= { n: 0 }
      counts.n++
      const scores = { ...evidence(selected, gold, row.answer), ...selectionChange(baseline, selected, gold) }
      for (const [k, v] of Object.entries(scores)) counts[k] = (counts[k] ?? 0) + v
    }
  }
  console.log(JSON.stringify(totals, null, 2))
}
