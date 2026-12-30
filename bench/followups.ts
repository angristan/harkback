import { readArgs } from "../plugin/lookup"
import type { Lookup } from "./capture"
import { coverage, type EvidenceHit, type originals, type ReadPage } from "./evidence"

type Filter = "context" | "after" | "start"
type Reading = { page: ReadPage; bytes: number }
type Action = { bytes: number[]; reads: number; addedLabelBytes: number; wholeAll: number[] }

export function readLog() {
  const actions: Record<string, Action> = {}
  return { actions, firstSourceCeiling: 0, anyStartCeiling: 0, anySourceCeiling: 0 }
}
export type ReadLog = ReturnType<typeof readLog>

// Reuse identical first pages only within a fixed benchmark snapshot.
// Each alternative still pays the full JSON cost on every question.
export function firstPage(lookup: Lookup, messages: ReturnType<typeof originals>) {
  const cache = new Map<string, Reading>()
  const sources = new Map<string, string[]>()
  for (const [id, { source, bytes }] of messages) {
    // Match the OpenCode fixture adapter's %S check. Preserve message order.
    if (!/[^ \t\n\v\f\r]/.test(bytes.toString())) continue
    const list = sources.get(source) ?? []
    list.push(id)
    sources.set(source, list)
  }
  const user = (id: string) => messages.get(id)!.user

  return async (hit: EvidenceHit, filter: Filter) => {
    const { library, source } = hit
    const id = (hit.earlier_user ?? hit.passage).parts[0].message_id
    const args = readArgs({ library, source, ...filter !== "start" && { [filter]: id } })
    const key = JSON.stringify(args)
    const previous = cache.get(key)
    if (previous) return previous
    const turns = sources.get(source) ?? []
    const anchor = turns.indexOf(id)
    if (anchor < 0) throw Error("Missing read anchor")
    const page: ReadPage = await lookup("read", args)
    let expected = turns
    let followup: string | undefined
    if (filter === "after") expected = turns.slice(anchor + 1).filter(user)
    if (filter === "context") {
      const later = turns.slice(anchor + 1).filter(user)
      followup = later[0]
      expected = turns.slice(anchor, later.length > 1 ? turns.indexOf(later[1], anchor + 1) : undefined)
    }
    if (page.library !== library || page.source !== source || page.followup !== followup ||
        (!page.messages.length && expected.length)) throw Error("Unexpected read")
    let at = 0, offset = 0
    for (const part of page.messages) {
      if (part.id !== expected[at] || part.start !== offset) throw Error("Unexpected read order")
      offset = part.end
      if (offset === messages.get(part.id)!.bytes.length) {
        at++
        offset = 0
      }
    }
    if (!!page.next !== (at < expected.length)) throw Error("Unexpected read continuation")
    const result = { page, bytes: Buffer.byteLength(JSON.stringify(page)) }
    cache.set(key, result)
    return result
  }
}

export function followups(lookup: Lookup, messages: ReturnType<typeof originals>) {
  const first = firstPage(lookup, messages)

  // Keep the search page if the reader explored before reading. The
  // visible exploration page still determines the read anchor.
  return async (log: ReadLog, hits: EvidenceHit[], evidence: string[], retained: EvidenceHit[] = []) => {
    const visible = [...retained, ...hits]
    const before = coverage(messages, visible, evidence)
    function record(name: Filter | "two", reads: Reading[]) {
      const row = log.actions[name] ??= { bytes: [], reads: 0, addedLabelBytes: 0, wholeAll: [] }
      const after = coverage(messages, visible, evidence, reads.map(r => r.page))
      row.wholeAll.push(after.wholeAll)
      row.addedLabelBytes += after.coveredBytes - before.coveredBytes
      row.reads += reads.length
      row.bytes.push(reads.reduce((sum, r) => sum + r.bytes, 0))
      return !!after.wholeAll
    }
    const top = async (mode: Filter) => hits.length ? [await first(hits[0], mode)] : []
    const context = record("context", await top("context"))
    const after = record("after", await top("after"))
    const start = await top("start")
    let fromStart = record("start", start)
    if (hits.length > 1) start.push(await first(hits[1], "start"))
    record("two", start)

    // Let the labels choose one read, first on the top source and then
    // anywhere on the page. A different source cannot finish a message
    // here, so skip sources without labels. Never combine these reads.
    let any = fromStart || context || after
    log.firstSourceCeiling += Number(any)
    for (const hit of hits.slice(1)) {
      if (fromStart) break
      if (!evidence.some(id => messages.get(id)?.source === hit.source)) continue
      const succeeds = async (filter: Filter) => {
        const { page } = await first(hit, filter)
        return !!coverage(messages, visible, evidence, [page]).wholeAll
      }
      fromStart = await succeeds("start")
      any ||= fromStart || await succeeds("context") || await succeeds("after")
    }
    log.anyStartCeiling += Number(fromStart)
    log.anySourceCeiling += Number(any)
  }
}
