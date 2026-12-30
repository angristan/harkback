import { createHash } from "node:crypto"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { opencode, withIndex, type Lookup, type Session } from "./capture"
import { coverage, explorationCoverage, originals, type EvidenceHit } from "./evidence"
import { followups, readLog, type ReadLog } from "./followups"
import { examples, longMemEval, ndcg, retrievalFold } from "./longmemeval"
import { firstQuestion, locomo, parallelDialogs } from "./locomo-data"
import { translatedQuestions } from "./translations"
import { LookupError, readArgs } from "../plugin/lookup"
import type { Hit as SearchHit } from "../plugin/recall"

type Passage = { parts: readonly { message_id: string; role: string }[] }
type Hit = {
  passage: Passage
  other_passage?: Passage
  before?: Passage[]
  after?: Passage[]
  second_match?: { passage: Passage }
  earlier_user?: Passage
}

type CitedHit = Pick<SearchHit, "library" | "source"> & { earlier_user?: SearchHit["passage"] }

// A label match alone cannot show whether the agent can recover the user's
// words. Check the returned byte range and follow the real contextual read.
export async function verifyReads(lookup: Lookup, hits: CitedHit[], sessions: Session[]) {
  let verified = 0, pages = 0, partial = 0
  for (const { library, source, earlier_user: fragment } of hits) {
    if (!fragment) continue
    const [{ message_id: context, start, end, role }] = fragment.parts
    const message = sessions.find(s => s.id === source)?.messages.find(m => m.id === context)
    if (!message?.user || role !== "user" || fragment.parts.length !== 1) throw Error("Invalid user citation")
    const bytes = Buffer.from(message.text)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length ||
        !bytes.subarray(start, end).equals(Buffer.from(fragment.text))) throw Error("Invalid citation offsets")
    let cursor: string | undefined
    let text = ""
    const seen = new Set<string>()
    do {
      const page = await lookup("read", readArgs({ library, source, context, cursor }))
      if (page.library !== library || page.source !== source || !page.messages.length ||
          (!cursor && page.messages[0].id !== context)) throw Error("Unexpected contextual read")
      for (const part of page.messages) {
        if (part.id !== context) continue
        if (part.role !== "user" || part.start !== Buffer.byteLength(text)) throw Error("Invalid continuation")
        text += part.text
      }
      pages++
      cursor = page.next
      if (cursor && seen.has(cursor)) throw Error("Repeated cursor")
      if (cursor) seen.add(cursor)
    } while (cursor)
    if (text !== message.text) throw Error("Incomplete original user message")
    verified++
    if (start || end !== bytes.length) partial++
  }
  return { verified, pages, partial }
}

// Compare the full ordered response outside earlier_user, including
// scores, alternates and neighbors. Keep the digest inside this process.
export function primaryDigest(hits: Hit[]) {
  return createHash("sha256").update(JSON.stringify(hits, (key, value) =>
    key === "earlier_user" ? undefined : value)).digest("hex")
}

export function manualEvidence(hits: Hit[], gold: string[], users = new Set<string>()) {
  const primary = new Set<string>()
  const extra = new Set<string>()
  let bytes = 0
  for (const hit of hits) {
    for (const passage of [hit.passage, hit.other_passage, hit.second_match?.passage,
      ...(hit.before ?? []), ...(hit.after ?? [])]) {
      for (const part of passage?.parts ?? []) primary.add(part.message_id)
    }
    const earlier = hit.earlier_user
    if (!earlier) continue
    if (earlier.parts.length !== 1 || earlier.parts[0].role !== "user") throw Error("Invalid earlier evidence")
    extra.add(earlier.parts[0].message_id)
    bytes += Buffer.byteLength(JSON.stringify(hit)) - Buffer.byteLength(JSON.stringify({ ...hit, earlier_user: undefined }))
  }
  const combined = new Set([...primary, ...extra])
  const user = gold.filter(id => users.has(id))
  return {
    userEvidence: Number(user.length > 0),
    userPrimary: Number(user.some(id => primary.has(id))), userEnriched: Number(user.some(id => combined.has(id))),
    primary: Number(gold.some(id => primary.has(id))), enriched: Number(gold.some(id => combined.has(id))),
    complete: Number(gold.every(id => primary.has(id))), enrichedComplete: Number(gold.every(id => combined.has(id))),
    fragments: extra.size, labeled: [...extra].filter(id => gold.includes(id)).length, bytes,
  }
}

