import { candidates, notes, withIndex } from "./capture"
import { evidence, suggest } from "./compare"
import { firstQuestion, locomo, utterances } from "./locomo-data"
import { calibrate, maxCosine, type Calibration } from "../plugin/calibration"
import type { RecallPolicy } from "../plugin/policy"

// Grow backward around the ring. The next conversation is always the
// negative control, never a distractor. Reserve the first two for calibration.
export function growthOrder(group: number, groups: number[]) {
  const i = groups.indexOf(group)
  if (i < 0 || groups.length < 2 || new Set(groups).size !== groups.length) throw Error("Invalid groups")
  const at = (offset: number) => groups[(i + offset + groups.length) % groups.length]
  return { order: groups.slice(1).map((_, j) => at(-j)), negative: at(1) }
}

export function gates(base: Calibration, current: Calibration) {
  const adjusted = calibrate(base)
  return {
    fixed: (score: number) => adjusted(score, base.documents),
    adjusted,
    fresh: calibrate(current),
  }
}

if (import.meta.main) {
  const [binary, encoder, path] = Bun.argv.slice(2)
  if (Bun.argv.length !== 5) throw Error("Usage: bun bench/growth.ts /path/to/harkback ENCODER locomo10.json")
  const data = await locomo(path)
  const messages = data.map(utterances)
  const questions = data.map(({ qa }) => qa.filter(q => q.category !== 5))
  const unique = (rows: typeof questions[number]) => {
    const seen = new Set<string>()
    return rows.filter(q => firstQuestion(seen, q.question))
  }
  const controls = unique([...questions[0], ...questions[1]])
  const groups = data.map((_, i) => i).slice(2)
  const sizes = [1, 2, 4, groups.length - 1]
  const totals = sizes.map(conversations => ({
    conversations, documents: [] as number[], positive: 0, negative: 0, rawHits: 0,
    methods: {} as Record<string, { hit: number; all: number; unlabeled: number; triggered: number }>,
    passed: {} as Record<string, number>,
  }))
  for (const group of groups) {
    const { order, negative } = growthOrder(group, groups)
    const cases = [
      ...unique(questions[group].filter(q => q.evidence.length && q.evidence.every(id => messages[group].has(id))))
        .map(q => ({ query: q.question, gold: q.evidence.map(id => `${group}-${id}`) })),
      ...unique(questions[negative]).map(q => ({ query: q.question, gold: [] })),
    ]
    let documents = 0
    let base: Calibration | undefined
    await withIndex(binary, encoder, (dir, i) => {
      const added = order.slice(sizes[i - 1] ?? 0, sizes[i])
      const batch = added.flatMap(g => Array.from(messages[g], ([id, text]): [string, string] => [`${g}-${id}`, text]))
      const source = notes(dir, batch, documents)
      documents = source.count
      return source
    }, async (lookup, i) => {
      const total = totals[i]
      total.documents.push(documents)
      async function search(query: string) {
        const result = await candidates(lookup, query)
        if (result.corpus?.documents !== documents || maxCosine(result.hits) === -1) throw Error("Incomplete index")
        return result
      }
      const scores: number[] = []
      for (const q of controls) scores.push(maxCosine((await search(q.question)).hits))
      const current = { documents, scores }
      base ??= current
      const { fixed, adjusted, fresh } = gates(base, current)
      const policies: Record<string, RecallPolicy> = {
        baseline: {}, fixed: { gate: fixed }, adjusted: { gate: adjusted }, fresh: { gate: fresh },
        continuous: { continuous: true }, combined: { continuous: true, gate: fresh },
      }
      for (const { query, gold } of cases) {
        const result = await search(query)
        if (gold.length) {
          total.positive++
          total.rawHits += Number(result.hits.slice(0, 2).some((h: { source: string }) => gold.includes(h.source)))
        } else {
          total.negative++
          const best = maxCosine(result.hits)
          for (const [name, gate] of Object.entries({ fixed, adjusted, fresh })) {
            total.passed[name] = (total.passed[name] ?? 0) + Number(gate(best, documents))
          }
        }
        for (const [name, policy] of Object.entries(policies)) {
          const counts = total.methods[name] ??= { hit: 0, all: 0, unlabeled: 0, triggered: 0 }
          const docs = await suggest({ query, result, kind: "growth", answer: "" }, policy)
          const score = evidence(docs, gold, "")
          if (gold.length) {
            counts.hit += score.hit
            counts.all += score.all
            counts.unlabeled += score.unrelated
          } else counts.triggered += score.any
        }
      }
    }, sizes.length)
  }
  console.log(JSON.stringify(totals, null, 2))
}
