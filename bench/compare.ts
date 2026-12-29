import { recall, type Hit } from "../plugin/recall"
import { calibrate, type Calibration } from "../plugin/calibration"
import { createReranker } from "../plugin/rerank"
import { words } from "../plugin/terms"
import type { RecallPolicy } from "../plugin/policy"
import type { Suggestion } from "../plugin/activity"
import { verifyDevelopment, type Row } from "./selector"
import { firstQuestion, verifyCapture } from "./locomo-data"

type Case = Omit<Row, "source"> & { source?: string; gold?: string[]; group?: number; lexical?: Row["result"] }
type Entry = Case | { group: number; calibration: Calibration }
type Document = { source: string; text: string; quote?: string }

export async function selectionCapture(file: string): Promise<Entry[]> {
  const rows = (await Bun.file(file).text()).trim().split("\n").map(line => JSON.parse(line))
  if (rows.some(row => "group" in row)) verifyCapture(rows)
  else verifyDevelopment(rows)
  return rows
}

export async function suggest(row: Case, policy: RecallPolicy,
  prior?: string | { role: string; content: string }[], budgetMs = 1000): Promise<Document[]> {
  let selected: Suggestion[] = []
  let failed = false
  const hooks = recall(async () => row.result, async () => true, [], true,
    (_, __, items) => { selected = items }, "hybrid-references", false,
    event => { failed = event.outcome === "failed" }, budgetMs, policy)
  const sessionID = "replay"
  const history = typeof prior === "string" ? [{ role: "assistant", content: prior }] : prior ?? []
  const messages = history.map(({ role, content: text }, i) => {
    const id = `prior-${i}`
    if (role === "user") {
      hooks.prompt({ sessionID, messageID: id, prompt: { text } } as Parameters<typeof hooks.prompt>[0])
    }
    return { role, id, content: [{ type: "text", text }] }
  })
  hooks.prompt({ sessionID, messageID: "q", prompt: { text: row.query } } as Parameters<typeof hooks.prompt>[0])
  messages.push({ role: "user", id: "q", content: [{ type: "text", text: row.query }] })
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

// Only the text available at this checkpoint crosses the selector boundary.
// A question is independent of its counterpart. A tie favors visible context.
export function chooseSource(question: string, prior: string[], visible: string[]) {
  const terms = new Set(words(question))
  const documents = [...prior, ...visible].map(message => new Set(words(message).filter(w => terms.has(w))))
  const weights = new Map<string, number>()
  for (const word of terms) {
    const frequency = documents.filter(doc => doc.has(word)).length
    weights.set(word, Math.log((documents.length + 1) / (frequency + 1)) ** 2)
  }

  function best(start: number, end: number, width: number) {
    let high = 0
    for (let i = start; i < end; i++) {
      const covered = new Set<string>()
      for (let j = i; j < Math.min(i + width, end); j++) {
        for (const word of documents[j]) covered.add(word)
      }
      let score = 0
      for (const word of terms) if (covered.has(word)) score += weights.get(word)!
      high = Math.max(high, score)
    }
    return high
  }

  const split = prior.length
  const last = documents.length
  return {
    message: best(0, split, 1) > best(split, last, 1),
    pair: best(0, split, 2) > best(split, last, 2),
    window: best(0, split, visible.length) > best(split, last, visible.length),
  }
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

// A negative control is correct only when the plugin abstains.
export function selectionChange(before: Document[], after: Document[], gold: string[]) {
  const correct = (docs: Document[]) => gold.length ? docs.some(d => gold.includes(d.source)) : !docs.length
  const was = correct(before), now = correct(after)
  return { gains: Number(!was && now), losses: Number(was && !now) }
}

// Optimistic and pessimistic bounds, not a model score. In these fresh
// sessions the plugin takes at most two references. Any emitted pair can
// also be obtained by moving those two to the front in that order.
async function orderBounds(row: Case, policy: RecallPolicy, gold: string[], selected: Document[]) {
  let count = 0
  const kept = await suggest(row, { ...policy, rerank: async (_, documents) => {
    count = documents.length
    return undefined
  } })
  const ids = (docs: Document[]) => JSON.stringify(docs.map(d => d.source))
  if (ids(kept) !== ids(selected)) throw Error("Reranking fallback changed the selection")
  const base = evidence(kept, gold, row.answer)
  const bounds = {
    called: Number(count > 0), documents: count, bestFirst: base.first,
    worstHit: base.hit, bestHit: base.hit, bestComplete: base.all,
  }
  for (let first = 0; first < count; first++) {
    for (let second = 0; second < count; second++) {
      if (first === second || (first === 0 && second === 1)) continue
      const docs = await suggest(row, { ...policy, rerank: async (_, candidates) =>
        candidates.map((_, i) => i === first ? 2 : i === second ? 1 : 0) })
      const score = evidence(docs, gold, row.answer)
      bounds.bestFirst = Math.max(bounds.bestFirst, score.first)
      bounds.worstHit = Math.min(bounds.worstHit, score.hit)
      bounds.bestHit = Math.max(bounds.bestHit, score.hit)
      bounds.bestComplete = Math.max(bounds.bestComplete, score.all)
    }
  }
  return bounds
}

function latency(samples: number[]) {
  if (!samples.length) return
  const sorted = [...samples].sort((a, b) => a - b)
  const percentile = (p: number) => Math.round(sorted[Math.ceil(sorted.length * p) - 1])
  return { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) }
}

// Count the same evaluations once per question in each archive and arm.
// Leave the original rows in the main report for comparison with prior runs.
export function distinctQuestions(entries: Entry[]) {
  const seen = new Set<string>()
  return entries.filter(row => "calibration" in row || row.group === undefined ||
    firstQuestion(seen, JSON.stringify([row.group, !!row.gold?.length, row.query])))
}

export async function replay(entries: Entry[], rerank?: RecallPolicy["rerank"], budgetMs = 1000) {
  const policies = new Map<number, RecallPolicy["gate"]>()
  const totals = new Map<string, Record<string, number>>()
  const completed: number[] = []
  const fallback: number[] = []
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
        const start = performance.now()
        const result = await rerank(...args)
        const times = result ? completed : fallback
        times.push(performance.now() - start)
        return result
      },
    }
    let baseline: Document[] = []
    let original: Document[] = []
    for (const [name, policy] of Object.entries(variants)) {
      const selected = await suggest(row, { ...policy, snippets: true }, undefined, policy.rerank ? budgetMs : undefined)
      if (selected.length === 2 && (name === "baseline" || name === "combined")) {
        const pair = await suggest(row, { ...policy, snippets: "per-reference" })
        if (pair.length !== 2 || pair.some((d, i) => d.source !== selected[i].source)) throw Error("Changed reference pair")
        const quotes = pair.filter(d => d.quote)
        const labeled = quotes.filter(d => gold.includes(d.source))
        add(`${name}/pairs`, {
          labeled: selected.filter(d => gold.includes(d.source)).length,
          one: Number(quotes.length === 1), two: Number(quotes.length === 2),
          quotes: quotes.length, relevant: labeled.length, negative: Number(!gold.length),
          marker: labeled.filter(d => row.answer && d.quote!.toLowerCase().includes(row.answer.toLowerCase())).length,
        })
      }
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
      if (name === (gate ? "combined" : "continuous")) {
        original = selected
        add(`order/${gold.length ? "positive" : "negative"}`, await orderBounds(row, policy, gold, selected))
      }
      if (name === "reranked") {
        add(`reordered/${gold.length ? "positive" : "negative"}`, {
          firstChanged: Number(original[0]?.source !== selected[0]?.source),
          ...selectionChange(original, selected, gold),
        })
      }
      if (name === "baseline") baseline = selected
      if (name === "combined" || name === "continuous" || name === "calibrated") {
        const key = name === "combined" ? "paired" : `${name}VsDefault`
        add(`${key}/${gold.length ? "positive" : "negative"}`, selectionChange(baseline, selected, gold))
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
      const passages = selected.map(d => d.text)
      add("context", {
        repeated: Number(duplicate.some(d => d.source === winner.source && d.text === winner.text)),
        retained: Number(novel[0]?.source === winner.source),
        overlapRepeated: Number(chooseSource(row.query, passages, [winner.text]).message),
        overlapRetained: Number(chooseSource(row.query, passages, [other.passage.text]).message),
      })
    }
  }
  return {
    totals: Object.fromEntries(totals),
    rerank: { budgetMs: rerank ? budgetMs : undefined, calls: completed.length + fallback.length, responses: completed.length,
      responseMs: latency(completed), fallbackMs: latency(fallback) },
  }
}

if (import.meta.main) {
  const [file, option, clock = "1000"] = Bun.argv.slice(2)
  const budgetMs = clock === "offline" ? 15_000 : Number(clock)
  if (!file || Bun.argv.length > 5 || (clock !== "offline" &&
      (!Number.isInteger(budgetMs) || budgetMs < 32 || budgetMs > 1000))) {
    throw Error("Usage: bun bench/compare.ts private.jsonl [reranker.json [32–1000|offline]]")
  }
  const entries = await selectionCapture(file)
  const rerank = option ? createReranker(await Bun.file(option).json(), budgetMs) : undefined
  const result = await replay(entries, rerank, budgetMs)
  const unique = distinctQuestions(entries)
  // Never send a second round of requests to a model for this check.
  const distinct = !rerank && unique.length < entries.length ? (await replay(unique)).totals : undefined
  console.log(JSON.stringify({ ...result, distinct }, null, 2))
}
