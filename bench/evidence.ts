import type { Session } from "./capture"
import type { Hit } from "../plugin/recall"

type Passage = Hit["passage"]
export type EvidenceHit = Hit & {
  before?: Passage[]
  after?: Passage[]
  earlier_user?: Passage
}

type Original = { source: string; user: boolean; bytes: Buffer }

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

// An ID on two disjoint fragments can still hide the middle of the message.
// Merge half-open byte ranges, including overlap across result fields.
function covered(parts: Passage["parts"][number][]) {
  let total = 0, end = 0
  for (const p of parts.sort((a, b) => a.start - b.start)) {
    total += Math.max(0, p.end - Math.max(p.start, end))
    end = Math.max(end, p.end)
  }
  return total
}

// Validate each citation against the fixture, including passages without
// a label. A newline between parts belongs to the passage, not to a turn.
export function coverage(messages: Map<string, Original>, hits: EvidenceHit[], evidence: string[]) {
  const ranges = new Map<string, Passage["parts"][number][]>()
  const labels = new Set(evidence)
  if (!labels.size) throw Error("Missing evidence")
  for (const hit of hits) {
    for (const { ordinal, text, parts } of shown(hit)) {
      if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !parts.length) throw Error("Invalid passage")
      const fragments = parts.map(part => {
        const { message_id: id, role, start, end } = part
        const original = messages.get(id)
        if (!original || original.source !== hit.source || role !== (original.user ? "user" : "assistant")) {
          throw Error("Mismatched citation")
        }
        const { bytes } = original
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
            (part.continues ?? false) !== (end < bytes.length) ||
            end > bytes.length || (bytes[start] & 192) === 128 || (bytes[end] & 192) === 128) {
          throw Error("Invalid citation range")
        }
        const list = ranges.get(id) ?? []
        list.push(part)
        ranges.set(id, list)
        return bytes.toString("utf8", start, end)
      })
      if (text !== fragments.join("\n")) throw Error("Mismatched passage text")
    }
  }
  const sources = new Set<string>()
  let visible = 0, whole = 0, targetBytes = 0, coveredBytes = 0, presentTargets = 0
  const returned = new Set(hits.map(hit => hit.source))
  for (const id of labels) {
    const message = messages.get(id)
    if (!message?.bytes.length) throw Error("Missing target message")
    sources.add(message.source)
    presentTargets += Number(returned.has(message.source))
    const bytes = covered(ranges.get(id) ?? [])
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
