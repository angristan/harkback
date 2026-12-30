import { createHash } from "node:crypto"
import { parseArgs } from "node:util"
import { controlled, manualSearch } from "./controlled"
import { translatedQuestions } from "./translations"
import { feedbackMethods, rank, turnMethods, type Ranking } from "./rank"
import { published } from "./published"

type Turn = { role: string; content: string; has_answer?: boolean }
export type Question = {
  question_id: string; question_type: string; question: string; answer_session_ids?: string[]
  haystack_session_ids: string[]; haystack_sessions: Turn[][]
}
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
export function ndcg<T extends number | string>(order: T[], labels: T[], k: number) {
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

// Keep questions sharing any labeled user turn together, even transitively.
// Build components on the full original file before selecting translations.
// The rankers receive neither group assignments nor labels.
export function retrievalGroups(original: Question[]) {
  const parent = new Map<string, string>()
  const owner = new Map<string, string>()
  function root(id: string) {
    while (parent.get(id) !== id) id = parent.get(id)!
    return id
  }
  for (const row of original) {
    const id = row.question_id
    if (id.includes("_abs") || !examples(row, "session").labels.length) continue
    if (parent.has(id)) throw Error("Duplicate question ID")
    parent.set(id, id)
    for (const session of row.haystack_sessions) {
      for (const turn of session) {
        if (turn.role !== "user" || !turn.has_answer) continue
        const other = owner.get(turn.content)
        if (other === undefined) owner.set(turn.content, id)
        else {
          const a = root(id), b = root(other)
          parent.set(a < b ? b : a, a < b ? a : b)
        }
      }
    }
  }
  for (const id of parent.keys()) parent.set(id, root(id))
  for (const [text, id] of owner) owner.set(text, root(id))
  return { questions: parent, labels: owner }
}

export function retrievalFold(original: Question[], rows: Question[], fold?: string) {
  if (fold === undefined) return rows
  if (fold !== "dev" && fold !== "test" && fold !== "test-unseen") throw Error("Expected --fold dev, test or test-unseen")
  const { questions, labels } = retrievalGroups(original)
  const development = (group: string) => createHash("sha256").update(group).digest().readUInt32BE() % 2 === 0
  // A test label can also occur as an unlabeled distractor in development.
  // For this sensitivity check, exclude its entire group without moving it
  // to development. Look up only exact user messages in the original file.
  const reused = new Set<string>()
  if (fold === "test-unseen") {
    for (const row of original) {
      const group = questions.get(row.question_id)
      if (group === undefined || !development(group)) continue
      for (const session of row.haystack_sessions) {
        for (const turn of session) {
          if (turn.role !== "user" || turn.has_answer) continue
          const labeled = labels.get(turn.content)
          if (labeled !== undefined) reused.add(labeled)
        }
      }
    }
  }
  const selected = rows.filter(({ question_id: id }) => {
    const group = questions.get(id)
    return group !== undefined && development(group) === (fold === "dev") && !reused.has(group)
  })
  if (!selected.length) throw Error("No eligible questions in the selected fold")
  return selected
}

// Apply an encoder input limit to every method in the paired comparison.
// Never split a UTF-8 character or send a label to the ranker.
export function clipSession(text: string, limit: number) {
  const bytes = Buffer.from(text)
  let end = Math.min(bytes.length, limit)
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--
  return bytes.toString("utf8", 0, end)
}

// The cap applies to the joined text, including the space between user
// turns. A prefix can end on that space or inside a later turn.
export function clippedTurns(row: Question, documents: string[]) {
  return row.haystack_sessions.map((session, i) => {
    const turns: string[] = []
    let start = 0
    for (const { role, content } of session) {
      if (role !== "user") continue
      if (start > documents[i].length) break
      turns.push(content.slice(0, documents[i].length - start))
      start += content.length + 1
    }
    return turns
  })
}

type Evaluation = {
  compare?: boolean
  feedback?: boolean
  turns?: boolean
  limit?: number
  capture?: (documents: string[], question: string, turns?: string[][]) => Promise<Ranking>
  manual?: (documents: string[], question: string) => ReturnType<typeof manualSearch>
  comparisons?: Awaited<ReturnType<typeof published>>[]
}

// Keep labels here. Both rankers receive only the same documents and
// question, after any clipping and before published rankings are joined.
export async function evaluate(data: Question[], unit: Unit, options: Evaluation) {
  const { compare, limit, capture, manual, feedback, turns, comparisons = [] } = options
  if (turns && (!feedback || !compare || unit !== "session" || limit === undefined)) {
    throw Error("Expected controlled session feedback for the turn comparison")
  }
  if (new Set(comparisons.map(p => p.name)).size !== comparisons.length) throw Error("Duplicate comparison")
  const pairs = () => ({} as Record<string, { gains: number; losses: number }>)
  const totals = {
    unit, scored: 0, abstention: 0, unlabeled: 0, documents: 0, blanks: 0, targets: 0, moreThanFive: 0,
    counts: {} as Record<string, number>, ndcg: {} as Record<string, number>,
    hybridVs: pairs(), balancedVs: compare ? pairs() : undefined,
    manualVs: manual ? pairs() : undefined, manualBalancedVs: manual ? pairs() : undefined,
    relatedVs: feedback ? pairs() : undefined, expandedVs: feedback ? pairs() : undefined,
    supportedVs: feedback ? pairs() : undefined,
    jointVs: turns ? pairs() : undefined,
    rejected: manual ? 0 : undefined,
    byTypeAtFive: {} as Record<string, Record<string, number>>,
    cap: limit === undefined ? undefined : { bytes: limit, clipped: 0, targets: 0, questions: 0 },
  }
  for (const row of data) {
    if (row.question_id.includes("_abs")) { totals.abstention++; continue }
    const { documents, labels } = examples(row, unit)
    if (!labels.length) { totals.unlabeled++; continue }
    if (totals.cap) {
      const before = totals.cap.clipped
      for (const [i, doc] of documents.entries()) {
        if (Buffer.byteLength(doc) <= totals.cap.bytes) continue
        documents[i] = clipSession(doc, totals.cap.bytes)
        if (doc.trim() && !documents[i].trim()) throw Error("Clipping erased a document")
        totals.cap.clipped++
        if (labels.includes(i)) totals.cap.targets++
      }
      if (before !== totals.cap.clipped) totals.cap.questions++
    }
    if (labels.some(i => !documents[i].trim())) throw Error("Empty target")
    const own = await capture?.(documents, row.question, turns ? clippedTurns(row, documents) : undefined)
    if (feedback && feedbackMethods.some(method => !own?.[method])) {
      throw Error("Missing session feedback rankings")
    }
    if (turns && turnMethods.some(method => !own?.[method])) throw Error("Missing turn rankings")
    const results: Record<string, number[]> = { ...own }
    if (compare && own) Object.assign(results, controlled(documents, row.question, own.vector, own.whole))
    const page = await manual?.(documents, row.question)
    if (page && !page.manual.length && totals.rejected !== undefined) totals.rejected++
    for (const { name, orders } of comparisons) results[name] = orders.get(row.question_id)!
    totals.scored++
    totals.targets += labels.length
    if (labels.length > 5) totals.moreThanFive++
    totals.documents += documents.length
    totals.blanks += documents.filter(d => !d.trim()).length
    for (const k of [1, 3, 5, 10, 30, 50]) {
      // Only the first ten positions of external rankings were aligned.
      // A manual page cannot supply a valid score beyond five.
      const current = k > 10 ? own : k <= 5 && page ? { ...results, ...page } : results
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
        if (!own) continue
        for (const target of ["hybrid", "balanced", "manual", "manualBalanced", "related", "expanded", "supported", "joint_supported"] as const) {
          const paired = target === "joint_supported" ? totals.jointVs : totals[`${target}Vs`]
          if (!paired || method === target || !(target in current)) continue
          for (const measure of ["any", "all"]) {
            const label = `${measure}@${k}`
            const delta = values[`${target}/${label}`] - values[`${method}/${label}`]
            const pair = paired[`${method}/${label}`] ??= { gains: 0, losses: 0 }
            if (delta > 0) pair.gains++
            if (delta < 0) pair.losses++
          }
        }
      }
    }
  }
  for (const key of Object.keys(totals.ndcg)) totals.ndcg[key] /= totals.scored
  return totals
}

