import { createHash } from "node:crypto"
import { join } from "node:path"
import { candidates, notes, withIndex } from "./capture"
import { rank, type Ranking } from "./rank"
import { chooseSource, suggest } from "./compare"

type Message = { role: string; content: string }
type Checkpoint = { checkpoint_id: string; memory_corpus: Message[]; short_context: Message[]; end_index: number }
type Question = { question_id: string; scene_id: string; checkpoint_id: string; question: string; eval_type: "A" | "B" }
type Span = { e_start: number; e_end: number }
type Scene = { scene_id: string; checkpoints: (Checkpoint & { evidence_span: Span })[] }

export function sources(checkpoint: Checkpoint, prefix: Message[] = []) {
  const all = checkpoint.memory_corpus
  const visible = checkpoint.short_context
  const same = (a: Message, b: Message) => a.role === b.role && a.content === b.content
  if (all.length !== checkpoint.end_index + 1 || all.length <= 16 || all.length <= prefix.length ||
      all.some(m => typeof m.content !== "string" || !m.content.trim()) ||
      prefix.some((m, i) => !same(m, all[i])) || visible.length !== 16 ||
      visible.some((m, i) => !same(m, all[all.length - visible.length + i]))) {
    throw Error("Invalid MSBench chronology")
  }
  return {
    prior: all.slice(0, -16).map(m => m.content),
    visible: visible.map(m => m.content),
    appended: all.slice(prefix.length).map(m => m.content),
  }
}

type Decision = Record<string, boolean>
type Pair = { a: Decision; b: Decision; spans?: Decision }
export function scorePairs(items: Pair[]) {
  if (!items.length || !Object.keys(items[0].a).length) throw Error("No MSBench pairs")
  const scores: Record<string, { recent: number; prior: number; pairs: number; accuracy: number }> = {}
  for (const name of Object.keys(items[0].a)) {
    if (items.some(p => typeof p.a[name] !== "boolean" || typeof p.b[name] !== "boolean")) throw Error("Missing decision")
    const recent = items.filter(p => !p.a[name]).length
    const prior = items.filter(p => p.b[name]).length
    const pairs = items.filter(p => !p.a[name] && p.b[name]).length
    scores[name] = { recent, prior, pairs, accuracy: (recent + prior) / (items.length * 2) }
  }
  const spans: Record<string, number> = {}
  const methods = Object.keys(items[0].spans ?? {})
  for (const pair of items) {
    if (!!pair.spans !== !!items[0].spans || Object.keys(pair.spans ?? {}).length !== methods.length) {
      throw Error("Incomplete span scores")
    }
    for (const name of methods) {
      const hit = pair.spans?.[name]
      if (typeof hit !== "boolean") throw Error("Missing span score")
      spans[name] = (spans[name] ?? 0) + Number(hit)
    }
  }
  return { checkpoints: items.length, scores, spanHits: items[0].spans ? spans : undefined }
}

export function paired(types: string[], choices: Decision[]): Pair {
  const a = types.indexOf("A"), b = types.indexOf("B")
  if (types.length !== 2 || choices.length !== 2 || a < 0 || b < 0) throw Error("Incomplete question pair")
  return { a: choices[a], b: choices[b] }
}

// A diagnostic for B questions only, scored after both decisions. The
// inclusive interval can cover several exchanges. One hit doesn't imply
// enough evidence to answer. Count the whole interval separately. Neither
// the interval nor the label enters search.
type Positions = Record<string, number[]>
export function spanMatches(span: Span, split: number, positions: Positions) {
  const { e_start: start, e_end: end } = span
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= split) {
    throw Error("Expected an evidence span inside prior memory")
  }
  const matches: Decision = {}
  for (const [name, ids] of Object.entries(positions)) {
    const included = new Set(ids.filter(i => i >= start && i <= end))
    matches[name] = included.size > 0
    matches[`${name}/all`] = included.size === end - start + 1
  }
  return matches
}

// A large history can win by chance. Under a uniformly random ranking,
// how many draws would give a 50% chance of seeing a recent message?
export function medianFirstRecent(prior: number, recent: number) {
  if (!Number.isSafeInteger(prior) || prior < 0 || !Number.isSafeInteger(recent) || recent < 1) {
    throw Error("Invalid source sizes")
  }
  let none = 1, k = 0
  while (none > 0.5) {
    none *= (prior - k) / (prior + recent - k)
    k++
  }
  return k
}

// Score a routing heuristic in isolation: the winning message's location
// chooses the source. Missing keyword matches leave visible context first.
export function location(order: Ranking, split: number, recent: number) {
  if (!order.vector.length || !order.balanced.length || !order.hybrid.length) throw Error("Empty ranking")
  const keyword = !!order.keyword.length && order.keyword[0] < split
  const vector = order.vector[0] < split
  const outside = (k: number) => order.hybrid.length >= k && order.hybrid.slice(0, k).every(id => id < split)
  return {
    keyword, vector, balanced: order.balanced[0] < split, hybrid: outside(1), agree: keyword && vector,
    top2: outside(2), top5: outside(5), median: outside(medianFirstRecent(split, recent)),
  }
}

type Step = ReturnType<typeof sources> & { queries: string[]; types: string[]; visibleMessages: Message[]; span: Span }

export function assess(step: Pick<Step, "types" | "prior" | "span">, choices: Decision[], returned: Positions[]) {
  const pair = paired(step.types, choices)
  if (returned.length && returned.length !== choices.length) throw Error("Incomplete pair of rankings")
  // A positional control: take the last five prior messages without even
  // seeing the question. Short distances to the split can inflate overlap.
  const n = step.prior.length
  const latest5 = Array.from({ length: Math.min(n, 5) }, (_, i) => n - 1 - i)
  pair.spans = spanMatches(step.span, n, { latest5, ...returned[step.types.indexOf("B")] })
  return pair
}

