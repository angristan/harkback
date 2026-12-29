import { createHash } from "node:crypto"

type Question = { question_id: string; question: string; haystack_session_ids: string[] }
type Published = { id: string; query: string; ranking: string[] }

// Map repeated non-target IDs to separate positions. Keep the published
// order, including any repeated ID that used up a position in the top ten.
export function align(questions: Question[], rows: Published[]) {
  const index = new Map(questions.map(q => [q.question_id, q]))
  const orders = new Map<string, number[]>()
  for (const { id, query, ranking } of rows) {
    const row = index.get(id)
    if (!row || orders.has(id) || row.question !== query || ranking.length < 10) throw Error("Mismatched question")
    // Occurrence order is immaterial only for distractors. A repeated
    // answer ID could refer to a different labeled session.
    const ids = row.haystack_session_ids
    if (ids.some((key, i) => key.includes("answer") && ids.indexOf(key) !== i)) throw Error("Ambiguous answer ID")
    const last = new Map<string, number>()
    orders.set(id, ranking.slice(0, 10).map(source => {
      const i = ids.indexOf(source, (last.get(source) ?? -1) + 1)
      if (i < 0) throw Error("Unknown or repeated session")
      last.set(source, i)
      return i
    }))
  }
  if (orders.size !== questions.length) throw Error("Incomplete comparison")
  return orders
}

// Only the scorer reads these artifacts. Don't use their gold IDs, snippets,
// scores or precomputed metrics. Both releases use the same 500 questions.
export async function published(questions: Question[], path: string) {
  const bytes = await Bun.file(path).bytes()
  const sha = createHash("sha256").update(bytes).digest("hex")
  if (sha === "eccd6f5a22a97f3e7ddb9f45e349d0a723b0b6bf90916ce978c4f6e786208f5c") {
    type Row = { query_id: string; query: string; ranked_ids: string[] }
    const rows: Row[] = JSON.parse(new TextDecoder().decode(bytes)).results
    const orders = align(questions, rows.map(({ query_id: id, query, ranked_ids }) => ({
      id, query, ranking: ranked_ids.map(key => {
        if (!key.startsWith(id + "_")) throw Error("Unexpected session prefix")
        return key.slice(id.length + 1)
      }),
    })))
    return { name: "icm", orders }
  }
  if (sha === "2b71b5e514279c28443736561e2ac453045520b0f8832ff092e8a6143965e5d1") {
    const rows = new TextDecoder().decode(bytes).trim().split("\n").map(line => {
      const { question_id: id, question: query, retrieval_results } = JSON.parse(line)
      const ranking = retrieval_results.ranked_items.map((item: { corpus_id: string }) => item.corpus_id)
      return { id, query, ranking }
    })
    return { name: "mempalace", orders: align(questions, rows) }
  }
  throw Error("Expected a pinned session ranking file")
}