if (import.meta.main) {
  const { positionals: args, values } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true,
    options: { controlled: { type: "boolean" }, feedback: { type: "boolean" }, turns: { type: "boolean" },
      published: { type: "boolean" }, fold: { type: "string" },
      questions: { type: "string" }, original: { type: "boolean" }, "whole-bytes": { type: "string" }, manual: { type: "string" } },
  })
  const { controlled: compare, published: external, questions, manual, feedback, turns } = values
  const limit = values["whole-bytes"] === undefined ? undefined : Number(values["whole-bytes"])
  const [binary, encoder, path, unit, ...files] = external
    ? ["", "", args[0], "session", ...args.slice(1)] : args
  if (!path || (unit !== "session" && unit !== "turn") || (external && !files.length) || questions === "" ||
      (values.original && !questions) || ((unit === "turn" || questions) && files.length) ||
      (limit !== undefined && (!compare || !Number.isSafeInteger(limit) || limit < 1 || files.length)) ||
      (feedback && limit === undefined) || (turns && !feedback) ||
      manual === "" || (manual && !compare) || (compare && (external || unit !== "session"))) {
    throw Error("Usage: bun bench/longmemeval.ts [--fold dev|test|test-unseen] [--controlled [--whole-bytes N [--feedback [--turns]]] [--manual CLI]] [--questions TRANSLATION [--original]] /path/to/capture ENCODER DATA session|turn [RANKINGS...] | --published DATA RANKINGS...")
  }
  const original = await longMemEval(path)
  const data = questions ? await translatedQuestions(original, questions, values.original) : original
  const totals = await evaluate(retrievalFold(original, data, values.fold), unit, {
    compare, limit, feedback, turns, comparisons: await Promise.all(files.map(file => published(data, file))),
    capture: external ? undefined : async (documents, query, parts) => {
      const step = { documents, queries: [query], whole: limit === undefined ? undefined : true, feedback, turns: parts }
      return (await rank(binary, encoder, [step], compare ? 100 : 50))[0]
    },
    manual: manual ? (documents, query) => manualSearch(manual, encoder, documents, query) : undefined,
  })
  console.log(JSON.stringify({ fold: values.fold, ...totals }, null, 2))
}