const lexical = ["find", "explore-all"] as const
const commands = ["find", "find-hybrid", "explore-all", "explore-hybrid"] as const
type Command = typeof commands[number]
type Measure = "primary" | "enriched" | "enrichedComplete" | "wholeAll" | "combinedWholeAll"
  | "sourceFirst" | "sourceAny" | "sourceAll"
type Replacement = { page: string; choice?: string; sources: number; messages: number }
type Outcome = { first: boolean; digest: string; order: string; replacement?: Replacement } & Record<Measure, number>
type Run = {
  binary: string
  reads: { search: ReadLog; explore: ReadLog; combined: ReadLog }
  totals: Record<string, Record<string, number>>
  byType: Record<string, Record<string, Record<string, number>>>
  outcomes: Record<string, Outcome[]>
  times: Record<string, number[]>
}

// Compare the same questions in dataset order. Recovered means the broader
// command returned evidence on a question lost from the ordinary search.
export function changes(before: number[], after: number[], explore?: number[], sizes?: number[]) {
  if (before.length !== after.length || (explore && after.length !== explore.length)) throw Error("Unpaired replay")
  let gains = 0, losses = 0, recovered = 0
  for (const [i, hit] of before.entries()) {
    if (after[i] > hit) gains++
    if (after[i] < hit) {
      losses++
      if (explore) recovered += explore[i]
    }
  }
  const counts = { gains, losses, ...explore && { recovered } }
  if (!sizes) return counts
  // Many questions share a history. Report each history's net change
  // so a large gain on one conversation can't hide losses on the rest.
  let start = 0
  const byHistory = sizes.map(n => {
    const end = start + n
    let net = 0
    while (start < end) {
      net += after[start] - before[start]
      start++
    }
    return net
  })
  if (start !== before.length) throw Error("Unpaired histories")
  return { ...counts, byHistory }
}

type Question = { question: string; evidence: string[]; original?: string; distinctKey?: string }
type History = { sessions: Session[]; questions: Question[]; category?: string }

export async function dialogs(path: string, prompts?: string, histories?: string): Promise<History[]> {
  const data = await locomo(path)
  const input = histories ? await parallelDialogs(histories, data) : data.slice(2)
  const labels = prompts ? await parallelDialogs(prompts, data) : data.slice(2)
  return input.map(({ conversation }, i) => {
    const { qa } = labels[i]
    const ids = new Set<string>()
    const sessions = Object.entries(conversation).flatMap(([id, turns]) => {
      if (!Array.isArray(turns)) return []
      const messages = turns.map(t => {
        if (ids.has(t.dia_id) || (t.speaker !== conversation.speaker_a && t.speaker !== conversation.speaker_b)) {
          throw Error("Invalid dialog")
        }
        ids.add(t.dia_id)
        return { id: t.dia_id, user: t.speaker === conversation.speaker_a, text: t.text }
      })
      return [{ id, title: "", messages }]
    })
    // Deduplicate by the original wording so a translation cannot split
    // or merge votes in the distinct-question sensitivity analysis.
    const questions = qa.flatMap((q, j) => q.category !== 5 && q.evidence.length && q.evidence.every(id => ids.has(id))
      ? [{ question: q.question, evidence: q.evidence, original: data[i + 2].qa[j].question }] : [])
    return { sessions, questions }
  })
}

// LoCoMo reuses session and message IDs. To search across histories,
// qualify the IDs and labels together, leaving all indexed text alone.
export function pool(histories: History[]): History {
  const sessions: Session[] = [], questions: Question[] = []
  for (const [i, history] of histories.entries()) {
    const key = (id: string) => `${i}:${id}`
    for (const s of history.sessions) {
      sessions.push({ ...s, id: key(s.id), messages: s.messages.map(m => ({ ...m, id: key(m.id) })) })
    }
    for (const q of history.questions) {
      // The same wording in another history can have different evidence.
      questions.push({ ...q, evidence: q.evidence.map(key), distinctKey: key(q.original ?? q.question) })
    }
  }
  return { sessions, questions }
}

