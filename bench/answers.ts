import { writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { createLookup, LookupError } from "../plugin/lookup"
import { replayEncoder, withIndex, type Lookup } from "./capture"
import { indexes } from "./earlier"
import { checkOrder, originals, visibleRanges, type EvidenceHit } from "./evidence"
import { firstPage } from "./followups"
import { dialogues, friends, rumba, type Probe, type Snapshot, type Span } from "./answer-data"

export type Dataset = "ru" | "en" | "friends" | "locomo"
type Page = ReturnType<typeof visibleRanges>
type Method = "search" | "start" | "expanded"

// The optional hand-off to the answer pilot contains positions only.
// Both methods use the same source order. The pilot reloads the pinned text.
export type Capture = {
  history: number; index: number; order: string[]
  search: Span[]; expanded: Span[]
}

function spans(page: Page) {
  return [...page.ranges].flatMap(([id, parts]) => parts.map(({ start, end }) => ({ id, start, end })))
}

// LoCoMo labels complementary evidence. FriendsQA lists alternatives;
// on RUMBA, different occurrences of the same reference are alternatives.
export function visibility(targets: Span[], page: Page, all: boolean) {
  let complete = 0, touched = false
  for (const { id, start, end } of targets) {
    const parts = page.ranges.get(id) ?? []
    if (parts.some(p => p.start <= start && end <= p.end)) complete++
    if (parts.some(p => p.start < end && start < p.end)) touched = true
  }
  const visible = complete > 0 && (!all || complete === targets.length)
  return { visible, partial: touched && !visible }
}

type Semantic = { cli: Lookup; encoder: string }
type Mode = "hybrid" | "keyword" | Semantic
type Alternatives = "rejected" | "all"
type Detail = "summary" | "cases"

async function find(lookup: Lookup, mode: Mode, expand: boolean, question: string) {
  const command = mode === "hybrid"
    ? (expand ? "explore-hybrid" : "find-hybrid")
    : (expand ? "explore-all" : "find")
  const semantic = typeof mode === "object" ? mode : undefined
  const search = semantic?.cli ?? lookup
  const args = semantic ? [question, "--semantic", semantic.encoder] : [question]
  try {
    const { reserve: _, ...page } = await search(command, args)
    const hits: EvidenceHit[] = page.hits
    if (hits.length > 5 || new Set(hits.map(h => h.source)).size !== hits.length) throw Error("Invalid ranking")
    return { hits, cost: Buffer.byteLength(JSON.stringify(page)), rejected: false }
  } catch (e) {
    if (!(e instanceof LookupError) || e.code !== "invalid_query") throw e
    return { hits: [], cost: 0, rejected: true }
  }
}

export function measure(lookup: Lookup, snapshot: Snapshot, all: boolean) {
  const { history, sessions } = snapshot
  const messages = originals(sessions)
  const positions = new Map(sessions.map((s, i) => [s.id, i + 1]))
  const read = firstPage(lookup, messages)
  return async (p: Probe, question: string, save?: Capture[], mode: Mode = "hybrid") => {
    const search = await find(lookup, mode, false, question)
    const explore = await find(lookup, mode, true, question)
    if (search.rejected !== explore.rejected) throw Error("Inconsistent query rejection")
    checkOrder(search.hits, explore.hits)
    if (typeof mode === "object" && (search.rejected || search.hits.length !== Math.min(sessions.length, 5))) {
      throw Error("Incomplete semantic comparison")
    }
    const order = search.hits.map(h => h.source)
    const ranks = order.map(id => {
      const position = positions.get(id)
      if (!position) throw Error("Unknown ranked source")
      return position
    })
    const start = search.hits.length ? await read(search.hits[0], "start") : undefined
    const initial = visibleRanges(messages, search.hits)
    const fromStart = visibleRanges(messages, search.hits, start ? [start.page] : [])
    const expanded = visibleRanges(messages, [...search.hits, ...explore.hits])
    const score = (page: Page, cost: number) => ({
      ...visibility(p.spans, page, all), unique: page.unique, repeated: page.repeated, cost,
    })
    if (save && mode === "hybrid") {
      save.push({ history, index: p.index, order, search: spans(initial), expanded: spans(expanded) })
    }
    return {
      history, index: p.index, category: p.category, rejected: search.rejected, ranks,
      first: p.sources.includes(order[0]), any: p.sources.some(id => order.includes(id)),
      all: p.sources.every(id => order.includes(id)), multiple: p.sources.length > 1, eligible: !!p.spans.length,
      search: score(initial, search.cost), start: score(fromStart, start?.bytes ?? 0),
      expanded: score(expanded, explore.cost),
    }
  }
}
type Row = Awaited<ReturnType<ReturnType<typeof measure>>>

export function summarize(rows: Row[]) {
  function count(method: Method) {
    const totals = { visible: 0, partial: 0, unique: 0, repeated: 0, cost: 0 }
    for (const row of rows) {
      const page = row[method]
      totals.visible += Number(page.visible)
      totals.partial += Number(page.partial)
      totals.unique += page.unique
      totals.repeated += page.repeated
      totals.cost += page.cost
    }
    return totals
  }
  for (const { search, start, expanded } of rows) {
    if ((search.visible && (!start.visible || !expanded.visible)) ||
        search.unique > start.unique || search.unique > expanded.unique) throw Error("Lost search evidence")
  }
  return {
    n: rows.length, rejected: rows.filter(r => r.rejected).length,
    first: rows.filter(r => r.first).length, any: rows.filter(r => r.any).length,
    all: rows.filter(r => r.all).length, eligible: rows.filter(r => r.eligible).length,
    search: count("search"), start: count("start"), expanded: count("expanded"),
    both: rows.filter(r => r.start.visible && r.expanded.visible).length,
  }
}

const abstain = (r: Row) => r.category.startsWith("Abstention,")

// Match on (history, index) across question languages and weights.
// The optional rows contain only positive cases and no source text or IDs.
export function report(rows: Row[], dataset: Dataset, detail: Detail = "summary") {
  const main = rows.filter(r => !abstain(r))
  const histories = [...Map.groupBy(main, r => r.history)].map(([history, group]) => {
    const { n, rejected, all, eligible, search, start, expanded, both } = summarize(group)
    return [history, n, rejected, all, eligible, search.visible, start.visible, expanded.visible, both]
  })
  const split = dataset === "friends" ? (r: Row) => r.category : (r: Row) => r.multiple ? "multiple" : "single"
  const strata = Object.fromEntries([...Map.groupBy(main, split)].map(([key, group]) => [key, summarize(group)]))
  // Diagnostic split: the label tells us whether reading the first
  // source could possibly help. It is unavailable to the reader.
  const single = main.filter(r => !r.multiple && r.any)
  const location = Object.fromEntries([...Map.groupBy(single, r => r.first ? "top" : "lower")].map(([key, group]) => {
    const { n, eligible, search, start, expanded, both } = summarize(group)
    return [key, { n, eligible, search: search.visible, start: start.visible, expanded: expanded.visible, both }]
  }))
  return { ...summarize(main), strata, location, histories,
    ...detail === "cases" && { cases: main.map(r => ({
      history: r.history, index: r.index, ranks: r.rejected ? null : r.ranks, all: r.all, eligible: r.eligible,
      search: r.search.visible, start: r.start.visible, expanded: r.expanded.visible,
    })) },
    ...rows.length > main.length && { abstain: summarize(rows.filter(abstain)) } }
}

// Compare the methods on one index. Keep the primary scores and the
// reader's saved positions tied to the original hybrid pages.
// Only the pinned public questions may be sent as semantic CLI arguments.
export function comparison(lookup: Lookup, snapshot: Snapshot, all: boolean,
  alternatives?: Semantic & { on?: Alternatives }) {
  const run = measure(lookup, snapshot, all)
  const semantic = alternatives && { ...alternatives, encoder: replayEncoder(alternatives.encoder) }
  return async (p: Probe, question: string, save?: Capture[]) => {
    const initial = await run(p, question, save)
    if (!semantic || (semantic.on !== "all" && !initial.rejected)) return { initial }
    return {
      initial, keyword: await run(p, question, undefined, "keyword"), semantic: await run(p, question, undefined, semantic),
    }
  }
}

type Trial = Awaited<ReturnType<ReturnType<typeof comparison>>>

function retries(rows: Trial[]) {
  const group = (control: boolean) => {
    const rejected = rows.filter(r => r.initial.rejected && abstain(r.initial) === control)
    const scores = (mode: "keyword" | "semantic") => {
      const { rejected: invalid, all, search, start, expanded } = summarize(rejected.map(r => r[mode]!))
      return { rejected: invalid, all, search: search.visible, start: start.visible, expanded: expanded.visible }
    }
    return { n: rejected.length, keyword: scores("keyword"), semantic: scores("semantic") }
  }
  return { positive: group(false), abstain: group(true) }
}

type Options = { save?: Capture[]; alternatives?: Alternatives; detail?: Detail }

export async function replay(binary: string, encoder: string, dataset: Dataset, data: Snapshot[],
  weights: "1:1" | "1:8", { save, alternatives, detail }: Options = {}) {
  const local: Trial[] = [], cross: Trial[] = []
  for (const snapshot of data) {
    await withIndex(binary, encoder, root => ({ collections: indexes(root, snapshot.sessions, 1), weights }),
      async (lookup, _, _socket, library) => {
        const run = comparison(lookup, snapshot, dataset === "locomo",
          alternatives && { cli: createLookup({ binary, library }), encoder, on: alternatives })
        for (const probe of snapshot.probes) {
          local.push(await run(probe, probe.question, save))
          if (probe.translation) cross.push(await run(probe, probe.translation))
        }
      })
  }
  const results = (rows: Trial[]) => ({
    ...report(rows.map(r => r.initial), dataset, detail),
    ...alternatives && { afterRejection: retries(rows) },
    ...alternatives === "all" && { baselines: {
      keyword: report(rows.map(r => r.keyword!), dataset, detail),
      semantic: report(rows.map(r => r.semantic!), dataset, detail),
    } },
  })
  return { dataset, weights, local: results(local), ...cross.length && { cross: results(cross) } }
}

if (import.meta.main) {
  const { positionals, values: { weights, save, cases, baselines, "retry-rejected": retry } } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true,
    options: {
      weights: { type: "string", default: "1:1" }, save: { type: "string" }, "retry-rejected": { type: "boolean" },
      cases: { type: "boolean" }, baselines: { type: "boolean" },
    },
  })
  const [binary, encoder, dataset, first, second] = positionals
  const bilingual = dataset === "ru" || dataset === "en"
  if ((!bilingual && dataset !== "friends" && dataset !== "locomo") || positionals.length !== (bilingual ? 5 : 4) ||
      (weights !== "1:1" && weights !== "1:8") || (save && (dataset === "friends" || weights !== "1:1"))) {
    throw Error("Expected CLI ENCODER (ru|en RU.json EN.json | friends FILE | locomo FILE) " +
      "[--weights 1:1|1:8] [--save FILE] [--retry-rejected] [--baselines] [--cases]")
  }
  const data = bilingual ? await rumba(first, second, dataset)
    : dataset === "friends" ? await friends(first) : await dialogues(first)
  const rows: Capture[] = []
  const result = await replay(binary, encoder, dataset, data, weights, {
    save: save ? rows : undefined, detail: cases ? "cases" : "summary",
    alternatives: baselines ? "all" : retry ? "rejected" : undefined,
  })
  if (save) writeFileSync(save, JSON.stringify({ dataset, weights, rows }), { flag: "wx", mode: 0o600 })
  console.log(JSON.stringify(result))
}
