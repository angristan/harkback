import { createHash } from "node:crypto"
import { parseArgs } from "node:util"
import { opencode, withIndex, type Lookup, type Session } from "./capture"
import { examples, longMemEval } from "./longmemeval"
import { firstQuestion, locomo } from "./locomo-data"
import { LookupError, readArgs } from "../plugin/lookup"
import type { Hit as SearchHit } from "../plugin/recall"

type Passage = { parts: { message_id: string; role: string }[] }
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
type Measure = "primary" | "enriched" | "enrichedComplete"
type Outcome = { first: boolean; digest: string } & Pick<ReturnType<typeof manualEvidence>, Measure>
type Run = {
  binary: string
  totals: Record<string, Record<string, number>>
  outcomes: Record<string, Outcome[]>
  times: Record<string, number[]>
}

// Compare the same questions in dataset order. Recovered means the broader
// command returned evidence on a question lost from the ordinary search.
export function changes(before: number[], after: number[], explore: number[]) {
  if (before.length !== after.length || after.length !== explore.length) throw Error("Unpaired replay")
  let gains = 0, losses = 0, recovered = 0
  for (const [i, hit] of before.entries()) {
    if (after[i] > hit) gains++
    if (after[i] < hit) {
      losses++
      recovered += explore[i]
    }
  }
  return { gains, losses, recovered }
}

type Question = { question: string; evidence: string[] }
type History = { sessions: Session[]; questions: Question[] }

async function dialogs(path: string): Promise<History[]> {
  const data = await locomo(path)
  return data.slice(2).map(({ conversation, qa }) => {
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
    const questions = qa.filter(q => q.category !== 5 && q.evidence.length && q.evidence.every(id => ids.has(id)))
    return { sessions, questions }
  })
}

// A separate check on real user/assistant roles. Keep both sides for search,
// but evaluate only the labeled user turns. IDs encode positions, never labels.
export function conversation(row: Parameters<typeof examples>[0]): History[] {
  if (row.question_id.includes("_abs")) return []
  const { labels } = examples(row, "turn")
  if (!labels.length) return []
  const users: string[] = []
  const sessions = row.haystack_sessions.map((turns, i) => ({
    id: String(i), title: "",
    messages: turns.map(({ role, content }, j) => {
      if (role !== "user" && role !== "assistant") throw Error("Unexpected role")
      const id = `${i}-${j}`
      if (role === "user") users.push(id)
      return { id, user: role === "user", text: content }
    }),
  }))
  return [{ sessions, questions: [{ question: row.question, evidence: labels.map(i => users[i]) }] }]
}

function run(binary: string): Run {
  return { binary, totals: {}, outcomes: {}, times: {} }
}

async function replay(binary: string, baseline: string | undefined, encoder: string | undefined, data: History[], verify: boolean) {
  const before = baseline ? run(baseline) : undefined
  const after = run(binary)
  for (const [i, { sessions, questions }] of data.entries()) {
    const users = new Set(sessions.flatMap(s => s.messages.filter(m => m.user).map(m => m.id)))
    // Build the index once. Alternate which release queries it first so
    // neither version always inherits a warm filesystem or encoder.
    const runs = before ? (i % 2 ? [after, before] : [before, after]) : [after]
    let source: ReturnType<typeof opencode> | undefined
    await withIndex(step => runs[step].binary, encoder, root => source ??= opencode(root, sessions), async (lookup, step) => {
      const { totals, outcomes, times } = runs[step]
      const seen = new Set<string>()
      for (const { question, evidence } of questions) {
        const first = firstQuestion(seen, question)
        for (const command of encoder ? commands : lexical) {
          const counts = totals[command] ??= { n: 0, distinct: 0, rejected: 0 }
          counts.n++
          if (first) counts.distinct++
          let result: (Hit & CitedHit)[]
          try {
            const start = performance.now()
            result = (await lookup(command, [question])).hits
            const samples = times[command] ??= []
            samples.push(performance.now() - start)
          } catch (error) {
            // Score query syntax errors as misses. Abort on infrastructure errors.
            if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
            counts.rejected++
            result = []
          }
          const scores = manualEvidence(result, evidence, users)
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
          rows.push({ ...scores, first, digest: primaryDigest(result) })
          for (const [name, count] of Object.entries(scores)) {
            counts[name] = (counts[name] ?? 0) + count
          }
        }
      }
    }, runs.length)
  }
  for (const { times, totals } of before ? [before, after] : [after]) {
    for (const [command, samples] of Object.entries(times)) {
      samples.sort((a, b) => a - b)
      for (const p of [50, 95]) totals[command][`p${p}Ms`] = samples[Math.ceil(samples.length * p / 100) - 1]
    }
  }
  return { before, after }
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true,
    options: { encoder: { type: "string" }, baseline: { type: "string" }, "verify-reads": { type: "boolean" } },
  })
  const { encoder, baseline } = values
  const [binary, dataset, path] = positionals
  if (positionals.length !== 3 || (dataset !== "locomo" && dataset !== "longmemeval") || baseline === "") {
    throw Error("Usage: bun bench/earlier.ts /path/to/harkback locomo|longmemeval DATA [--encoder ENCODER] [--baseline CLI] [--verify-reads]")
  }
  const data = dataset === "locomo" ? await dialogs(path) : (await longMemEval(path)).flatMap(conversation)
  const { before, after } = await replay(binary, baseline, encoder, data, !!values["verify-reads"])
  const compare = (find: Command, explore: Command) => {
    if (!before) return
    const compareField = (field: Measure, unique = false) => {
      const values = (run: Run, command: Command) => run.outcomes[command]
        .filter(row => !unique || row.first).map(row => row[field])
      return changes(values(before, find), values(after, find), values(after, explore))
    }
    return {
      any: compareField("enriched"), all: compareField("enrichedComplete"), primary: compareField("primary"),
      distinct: { any: compareField("enriched", true), all: compareField("enrichedComplete", true) },
    }
  }
  console.log(JSON.stringify({
    baseline: before?.totals, current: after.totals,
    changedPrimary: before && Object.fromEntries((encoder ? commands : lexical).map(command => [
      command, before.outcomes[command].filter((r, i) => r.digest !== after.outcomes[command][i].digest).length,
    ])),
    keyword: compare("find", "explore-all"), hybrid: encoder ? compare("find-hybrid", "explore-hybrid") : undefined,
  }, null, 2))
}