// Dataset order puts the recent question first. Order by a digest of the
// question alone, then join each decision back to its label for scoring.
export function questionOrder<T extends { question: string }>(questions: T[]) {
  const key = (q: T) => createHash("sha256").update(q.question).digest("hex")
  return [...questions].sort((a, b) => key(a).localeCompare(key(b)))
}

async function dataset(root: string) {
  const input = await Bun.file(join(root, "msbench.jsonl")).bytes()
  if (createHash("sha256").update(input).digest("hex") !==
      "c60f37f4b85b823cbeb5b05db6db948f2c971a8785bcd359cb3064e8e9e53fe1") throw Error("Expected the pinned MSBench questions")
  const questions: Question[] = new TextDecoder().decode(input).trim().split("\n").map(line => JSON.parse(line))
  const seen = new Set<string>()
  const files = createHash("sha256")
  const scenes: Step[][] = []
  for (const id of [...new Set(questions.map(q => q.scene_id))].sort()) {
    const bytes = await Bun.file(join(root, "scenes", id + ".json")).bytes()
    files.update(bytes)
    const scene: Scene = JSON.parse(new TextDecoder().decode(bytes))
    if (scene.scene_id !== id || scene.checkpoints.length !== 10) throw Error("Invalid scene")
    const steps: Step[] = []
    let previous: Message[] = []
    for (const checkpoint of scene.checkpoints) {
      const qs = questionOrder(questions.filter(q => q.scene_id === id && q.checkpoint_id === checkpoint.checkpoint_id))
      const data = sources(checkpoint, previous)
      previous = checkpoint.memory_corpus
      for (const q of qs) seen.add(q.question_id)
      steps.push({ ...data, queries: qs.map(q => q.question), types: qs.map(q => q.eval_type),
        visibleMessages: checkpoint.short_context, span: checkpoint.evidence_span })
    }
    scenes.push(steps)
  }
  if (seen.size !== 900 || scenes.length !== 45 || files.digest("hex") !==
      "4e074318d6b742d106e9a9ed5af2c08efd280eccdccac0528098b997d80b5541") throw Error("Expected the pinned MSBench scenes")
  return scenes
}

// This measures when suggestions fire. An agent still decides whether to
// use them. Only older messages are searchable; every prompt starts fresh.
async function triggers(binary: string, encoder: string, steps: Step[], weights?: string) {
  const pairs: Pair[] = []
  await withIndex(binary, encoder, (dir, i) => {
    const start = i ? steps[i - 1].prior.length : 0
    const appended = steps[i].prior.slice(start)
    return { ...notes(dir, appended.map((text, j) => [String(start + j), text]), start), weights }
  }, async (lookup, i) => {
    const step = steps[i]
    const choices: Decision[] = []
    const returned: Positions[] = []
    const ids = (docs: { source: string }[]) => docs.map(d => {
      const id = Number(d.source)
      if (!Number.isSafeInteger(id) || id < 0 || id >= step.prior.length || String(id) !== d.source) {
        throw Error("Unexpected message position")
      }
      return id
    })
    for (const query of step.queries) {
      const result = await candidates(lookup, query)
      const row = { query, result, kind: "history", answer: "" }
      const selected = await suggest(row, {}, step.visibleMessages)
      const unique = await suggest(row, { deduplicate: true }, step.visibleMessages)
      // Offline control: could the question be better supported by a visible
      // message than by the suggested passages? Use the full 16-message window.
      const overlap = !!selected.length && chooseSource(query, selected.map(d => d.text), step.visible).message
      choices.push({ suggestion: !!selected.length, deduplicate: !!unique.length, overlap })
      returned.push({ candidates: ids(result.hits), suggestion: ids(selected), deduplicate: ids(unique),
        overlap: overlap ? ids(selected) : [] })
    }
    pairs.push(assess(step, choices, returned))
  }, steps.length)
  return pairs
}

if (import.meta.main) {
  const [root, mode, binary, encoder, weights] = Bun.argv.slice(2)
  if (!root || !(Bun.argv.length === 3 || (Bun.argv.length === 6 && mode === "rank") ||
      (mode === "suggest" && [6, 7].includes(Bun.argv.length)))) {
    throw Error("Usage: bun bench/msbench.ts /path/to/MSBench [rank /path/to/capture ENCODER | suggest /path/to/harkback ENCODER [L:V]]")
  }
  const items: Pair[] = []
  for (const steps of await dataset(root)) {
    if (mode === "suggest") {
      try {
        items.push(...await triggers(binary, encoder, steps, weights))
      } catch (cause) {
        throw Error(`Suggestion run failed after ${items.length} complete checkpoints`, { cause })
      }
      continue
    }
    const orders = mode === "rank" ? await rank(binary, encoder,
      steps.map(s => ({ documents: s.appended, queries: s.queries }))) : []
    for (const step of steps) {
      const returned: Positions[] = []
      const choices = step.queries.map(q => {
        if (mode !== "rank") return chooseSource(q, step.prior, step.visible)
        const order = orders.shift()!
        const positions: Positions = {}
        for (const [name, ids] of Object.entries(order)) {
          for (const k of [1, 5]) positions[`${name}@${k}`] = ids.slice(0, k)
        }
        returned.push(positions)
        return location(order, step.prior.length, step.visible.length)
      })
      items.push(assess(step, choices, returned))
    }
  }
  console.log(JSON.stringify(scorePairs(items), null, 2))
}