// Index both sides. By default use the same user labels as the user-only
// ranker. The separate all-roles check includes assistant-only questions.
// In either case IDs encode positions, never labels.
export function conversation(row: Parameters<typeof examples>[0], allRoles = false, original?: string): History[] {
  if (row.question_id.includes("_abs")) return []
  const { labels } = examples(row, "turn")
  if (!allRoles && !labels.length) return []
  const users: string[] = [], evidence: string[] = []
  const sessions = row.haystack_sessions.map((turns, i) => ({
    id: String(i), title: "",
    messages: turns.map(({ role, content, has_answer }, j) => {
      if (role !== "user" && role !== "assistant") throw Error("Unexpected role")
      const id = `${i}-${j}`
      if (role === "user") users.push(id)
      if (allRoles) {
        const answer = row.haystack_session_ids[i].includes("answer")
        if (answer ? typeof has_answer !== "boolean" : has_answer) throw Error("Inconsistent retrieval labels")
        if (has_answer) evidence.push(id)
      }
      return { id, user: role === "user", text: content }
    }),
  }))
  if (!allRoles) evidence.push(...labels.map(i => users[i]))
  if (!evidence.length) return []
  return [{ sessions, category: row.question_type, questions: [{ question: row.question, evidence, ...original && { original } }] }]
}

function run(binary: string): Run {
  const reads = { search: readLog(), explore: readLog(), combined: readLog() }
  return { binary, reads, totals: {}, byType: {}, outcomes: {}, times: {} }
}

export function sourceEvidence(hits: { source: string }[], gold: string[], sources: Map<string, string>) {
  const target = new Set<string>()
  for (const id of gold) {
    const source = sources.get(id)
    if (!source) throw Error("Missing source label")
    target.add(source)
  }
  if (!target.size) throw Error("Empty label set")
  const order = hits.map(h => h.source)
  const returned = new Set(order)
  if (returned.size !== order.length) throw Error("Duplicate source in replay")
  return {
    sourceFirst: Number(target.has(hits[0]?.source)),
    sourceAny: Number(hits.some(h => target.has(h.source))),
    sourceAll: Number([...target].every(id => returned.has(id))),
    sourceNdcgAt5: ndcg(order, [...target], 5),
  }
}

type Positioned = Hit & { library: string; source: string }

// Measure the extra JSON even on pages where the client keeps every hit.
// Count UTF-8 bytes after reserialization, excluding transport framing.
export function pageBytes(hits: Positioned[], reserve?: Positioned) {
  const hitsBytes = Buffer.byteLength(JSON.stringify({ hits }))
  const reserveBytes = reserve ? Buffer.byteLength(JSON.stringify({ hits, reserve })) - hitsBytes : 0
  return { hitsBytes, reserveBytes }
}

function checkReserve(hits: Positioned[], reserve?: Positioned) {
  if (reserve && hits.some(h => h.library === reserve.library && h.source === reserve.source)) throw Error("Duplicate reserve")
}

// A fresh chat has no result to hide. Score all the evidence the reader
// could request without adding the reserve to the ranked page.
export function expandedEvidence(hits: Positioned[], reserve: Positioned | undefined, gold: string[], sources: Map<string, string>) {
  checkReserve(hits, reserve)
  const page = reserve ? [...hits, reserve] : hits
  const { sourceAny, sourceAll } = sourceEvidence(page, gold, sources)
  const { enriched, enrichedComplete } = manualEvidence(page, gold)
  return {
    reserveOffered: Number(!!reserve), expandedSourceAny: sourceAny, expandedSourceAll: sourceAll,
    expandedMessageAny: enriched, expandedMessageAll: enrichedComplete,
  }
}

