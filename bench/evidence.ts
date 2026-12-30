import type { Session } from "./capture"
import type { Hit } from "../plugin/recall"

type Passage = Hit["passage"]
export type EvidenceHit = Hit & {
  before?: Passage[]
  after?: Passage[]
  earlier_user?: Passage
}

type Original = { source: string; user: boolean; bytes: Buffer }
type Range = { start: number; end: number }
export type ReadPage = {
  library: string
  source: string
  messages: (Range & { id: string; role: string; text: string })[]
  followup?: string
  next?: string
}

export function originals(sessions: Session[]) {
  const messages = new Map<string, Original>()
  for (const { id: source, messages: turns } of sessions) {
    for (const { id, user, text } of turns) {
      if (messages.has(id)) throw Error("Duplicate message ID")
      messages.set(id, { source, user, bytes: Buffer.from(text) })
    }
  }
  return messages
}

export function shown(hit: EvidenceHit) {
  return [hit.passage, hit.other_passage, hit.second_match?.passage,
    ...(hit.before ?? []), ...(hit.after ?? []), hit.earlier_user].filter((p): p is Passage => !!p)
}

// Validate each citation against the fixture, including passages without
// a label. A newline between parts belongs to the passage, not to a turn.
export function visibleRanges(messages: Map<string, Original>, hits: EvidenceHit[], reads: ReadPage[] = []) {
  const ranges = new Map<string, Range[]>()
  let bytes = 0
  function cite(source: string, id: string, role: string, part: Range, continues?: boolean) {
    const original = messages.get(id)
    if (!original || original.source !== source || role !== (original.user ? "user" : "assistant")) {
      throw Error("Mismatched citation")
    }
    const text = original.bytes
    const { start, end } = part
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
        (continues !== undefined && continues !== (end < text.length)) ||
        end > text.length || (text[start] & 192) === 128 || (text[end] & 192) === 128) {
      throw Error("Invalid citation range")
    }
    const list = ranges.get(id) ?? []
    list.push({ start, end })
    bytes += end - start
    ranges.set(id, list)
    return text.toString("utf8", start, end)
  }
  for (const hit of hits) {
    for (const { ordinal, text, parts } of shown(hit)) {
      if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !parts.length) throw Error("Invalid passage")
      const fragments = parts.map(p => cite(hit.source, p.message_id, p.role, p, p.continues ?? false))
      if (text !== fragments.join("\n")) throw Error("Mismatched passage text")
    }
  }
  for (const page of reads) {
    if (!hits.some(h => h.source === page.source && h.library === page.library)) throw Error("Unranked read")
    for (const p of page.messages) {
      if (p.text !== cite(page.source, p.id, p.role, p)) throw Error("Mismatched read text")
    }
  }
  // Merge overlapping and touching half-open ranges. Keep disjoint
  // fragments separate even when they cite the same message.
  let unique = 0
  for (const [id, parts] of ranges) {
    const merged: Range[] = []
    for (const part of parts.sort((a, b) => a.start - b.start)) {
      const last = merged.at(-1)
      if (last && last.end >= part.start) last.end = Math.max(last.end, part.end)
      else merged.push(part)
    }
    for (const { start, end } of merged) unique += end - start
    ranges.set(id, merged)
  }
  return { ranges, unique, repeated: bytes - unique }
}

export function coverage(messages: Map<string, Original>, hits: EvidenceHit[], evidence: string[], reads: ReadPage[] = []) {
  const labels = new Set(evidence)
  if (!labels.size) throw Error("Missing evidence")
  const { ranges } = visibleRanges(messages, hits, reads)
  const sources = new Set<string>()
  let visible = 0, whole = 0, targetBytes = 0, coveredBytes = 0, presentTargets = 0
  const returned = new Set(hits.map(hit => hit.source))
  for (const id of labels) {
    const message = messages.get(id)
    if (!message?.bytes.length) throw Error("Missing target message")
    sources.add(message.source)
    presentTargets += Number(returned.has(message.source))
    const bytes = (ranges.get(id) ?? []).reduce((n, r) => n + r.end - r.start, 0)
    visible += Number(bytes > 0)
    whole += Number(bytes === message.bytes.length)
    targetBytes += message.bytes.length
    coveredBytes += bytes
  }
  return {
    targets: labels.size, visible, whole, wholeAll: Number(whole === labels.size), targetBytes, coveredBytes,
    sources: sources.size, moreThanFive: Number(sources.size > 5), presentTargets,
  }
}

export function checkOrder(search: EvidenceHit[], explore: EvidenceHit[]) {
  if (search.length !== explore.length || search.some((h, i) =>
    h.library !== explore[i].library || h.source !== explore[i].source)) {
    throw Error("Expansion changed the source order")
  }
}

// A reader who repeats a search can still see the first page. Count its
// evidence even when exploration picks a different earlier_user fragment.
export function explorationCoverage(messages: Map<string, Original>, search: EvidenceHit[],
  explore: EvidenceHit[], evidence: string[]) {
  checkOrder(search, explore)
  const both = coverage(messages, [...search, ...explore], evidence)

  // Within an exploration hit a neighbor can also be the second match.
  // Model replacing each exact repeat with { ordinal }. A user fragment
  // can share an ordinal with a longer passage, so compare the full JSON.
  let repeatedPassages = 0, repeatedTextBytes = 0, referenceSavings = 0
  for (const hit of explore) {
    const seen = new Map<number, string>()
    for (const p of shown(hit)) {
      const json = JSON.stringify(p)
      if (!seen.has(p.ordinal)) seen.set(p.ordinal, json)
      else if (seen.get(p.ordinal) === json) {
        repeatedPassages++
        repeatedTextBytes += Buffer.byteLength(p.text)
        referenceSavings += Buffer.byteLength(json) - Buffer.byteLength(JSON.stringify({ ordinal: p.ordinal }))
      }
    }
  }
  return {
    combinedWholeAll: both.wholeAll, combinedWhole: both.whole, combinedCoveredBytes: both.coveredBytes,
    repeatedPassages, repeatedTextBytes, referenceSavings,
  }
}
