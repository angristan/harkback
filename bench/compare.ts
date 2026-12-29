import { recall, type Hit } from "../plugin/recall"
import { calibrate, type Calibration } from "../plugin/calibration"
import { createReranker } from "../plugin/rerank"
import type { RecallPolicy } from "../plugin/policy"
import type { Suggestion } from "../plugin/activity"
import type { Row } from "./selector"

type Case = Omit<Row, "source"> & { source?: string; gold?: string[]; group?: number; lexical?: Row["result"] }
type Entry = Case | { group: number; calibration: Calibration }
type Document = { source: string; text: string; quote?: string }

export async function suggest(row: Case, policy: RecallPolicy, prior?: string): Promise<Document[]> {
  let selected: Suggestion[] = []
  let failed = false
  const hooks = recall(async () => row.result, async () => true, [], true,
    (_, __, items) => { selected = items }, "hybrid-references", false,
    event => { failed = event.outcome === "failed" }, 1000, policy)
  const sessionID = "replay"
  hooks.prompt({ sessionID, messageID: "q", prompt: { text: row.query } } as Parameters<typeof hooks.prompt>[0])
  const messages = [{ role: "user", id: "q", content: [{ type: "text", text: row.query }] }]
  if (prior) messages.unshift({ role: "assistant", id: "a", content: [{ type: "text", text: prior }] })
  await hooks.context({ sessionID, messages, tools: { memory_read: {} } } as unknown as Parameters<typeof hooks.context>[0])
  if (failed) throw Error("Replay failed; discard this run")
  if (!selected.length) return []
  const block = messages.at(-1)!.content[0].text
  if (Buffer.byteLength(block) > 300) throw Error("Oversized reference")
  const refs = block.trim().split("\n").slice(1).map(s => JSON.parse(s))
  return selected.map(({ ref, text }, i) => {
    if (refs[i].source !== ref.source) throw Error("Suggestion does not match request")
    return { source: ref.source, text, quote: refs[i].quote }
  })
}

function raw(hits: readonly Hit[], k: number): Document[] {
  return hits.slice(0, k).map(h => ({ source: h.source, text: h.passage.text }))
}

export function evidence(docs: Document[], gold: string[], answer: string) {
  const relevant = docs.filter(d => gold.includes(d.source))
  return {
    refs: docs.length,
    any: Number(!!docs.length),
    first: Number(!!docs.length && gold.includes(docs[0].source)),
    hit: Number(!!relevant.length),
    all: Number(!!gold.length && gold.every(id => relevant.some(d => d.source === id))),
    marker: Number(!!answer && relevant.some(d => d.text.toLowerCase().includes(answer.toLowerCase()))),
    unrelated: docs.length - relevant.length,
  }
}

export async function replay(entries: Entry[], rerank?: RecallPolicy["rerank"]) {
  const policies = new Map<number, RecallPolicy["gate"]>()
  const totals = new Map<string, Record<string, number>>()
  let calls = 0, responses = 0
  function add(name: string, values: Record<string, number>) {
    const row = totals.get(name) ?? { n: 0 }
    row.n++
    for (const [k, v] of Object.entries(values)) row[k] = (row[k] ?? 0) + v
    totals.set(name, row)
  }
  for (const row of entries) {
    if ("calibration" in row) {
      policies.set(row.group, calibrate(row.calibration))
      continue
    }
    const gold = row.gold ?? (row.source ? [row.source] : [])
    const gate = row.group === undefined ? undefined : policies.get(row.group)
    if (row.group !== undefined && !gate) throw Error("Missing calibration")
    const record = (name: string, docs: Document[]) => {
      const counts = evidence(docs, gold, row.answer)
      add(`${name}/${gold.length ? "positive" : "negative"}`, counts)
      if (row.kind === "identifier" || row.kind === "translated") add(`${name}/${row.kind}`, counts)
    }
    for (const k of [2, 5]) {
      if (row.lexical) record(`bm25@${k}`, raw(row.lexical.hits, k))
      record(`hybrid@${k}`, raw(row.result.hits, k))
    }
    const variants: Record<string, RecallPolicy> = { baseline: {}, continuous: { continuous: true } }
    if (gate) {
      variants.calibrated = { gate }
      variants.combined = { gate, continuous: true }
    }
    if (rerank) variants.reranked = {
      continuous: true, gate, rerank: async (...args) => {
        calls++
        const result = await rerank(...args)
        if (result) responses++
        return result
      },
    }
    let baseline: Document[] = []
    for (const [name, policy] of Object.entries(variants)) {
      const selected = await suggest(row, { ...policy, snippets: true })
      const quoted = selected.filter(d => d.quote)
      if (quoted.length) {
        add(`${name}/snippets`, { relevant: Number(gold.includes(quoted[0].source)),
          negative: Number(!gold.length), marker: Number(!!row.answer && gold.includes(quoted[0].source) &&
            quoted[0].quote!.toLowerCase().includes(row.answer.toLowerCase())) })
      }
      if (name === "baseline" && quoted.length && quoted[0].quote !== quoted[0].text) {
        const repeated = await suggest(row, { snippets: true, deduplicate: true }, quoted[0].quote)
        add("quotedContext", { repeated: Number(repeated.some(d => d.quote === quoted[0].quote)),
          retained: Number(repeated[0]?.source === quoted[0].source) })
      }
      record(name, selected)
      if (name === "baseline") baseline = selected
      if (name === "combined") {
        const right = (docs: Document[]) => gold.length ? docs.some(d => gold.includes(d.source)) : !docs.length
        add(gold.length ? "paired/positive" : "paired/negative", {
          gains: Number(!right(baseline) && right(selected)), losses: Number(right(baseline) && !right(selected)),
        })
      }
      if (name !== "baseline" || !gold.length) continue
      // Matched context controls: previous assistant already quoted the
      // winning evidence, or quoted a different passage from the same pool.
      const winner = selected[0]
      if (!winner?.text || !gold.includes(winner.source)) continue
      const other = row.result.hits.find(h => !gold.includes(h.source))
      if (!other) continue
      const duplicate = await suggest(row, { deduplicate: true }, winner.text)
      const novel = await suggest(row, { deduplicate: true }, other.passage.text)
      add("context", { repeated: Number(!!duplicate.length), retained: Number(novel[0]?.source === winner.source) })
    }
  }
  return { totals: Object.fromEntries(totals), rerank: { calls, responses } }
}

if (import.meta.main) {
  const [file, option] = Bun.argv.slice(2)
  if (!file) throw Error("Usage: bun bench/compare.ts private.jsonl [reranker.json]")
  const entries = (await Bun.file(file).text()).trim().split("\n").map(line => JSON.parse(line))
  const rerank = option ? createReranker(await Bun.file(option).json()) : undefined
  console.log(JSON.stringify(await replay(entries, rerank), null, 2))
}