// Simulate a client hiding one unrelated source. Never feed labels to
// the ranker or count a reserve as part of the unfiltered top five.
export function filteredEvidence(hits: Positioned[], reserve: Positioned | undefined, gold: string[], sources: Map<string, string>) {
  checkReserve(hits, reserve)
  const targets = new Set(gold.map(id => sources.get(id)))
  const hidden = hits.find(h => !targets.has(h.source))
  if (!hidden) return { filterable: 0 } as const
  const kept = hits.filter(h => h.source !== hidden.source)
  const fill = reserve && reserve.source !== hidden.source
  const page = fill ? [...kept, reserve] : kept
  return {
    filterable: 1 as const, filled: Number(!!fill),
    filteredSources: sourceEvidence(kept, gold, sources).sourceAll,
    filledSources: sourceEvidence(page, gold, sources).sourceAll,
    filteredMessages: manualEvidence(kept, gold).enrichedComplete,
    filledMessages: manualEvidence(page, gold).enrichedComplete,
  }
}

// Compare the extra slot only when the original page, citations included,
// is identical. A change to a ranked hit belongs in the primary metrics.
export function replacementChanges(before: (Replacement | undefined)[], after: (Replacement | undefined)[]) {
  if (before.length !== after.length) throw Error("Unpaired replacements")
  const delta = { comparable: 0, changedChoice: 0, sources: { gains: 0, losses: 0 }, messages: { gains: 0, losses: 0 } }
  for (const [i, a] of before.entries()) {
    const b = after[i]
    if (!a || !b || a.page !== b.page) continue
    delta.comparable++
    if (a.choice !== b.choice) delta.changedChoice++
    for (const k of ["sources", "messages"] as const) {
      if (a[k] < b[k]) delta[k].gains++
      if (a[k] > b[k]) delta[k].losses++
    }
  }
  return delta
}

// A session's partition is independent of its text, labels and position
// in this run. Change the seed to test sensitivity to the assignment.
export function partition(sessions: Session[], count: number, seed = "a") {
  if (!Number.isInteger(count) || count < 1 || count > 32) throw Error("Expected 1–32 collections")
  const groups = Array.from({ length: count }, () => [] as Session[])
  for (const s of sessions) {
    const id = createHash("sha256").update(`${seed}/${s.id}`).digest().readUInt32LE(0)
    groups[id % count].push(s)
  }
  return groups
}

// A local rank can give very different matches identical scores. Count
// only ties at the top of the returned page across two collections.
export function tiedLeaders(hits: { library: string; score: number }[]) {
  const [a, b] = hits
  if (!b) return false
  if (!Number.isFinite(a.score) || !Number.isFinite(b.score)) throw Error("Missing hybrid score")
  return a.library !== b.library && a.score === b.score
}

export function indexes(root: string, sessions: Session[], count: number, seed?: string) {
  if (count === 1) return [opencode(root, sessions)]
  return partition(sessions, count, seed).flatMap((group, i) => {
    if (!group.length) return []
    const name = `c${i}`, dir = join(root, name)
    mkdirSync(dir)
    return [{ ...opencode(dir, group), name }]
  })
}

type Options = {
  encoder?: string; weights?: string; baseline?: string; compareOriginal?: boolean; verify?: boolean
  followups?: boolean
  partitions: number; seed?: string
}

