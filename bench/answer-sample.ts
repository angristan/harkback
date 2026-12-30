import { createHash } from "node:crypto"
import type { Snapshot, Span } from "./answer-data"
import type { Capture } from "./answers"

type Dataset = "ru" | "en" | "locomo"
type Draw = "natural" | "abstain" | "gap" | "gained" | "complete"
export type Line = {
  id: string; speaker: string; fragments: string[]; cutStart?: true; cutEnd?: true
}
type Candidate = {
  dataset: Dataset; history: number; index: number; question: string; answer: string; category: string
  search: Line[]; expanded: Line[]; before: boolean; after: boolean
}
export type Item = Candidate & { draw: Draw; repeat?: "search" | "expanded" }

// A line is one message. Session and turn positions stay stable across
// pages. Two fragments on a line are separated by an unseen gap.
export function lines(snapshot: Snapshot, order: string[], spans: Span[]) {
  const { sessions, speakers = { user: "user", assistant: "assistant" } } = snapshot
  const byID = Map.groupBy(spans, span => span.id)
  const result: Line[] = []
  if (order.length > 5 || new Set(order).size !== order.length) throw Error("Invalid source order")
  for (const source of order) {
    const s = sessions.findIndex(row => row.id === source)
    if (s < 0) throw Error("Unknown source")
    const count = result.length
    for (const [t, message] of sessions[s].messages.entries()) {
      const parts = byID.get(message.id)
      if (!parts) continue
      byID.delete(message.id)
      const bytes = Buffer.from(message.text)
      const fragments = parts.map(({ start, end }, i) => {
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 ||
            (i && start <= parts[i - 1].end) || start >= end || end > bytes.length ||
            (bytes[start] & 192) === 128 || (bytes[end] & 192) === 128) throw Error("Invalid saved range")
        return bytes.toString("utf8", start, end)
      })
      result.push({ id: `${s + 1}:${t + 1}`, speaker: message.user ? speakers.user : speakers.assistant, fragments,
        ...parts[0].start > 0 && { cutStart: true }, ...parts.at(-1)!.end < bytes.length && { cutEnd: true } })
    }
    if (count === result.length) throw Error("Empty ranked source")
  }
  if (byID.size) throw Error("Unknown or unranked message")
  return result
}

const contains = (parts: Span[], target: Span) => parts.some(part =>
  part.id === target.id && part.start <= target.start && part.end >= target.end)

type File = { dataset: string; weights: string; rows: Capture[] }
export function candidates(dataset: Dataset, data: Snapshot[], file: File) {
  if (file.dataset !== dataset || file.weights !== "1:1") throw Error("Wrong capture")
  const rows: Candidate[] = []
  for (const snapshot of data) {
    for (const p of snapshot.probes) {
      const capture = file.rows[rows.length]
      if (!capture || capture.history !== snapshot.history || capture.index !== p.index ||
          !capture.search.every(part => contains(capture.expanded, part))) throw Error("Unpaired capture")
      const { history, index, search, expanded, order } = capture
      const { question, answer, category } = p
      const visible = (page: Span[]) => dataset === "locomo"
        ? p.spans.every(span => contains(page, span)) : p.spans.some(span => contains(page, span))
      rows.push({ dataset, history, index, question, answer, category,
        search: lines(snapshot, order, search), expanded: lines(snapshot, order, expanded),
        before: visible(search), after: visible(expanded) })
    }
  }
  if (rows.length !== file.rows.length) throw Error("Unexpected extra questions")
  return rows
}

export const digest = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(["reader-v1", ...parts])).digest("hex")

function choose(draw: Draw, history: number, rows: Candidate[]) {
  const seen = new Set<string>()
  const distinct = rows.toSorted((a, b) => a.index - b.index).filter(({ question }) => {
    if (seen.has(question)) return false
    seen.add(question)
    return true
  })
  const hash = (q: Candidate) => digest(draw, history, q.index)
  return distinct.sort((a, b) => hash(a).localeCompare(hash(b)))[0]
}

function eligible(r: Candidate, draw: "natural" | "abstain" | "gap") {
  const abstain = r.category.startsWith("Abstention,")
  if (draw === "abstain") return abstain
  if (abstain || !r.category.endsWith(", atemporal")) return false
  if (draw === "natural") return true
  return r.after && !r.before && !r.question.includes(r.answer) &&
    !r.search.some(line => line.fragments.some(text => text.includes(r.answer)))
}

export function drawRumba(rows: Candidate[]) {
  const histories = Map.groupBy(rows, r => r.history)
  const used = new Set<number>()
  const items: Item[] = []
  for (const [draw, n] of [["natural", 32], ["abstain", 8], ["gap", 12]] as const) {
    const order = [...histories.keys()].sort((a, b) => digest(draw, a).localeCompare(digest(draw, b)))
    for (let i = 0; i < n; i++) {
      const dataset = i % 2 ? "en" : "ru"
      for (const history of order) {
        if (used.has(history)) continue
        const options = histories.get(history)!.filter(r => r.dataset === dataset && eligible(r, draw))
        const row = choose(draw, history, options)
        if (!row) continue
        const repeat = draw === "natural" && i < 8 ? (i % 4 === 0 || i % 4 === 3 ? "search" : "expanded") : undefined
        items.push({ ...row, draw, repeat })
        used.add(history)
        break
      }
    }
  }
  return items
}

export function drawDialogs(rows: Candidate[]) {
  const items: Item[] = []
  for (const [history, group] of Map.groupBy(rows, r => r.history)) {
    const candidates = group.filter(r => r.category === "4")
    const gained = choose("gained", history, candidates.filter(r => r.after && !r.before))
    if (gained) items.push({ ...gained, draw: "gained" })
    const complete = choose("complete", history, candidates.filter(r => r.before && r.question !== gained?.question))
    if (complete) items.push({ ...complete, draw: "complete" })
  }
  return items
}
