import { createHash } from "node:crypto"
import { rank } from "./rank"
import { published } from "./published"

type Turn = { role: string; content: string; has_answer?: boolean }
type Question = { question_id: string; question_type: string; question: string; haystack_session_ids: string[]; haystack_sessions: Turn[][] }
type Unit = "session" | "turn"

export function examples(row: Question, unit: Unit) {
  const documents: string[] = []
  const labels: number[] = []
  if (row.haystack_session_ids.length !== row.haystack_sessions.length) throw Error("Session ID mismatch")
  for (const [i, session] of row.haystack_sessions.entries()) {
    const turns = session.filter(t => t.role === "user")
    // The pinned evaluator keeps the answer-bearing ID only for a
    // session or turn with a labeled user utterance. Never index the ID.
    const answer = row.haystack_session_ids[i].includes("answer")
    if (turns.some(t => answer ? typeof t.has_answer !== "boolean" : t.has_answer)) {
      throw Error("Inconsistent retrieval labels")
    }
    const groups = unit === "session" ? [turns] : turns.map(t => [t])
    for (const group of groups) {
      if (answer && group.some(t => t.has_answer)) labels.push(documents.length)
      documents.push(group.map(t => t.content).join(" "))
    }
  }
  return { documents, labels }
}

// Each question contributes zero or one, regardless of its evidence count.
export function recalls(result: Record<string, number[]>, labels: number[], k: number) {
  if (!labels.length) throw Error("Missing retrieval labels")
  const counts: Record<string, number> = {}
  for (const method of Object.keys(result)) {
    const retrieved = new Set(result[method].slice(0, k))
    counts[`${method}/any@${k}`] = Number(labels.some(id => retrieved.has(id)))
    counts[`${method}/all@${k}`] = Number(labels.every(id => retrieved.has(id)))
  }
  return counts
}

// Match LongMemEval's eval_utils.dcg: the first two positions both
// receive full credit, then the discount is 1 / log2(one-based rank).
export function ndcg(order: number[], labels: number[], k: number) {
  if (!labels.length || k < 1) throw Error("Missing retrieval labels or cutoff")
  const credit = (i: number) => i === 0 ? 1 : 1 / Math.log2(i + 1)
  const ideal = labels.slice(0, k).reduce((sum, _, i) => sum + credit(i), 0)
  return order.slice(0, k).reduce((sum, id, i) => sum + (labels.includes(id) ? credit(i) : 0), 0) / ideal
}

export async function longMemEval(path: string): Promise<Question[]> {
  const bytes = await Bun.file(path).bytes()
  if (createHash("sha256").update(bytes).digest("hex") !==
      "d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442") throw Error("Expected LongMemEval-S (cleaned)")
  return JSON.parse(new TextDecoder().decode(bytes))
}

if (import.meta.main) {
  const args = Bun.argv.slice(2)
  const external = args[0] === "--published"
  const [binary, encoder, path, unit, ...files] = external
    ? ["", "", args[1], "session", ...args.slice(2)] : args
  if (!path || (unit !== "session" && unit !== "turn") || (external && !files.length) || (unit === "turn" && files.length)) {
    throw Error("Usage: bun bench/longmemeval.ts /path/to/capture ENCODER DATA session [RANKINGS...] | /path/to/capture ENCODER DATA turn | --published DATA RANKINGS...")
  }
  const data = await longMemEval(path)
  const comparisons = await Promise.all(files.map(file => published(data, file)))
  if (new Set(comparisons.map(p => p.name)).size !== comparisons.length) throw Error("Duplicate comparison")
  const totals = {
    unit, scored: 0, abstention: 0, unlabeled: 0, documents: 0, blanks: 0, targets: 0, moreThanFive: 0,
    counts: {} as Record<string, number>, ndcg: {} as Record<string, number>,
    hybridVs: {} as Record<string, { gains: number; losses: number }>,
    byTypeAtFive: {} as Record<string, Record<string, number>>,
  }
  for (const row of data) {
    if (row.question_id.includes("_abs")) { totals.abstention++; continue }
    const { documents, labels } = examples(row, unit)
    if (!labels.length) { totals.unlabeled++; continue }
    if (labels.some(i => !documents[i].trim())) throw Error("Empty target")
    const own = external ? undefined : (await rank(binary, encoder, [{ documents, queries: [row.question] }]))[0]
    const results: Record<string, number[]> = { ...own }
    for (const { name, orders } of comparisons) results[name] = orders.get(row.question_id)!
    totals.scored++
    totals.targets += labels.length
    if (labels.length > 5) totals.moreThanFive++
    totals.documents += documents.length
    totals.blanks += documents.filter(d => !d.trim()).length
    for (const k of [1, 3, 5, 10, 30, 50]) {
      // Only the first ten positions of external rankings were aligned.
      const current = k > 10 ? own : results
      if (!current) continue
      const values = recalls(current, labels, k)
      for (const [key, count] of Object.entries(values)) totals.counts[key] = (totals.counts[key] ?? 0) + count
      if (k === 5) {
        const group = totals.byTypeAtFive[row.question_type] ??= { n: 0 }
        group.n++
        for (const [key, count] of Object.entries(values)) group[key] = (group[key] ?? 0) + count
      }
      for (const [method, order] of Object.entries(current)) {
        const key = `${method}@${k}`
        totals.ndcg[key] = (totals.ndcg[key] ?? 0) + ndcg(order, labels, k)
        if (!own || method === "hybrid") continue
        for (const measure of ["any", "all"]) {
          const label = `${measure}@${k}`
          const delta = values[`hybrid/${label}`] - values[`${method}/${label}`]
          const pair = totals.hybridVs[`${method}/${label}`] ??= { gains: 0, losses: 0 }
          if (delta > 0) pair.gains++
          if (delta < 0) pair.losses++
        }
      }
    }
  }
  for (const key of Object.keys(totals.ndcg)) totals.ndcg[key] /= totals.scored
  console.log(JSON.stringify(totals, null, 2))
}