async function replay(binary: string, data: History[], options: Options) {
  const { baseline, compareOriginal, encoder, verify, weights, partitions } = options
  const before = compareOriginal ? run(binary) : baseline ? run(baseline) : undefined
  const after = run(binary)
  const indexed: Record<number, number> = {}
  for (const [i, { sessions, questions, category }] of data.entries()) {
    const messages = originals(sessions)
    const users = new Set([...messages].filter(([, m]) => m.user).map(([id]) => id))
    const sources = new Map([...messages].map(([id, m]) => [id, m.source]))
    // Alternate versions (or question languages) on the same index.
    const runs = before ? (i % 2 ? [after, before] : [before, after]) : [after]
    let collections: ReturnType<typeof indexes> | undefined
    const prepare = (root: string) => {
      if (!collections) {
        collections = indexes(root, sessions, partitions, options.seed)
        indexed[collections.length] = (indexed[collections.length] ?? 0) + questions.length
      }
      return { collections, weights }
    }
    await withIndex(step => runs[step].binary, encoder, prepare, async (lookup, step) => {
      const { totals, byType, outcomes, times, reads: actions } = runs[step]
      const measure = options.followups && followups(lookup, messages)
      const seen = new Set<string>()
      for (const { question, evidence, original, distinctKey } of questions) {
        const first = firstQuestion(seen, distinctKey ?? original ?? question)
        const prompt = compareOriginal && runs[step] === before ? original : question
        if (!prompt) throw Error("Missing paired question")
        const searches = new Map<boolean, EvidenceHit[]>()
        for (const command of encoder ? commands : lexical) {
          const counts = totals[command] ??= { n: 0, distinct: 0, rejected: 0 }
          counts.n++
          if (first) counts.distinct++
          const hybrid = command.endsWith("-hybrid")
          const multiple = hybrid && collections && collections.length > 1
          let result: (EvidenceHit & { score: number })[]
          let reserve: EvidenceHit | undefined
          try {
            const start = performance.now()
            const page = await lookup(command, [prompt])
            result = page.hits
            reserve = page.reserve
            const samples = times[command] ??= []
            samples.push(performance.now() - start)
            const { hitsBytes, reserveBytes } = pageBytes(result, reserve)
            counts.hitsBytes = (counts.hitsBytes ?? 0) + hitsBytes
            counts.maxHitsBytes = Math.max(counts.maxHitsBytes ?? 0, hitsBytes)
            if (multiple) counts.reserveBytes = (counts.reserveBytes ?? 0) + reserveBytes
          } catch (error) {
            // Count rejected queries as misses. Abort on infrastructure errors.
            if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
            counts.rejected++
            result = []
          }
          const order = JSON.stringify(result.map(h => [h.library, h.source]))
          let replacement: Replacement | undefined
          const scored = coverage(messages, result, evidence)
          const expanded = reserve ? coverage(messages, [...result, reserve], evidence) : scored
          // Use the full denominator even if a small history only filled
          // one partition or the query was rejected.
          if (command === "explore-hybrid" && partitions > 1) {
            const extra = expandedEvidence(result, reserve, evidence, sources)
            for (const [k, n] of Object.entries(extra)) counts[k] = (counts[k] ?? 0) + n
            counts.expandedWholeAll = (counts.expandedWholeAll ?? 0) + expanded.wholeAll
          }
          if (multiple) {
            counts.tiedLeaders = (counts.tiedLeaders ?? 0) + Number(tiedLeaders(result))
            const filtered = filteredEvidence(result, reserve, evidence, sources)
            for (const [k, n] of Object.entries(filtered)) counts[k] = (counts[k] ?? 0) + n
            if (filtered.filterable) {
              replacement = {
                page: createHash("sha256").update(JSON.stringify(result)).digest("hex"),
                choice: filtered.filled && reserve ? JSON.stringify([reserve.library, reserve.source]) : undefined,
                sources: filtered.filledSources, messages: filtered.filledMessages,
              }
            }
            if (verify && reserve) {
              const reads = await verifyReads(lookup, [reserve], sessions)
              counts.reserveVerified = (counts.reserveVerified ?? 0) + reads.verified
              counts.reservePages = (counts.reservePages ?? 0) + reads.pages
            }
          }
          let followup: ReturnType<typeof explorationCoverage> | undefined
          if (command.startsWith("find")) searches.set(hybrid, result)
          else {
            const search = searches.get(hybrid)
            if (!search) throw Error("Missing first page")
            followup = explorationCoverage(messages, search, result, evidence)
            if (measure && hybrid) {
              await measure(actions.search, search, evidence)
              await measure(actions.explore, result, evidence)
              await measure(actions.combined, result, evidence, search)
            }
          }
          const scores = {
            ...manualEvidence(result, evidence, users), ...sourceEvidence(result, evidence, sources),
            ...scored, ...followup,
          }
          if (scores.enrichedComplete !== Number(scores.visible === scores.targets) || scores.enrichedComplete > scores.sourceAll) {
            throw Error("Inconsistent evidence coverage")
          }
          if (verify) {
            const reads = await verifyReads(lookup, result, sessions)
            for (const [k, n] of Object.entries(reads)) counts[k] = (counts[k] ?? 0) + n
          }
          if (first) {
            for (const [name, count] of Object.entries({
              distinctPrimary: scores.primary, distinctComplete: scores.complete,
              distinctEnriched: scores.enriched, distinctEnrichedComplete: scores.enrichedComplete,
            })) counts[name] = (counts[name] ?? 0) + count
          }
          const rows = outcomes[command] ??= []
          rows.push({ ...scores, combinedWholeAll: followup?.combinedWholeAll ?? scored.wholeAll,
            first, order, digest: primaryDigest(result), replacement })
          const group = category ? ((byType[command] ??= {})[category] ??= { n: 0 }) : undefined
          if (group) group.n++
          for (const [name, count] of Object.entries(scores)) {
            counts[name] = (counts[name] ?? 0) + count
            if (group) group[name] = (group[name] ?? 0) + count
          }
        }
      }
    }, runs.length)
  }
  if (before) summarizeRun(before)
  summarizeRun(after)
  return { before, after, indexed }
}

