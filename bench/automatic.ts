import { createHash } from "node:crypto"
import { parseArgs } from "node:util"
import { candidates, withIndex } from "./capture"
import { suggest } from "./compare"
import { indexes } from "./earlier"
import { developmentCases } from "./languages"
import { fictionalSessions } from "./selector"

// Keep only fingerprints between runs. A change to a candidate need
// not affect the references selected by the same plugin.
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")

export function compareSuggestions() {
  const before = new Map<string, { candidates: string; selected: string }>()
  const changes = { paired: 0, changedCandidates: 0, changedSelections: 0 }
  return {
    record(step: number, query: string, result: unknown, selected: unknown) {
      const key = digest(query)
      const first = before.get(key)
      if (step === 0) {
        if (first) throw Error("Duplicate question")
        before.set(key, { candidates: digest(result), selected: digest(selected) })
        return
      }
      if (!first) throw Error("Unpaired question")
      before.delete(key)
      changes.paired++
      if (first.candidates !== digest(result)) changes.changedCandidates++
      if (first.selected !== digest(selected)) changes.changedSelections++
    },
    totals() {
      if (before.size || !changes.paired) throw Error("Incomplete comparison")
      return { ...changes }
    },
  }
}

if (import.meta.main) {
  const { positionals, values: { baseline, weights, collections } } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true, options: {
      baseline: { type: "string" }, weights: { type: "string", default: "1:8" },
      collections: { type: "string", default: "1" },
    },
  })
  const [binary, encoder] = positionals
  if (positionals.length !== 2 || !binary || !encoder || !baseline || !weights) {
    throw Error("Usage: bun bench/automatic.ts /path/to/harkback ENCODER --baseline CLI [--weights L:V] [--collections N]")
  }
  const sessions = fictionalSessions()
  const labels = developmentCases()
  const check = compareSuggestions()
  const runs = [baseline, binary].map(() => ({ triggered: 0, sourceHit: 0, negativeTrigger: 0 }))
  let sources: ReturnType<typeof indexes> | undefined
  await withIndex(i => i ? binary : baseline, encoder, root => {
    sources ??= indexes(root, sessions, Number(collections))
    return { collections: sources, weights }
  }, async (lookup, step) => {
    const counts = runs[step]
    for (const label of labels) {
      const result = await candidates(lookup, label.query)
      if (result.corpus?.documents !== 68) throw Error("Incomplete index")
      const selected = await suggest({ ...label, result }, {})
      check.record(step, label.query, result, selected)
      if (!selected.length) continue
      counts.triggered++
      if (!label.source) counts.negativeTrigger++
      else if (selected.some(d => d.source === label.source)) counts.sourceHit++
    }
  }, 2)
  console.log(JSON.stringify({
    weights, collections: sources?.length, negative: labels.filter(p => !p.source).length,
    ...check.totals(), baseline: runs[0], current: runs[1],
  }, null, 2))
}