export function summarizeRun({ totals, byType, times }: Pick<Run, "totals" | "byType" | "times">) {
  // Include rejections as zero even when a command has no timing samples.
  for (const group of [totals, ...Object.values(byType)]) {
    for (const counts of Object.values(group)) counts.sourceNdcgAt5 /= counts.n
  }
  for (const [command, samples] of Object.entries(times)) {
    samples.sort((a, b) => a - b)
    for (const p of [50, 95]) totals[command][`p${p}Ms`] = samples[Math.ceil(samples.length * p / 100) - 1]
  }
}

// Reading after search is an alternative to exploration. Reading after
// exploration adds to the page already open. Keep both denominators clear.
export function summarizeReads(reads: Run["reads"], search: Pick<Outcome, "wholeAll">[],
  explore: Pick<Outcome, "wholeAll" | "combinedWholeAll">[], sizes?: number[]) {
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
  function summary({ actions: log, ...ceilings }: ReadLog, page: number[], reference: "wholeAll" | "combinedWholeAll") {
    const before = explore.map(row => row[reference])
    const actions = Object.fromEntries(Object.entries(log).map(([name, { wholeAll, reads, bytes, addedLabelBytes }]) => {
      if (bytes.length !== page.length) throw Error("Unpaired read costs")
      if (changes(page, wholeAll).losses) throw Error("Read lost evidence")
      const p95Bytes = bytes.toSorted((a, b) => a - b)[Math.ceil(bytes.length * 0.95) - 1]
      return [name, {
        wholeAll: sum(wholeAll), added: sum(wholeAll) - sum(page), addedLabelBytes, reads, bytes: sum(bytes), p95Bytes,
        ...changes(before, wholeAll, undefined, sizes),
      }]
    }))
    return { reference, referenceCount: sum(before), ...ceilings, actions }
  }
  return {
    search: summary(reads.search, search.map(r => r.wholeAll), "combinedWholeAll"),
    explore: summary(reads.explore, explore.map(r => r.wholeAll), "wholeAll"),
    combined: summary(reads.combined, explore.map(r => r.combinedWholeAll), "combinedWholeAll"),
  }
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true,
    options: { encoder: { type: "string" }, baseline: { type: "string" }, "verify-reads": { type: "boolean" },
      followups: { type: "boolean" },
      questions: { type: "string" }, histories: { type: "string" }, weights: { type: "string" }, original: { type: "boolean" },
      "compare-original": { type: "boolean" }, "all-roles": { type: "boolean" }, pool: { type: "boolean" },
      collections: { type: "string" }, "partition-seed": { type: "string" }, fold: { type: "string" } },
  })
  const { encoder, baseline, questions, histories, weights } = values
  const compareOriginal = values["compare-original"]
  const partitions = Number(values.collections ?? "1")
  const seed = values["partition-seed"]
  const [binary, dataset, path] = positionals
  if (values["all-roles"] && values.fold !== undefined) throw Error("--fold is limited to user labels; omit --all-roles")
  if (positionals.length !== 3 || (dataset !== "locomo" && dataset !== "longmemeval") || baseline === "" ||
      questions === "" || histories === "" || ((histories || values.pool) && dataset !== "locomo") ||
      weights === "" || ((weights || values.followups) && !encoder) ||
      !Number.isInteger(partitions) || partitions < 1 || partitions > 32 ||
      (seed !== undefined && (!seed.trim() || partitions === 1)) ||
      (compareOriginal && (!questions || baseline || values.original)) ||
      (values.original && (!questions || dataset !== "longmemeval")) ||
      ((values["all-roles"] || values.fold !== undefined) && dataset !== "longmemeval")) {
    throw Error("Usage: bun bench/earlier.ts /path/to/harkback locomo|longmemeval DATA [--fold dev|test|test-unseen] [--questions FILE [--original | --compare-original]] [--histories FILE] [--pool] [--all-roles] [--collections N [--partition-seed SEED]] [--encoder ENCODER] [--weights L:V] [--baseline CLI] [--verify-reads] [--followups]")
  }
  let data: History[]
  if (dataset === "locomo") data = await dialogs(path, questions, histories)
  else {
    const original = await longMemEval(path)
    const rows = questions ? await translatedQuestions(original, questions, values.original) : original
    const prompts = new Map(original.map(r => [r.question_id, r.question]))
    data = retrievalFold(original, rows, values.fold)
      .flatMap(row => conversation(row, values["all-roles"], prompts.get(row.question_id)))
  }
  if (!data.some(d => d.questions.length)) throw Error("No eligible questions to replay")
  const { before, after, indexed } = await replay(binary, values.pool ? [pool(data)] : data, {
    baseline, encoder, weights, compareOriginal, verify: values["verify-reads"], followups: values.followups, partitions, seed,
  })
  const sizes = dataset === "locomo" ? data.map(d => d.questions.length) : undefined
  const reads = (run: Run) => summarizeReads(run.reads, run.outcomes["find-hybrid"], run.outcomes["explore-hybrid"], sizes)
  const replacements = (baseline: Run, command: Command) => {
    const rows = (run: Run) => run.outcomes[command].map(r => r.replacement)
    return replacementChanges(rows(baseline), rows(after))
  }
  const compare = (find: Command, explore?: Command) => {
    if (!before) return
    const compareField = (field: Measure, unique = false) => {
      const values = (run: Run, command: Command) => run.outcomes[command]
        .filter(row => !unique || row.first).map(row => row[field])
      return changes(values(before, find), values(after, find), explore && values(after, explore), unique ? undefined : sizes)
    }
    return {
      sourceFirst: compareField("sourceFirst"), sourceAny: compareField("sourceAny"), sourceAll: compareField("sourceAll"),
      any: compareField("enriched"), all: compareField("enrichedComplete"), primary: compareField("primary"),
      whole: compareField("wholeAll"),
      ...!explore && { combinedWholeAll: compareField("combinedWholeAll") },
      distinct: { any: compareField("enriched", true), all: compareField("enrichedComplete", true) },
    }
  }
  console.log(JSON.stringify({
    fold: values.fold, allRoles: values["all-roles"], pooled: values.pool, compareOriginal, questionsByCollections: indexed,
    baseline: before?.totals, current: after.totals,
    followups: values.followups ? { baseline: before && reads(before), current: reads(after) } : undefined,
    byType: dataset === "longmemeval" ? { baseline: before?.byType, current: after.byType } : undefined,
    changedPrimary: before && Object.fromEntries((encoder ? commands : lexical).map(command => [
      command, before.outcomes[command].filter((r, i) => r.digest !== after.outcomes[command][i].digest).length,
    ])),
    changedSources: before && Object.fromEntries((encoder ? commands : lexical).map(command => [
      command, before.outcomes[command].filter((r, i) => r.order !== after.outcomes[command][i].order).length,
    ])),
    keyword: compare("find", "explore-all"), hybrid: encoder ? compare("find-hybrid", "explore-hybrid") : undefined,
    explore: before && {
      keyword: compare("explore-all"),
      hybrid: encoder ? compare("explore-hybrid") : undefined,
    },
    replacements: before && encoder && partitions > 1
      ? { find: replacements(before, "find-hybrid"), explore: replacements(before, "explore-hybrid") } : undefined,
  }, null, 2))
}
