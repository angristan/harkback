import { expect, test } from "bun:test"
import { annotation, asOf, occurrences } from "../bench/answer-data"
import { comparison, measure, report, summarize, visibility, type Capture } from "../bench/answers"
import { originals, visibleRanges, type EvidenceHit } from "../bench/evidence"
import { LookupError } from "../plugin/lookup"

const session = { id: "s", title: "", messages: [
  { id: "a", user: true, text: "é前後é" }, { id: "b", user: false, text: "ééé" },
] }
const originalsByID = originals([session])
const first = { ordinal: 0, text: "é", parts: [{ message_id: "a", role: "user", start: 0, end: 2, continues: true }] }
const last = { ordinal: 1, text: "後é", parts: [{ message_id: "a", role: "user", start: 5, end: 10 }] }
const hit: EvidenceHit = { library: "lib", source: "s", passage: last, earlier_user: first }
const target = { id: "a", start: 0, end: 10 }
const probe = { index: 4, question: "q", category: "4", answer: "é前後é", sources: ["s"], spans: [target] }
const snapshot = { history: 3, sessions: [session], probes: [probe] }
const page = { library: "lib", source: "s", messages: session.messages.map(({ id, user, text }) =>
  ({ id, text, role: user ? "user" : "assistant", start: 0, end: Buffer.byteLength(text) })) }

test("visible spans merge adjacent and nested fragments without filling a gap or mutating a hit", () => {
  const a = visibleRanges(originalsByID, [hit, hit])
  expect(a.ranges.get("a")).toEqual([{ start: 0, end: 2 }, { start: 5, end: 10 }])
  expect(a).toMatchObject({ unique: 7, repeated: 7 })
  expect(visibility([target], a, false)).toEqual({ visible: false, partial: true })
  expect(visibility([{ id: "a", start: 2, end: 5 }], a, false)).toEqual({ visible: false, partial: false })
  const middle = { ordinal: 2, text: "前後", parts: [{ ...first.parts[0], start: 2, end: 8 }] }
  const b = visibleRanges(originalsByID, [hit, { ...hit, other_passage: middle }])
  expect(b.ranges.get("a")).toEqual([{ start: 0, end: 10 }])
  expect(b).toMatchObject({ unique: 10, repeated: 10 })
  expect(first.parts[0].end).toBe(2)
  const other = { id: "b", start: 0, end: 2 }
  expect(visibility([target, other], b, true)).toEqual({ visible: false, partial: true })
  expect(visibility([target, other], b, false)).toEqual({ visible: true, partial: false })
  expect(visibility([], b, true)).toEqual({ visible: false, partial: false })
})

test("exact UTF-8 references can overlap but cannot cross messages or case-fold", () => {
  expect(occurrences([session], "éé")).toEqual([{ id: "b", start: 0, end: 4 }, { id: "b", start: 2, end: 6 }])
  expect(occurrences([session], "É")).toEqual([])
  expect(occurrences([session], "後éé")).toEqual([])
  expect(() => occurrences([session], "")).toThrow("Empty reference")
})

test("inclusive token indices and speaker answers count bytes in the original prefixed utterance", () => {
  const turn = { uid: 3, speakers: ["李", "Ré"], utterance: "¡ sí !" }
  const a = { utterance_id: 3, is_speaker: false, inner_start: 1, inner_end: 2, answer_text: "sí !" }
  const bytes = Buffer.from("李, Ré: ¡ sí !")
  const { start, end } = annotation(turn, a)
  expect(bytes.toString("utf8", start, end)).toBe(a.answer_text)
  expect(annotation(turn, { ...a, is_speaker: true, answer_text: "Ré" })).toEqual({ start: 5, end: 8 })
  expect(() => annotation(turn, { ...a, utterance_id: 0 })).toThrow()
  expect(() => annotation(turn, { ...a, inner_end: 1 })).toThrow()
})

test("only sessions available at question time are searchable, even when the question order differs", () => {
  const dates = ["2025-01-01T00:00:00Z", "2025-01-02T00:00:00Z"]
  const history = {
    dialogue_id: "a", conversation: {
      session_1: [{ dia_id: "D1:1", text: "One", speaker: "user" }], session_1_date_time: dates[0],
      session_2: [{ dia_id: "D2:1", text: "Two", speaker: "assistant" }], session_2_date_time: dates[1],
    },
    qa: [1, 0, 0, 0].map(i => ({ question: "q", category: "c", question_date: dates[i],
      answer: i ? "Two" : "One", evidence: [`D${i + 1}`] })),
  }
  const other = structuredClone(history)
  other.qa[2].evidence = ["D2"]
  other.qa[3].question = "?"
  const rows = asOf([history], [other])
  expect(rows.map(r => [r.sessions.length, r.probes.map(p => p.index)])).toEqual([[2, [0]], [1, [1, 3]]])
  expect(rows[1].probes[1].translation).toBe("?")
  expect(rows[0].probes[0].spans).toEqual([{ id: "D2:1", start: 0, end: 3 }])
  history.qa[2].evidence = ["D2"]
  expect(() => asOf([history], [other])).toThrow("future")
})

test("search, reading and exploration pay for their own responses and exclude the reserve", async () => {
  const run = measure(async command => command === "read" ? page : { hits: [hit], reserve: { ...hit, source: "t" } },
    snapshot, true)
  const save: Capture[] = []
  const row = await run(probe, "q", save)
  expect(row).toMatchObject({ history: 3, index: 4, all: true, search: { unique: 7, partial: true },
    start: { visible: true, unique: 16, cost: Buffer.byteLength(JSON.stringify(page)) },
    expanded: { visible: false, unique: 7, repeated: 7, cost: Buffer.byteLength(JSON.stringify({ hits: [hit] })) } })
  expect(save).toEqual([{ history: 3, index: 4, order: ["s"], search: [
    { id: "a", start: 0, end: 2 }, { id: "a", start: 5, end: 10 },
  ], expanded: save[0].search }])
  const miss = await measure(async () => { throw new LookupError("invalid_query") }, snapshot, true)(probe, "q")
  expect(summarize([row, miss])).toMatchObject({ n: 2, rejected: 1, eligible: 2, all: 1,
    search: { unique: 7, visible: 0 }, start: { visible: 1 }, expanded: { visible: 0 } })
  expect(() => summarize([{ ...row, search: row.start }])).toThrow("Lost")
})

test("the cost of a literal keyword retry includes its flag even on an empty page", async () => {
  const response = { hits: [], literal: true }
  const run = measure(async () => response, snapshot, true)
  const row = await run(probe, "q", undefined, "keyword")
  const bytes = Buffer.byteLength(JSON.stringify(response))
  expect(row).toMatchObject({ rejected: false, search: { cost: bytes }, start: { cost: 0 }, expanded: { cost: bytes } })
})

test("ranking changes, encoder failures and one-sided rejections stop the paired replay", async () => {
  const run = (code: "encoder" | "invalid_query") => measure(async command => {
    if (command === "find-hybrid") return { hits: [hit] }
    throw new LookupError(code)
  }, snapshot, true)(probe, "q")
  await expect(run("encoder")).rejects.toThrow("Encoder")
  await expect(run("invalid_query")).rejects.toThrow("Inconsistent")
  const altered = measure(async command => ({ hits: command === "find-hybrid" ? [hit] : [] }), snapshot, true)
  await expect(altered(probe, "q")).rejects.toThrow("order")
  const unknown = measure(async () => ({ hits: [{ ...hit, source: "unindexed" }] }), snapshot, true)
  await expect(unknown(probe, "q")).rejects.toThrow("Unknown ranked source")
})

test("paired reports expose only positions and outcomes, separating rejections from empty rankings", async () => {
  const sessions = [{ id: "another", title: "", messages: [{ id: "c", user: true, text: "other" }] }, session]
  const run = measure(async (command, [q]) => {
    if (command === "read") return page
    if (q === "bad") throw new LookupError("invalid_query")
    return { hits: q === "q" ? [hit] : [] }
  }, { ...snapshot, sessions }, true)
  const rows = [
    await run(probe, "q"), await run({ ...probe, index: 6 }, "bad"), await run({ ...probe, index: 7 }, "empty"),
    await run({ ...probe, index: 8, category: "Abstention, single" }, "q"),
  ]
  const { cases, ...summary } = report(rows, "en", "cases")
  expect(summary).toEqual(report(rows, "en"))
  expect(summary.abstain?.n).toBe(1)
  expect(cases).toEqual([
    { history: 3, index: 4, ranks: [2], all: true, eligible: true, search: false, start: true, expanded: false },
    { history: 3, index: 6, ranks: null, all: false, eligible: true, search: false, start: false, expanded: false },
    { history: 3, index: 7, ranks: [], all: false, eligible: true, search: false, start: false, expanded: false },
  ])
})

test("retries keep the rejected question unchanged and the reader capture empty", async () => {
  const calls: string[][] = []
  const saved: Capture[] = []
  const run = comparison(async (command, args) => {
    calls.push([command, ...args])
    if (command === "read") return page
    throw new LookupError("invalid_query")
  }, snapshot, true, { encoder: "9932", cli: async (command, args) => {
    calls.push([command, ...args])
    return { hits: [hit] }
  } })
  const question = "α: β?"
  expect(await run(probe, question, saved)).toMatchObject({
    initial: { rejected: true, all: false }, keyword: { rejected: true },
    semantic: { rejected: false, all: true, search: { visible: false }, start: { visible: true } },
  })
  expect(saved).toEqual([{ history: 3, index: 4, order: [], search: [], expanded: [] }])
  expect(calls).toEqual([
    ["find-hybrid", question], ["explore-hybrid", question], ["find", question], ["explore-all", question],
    ["find", question, "--semantic", "9932"], ["explore-all", question, "--semantic", "9932"], ["read", "lib", "s"],
  ])
})

test("a valid empty search never triggers a retry; an incomplete semantic page fails the diagnostic", async () => {
  const empty = async () => ({ hits: [] })
  const retry = { cli: empty, encoder: "9932" }
  const ok = await comparison(empty, snapshot, true, retry)(probe, "x")
  expect(ok.initial.rejected).toBe(false)
  expect(ok.semantic).toBeUndefined()
  const rejected = async () => { throw new LookupError("invalid_query") }
  await expect(comparison(rejected, snapshot, true, retry)(probe, "x")).rejects.toThrow("Incomplete semantic")
  const fail = async () => { throw new LookupError("encoder") }
  await expect(comparison(rejected, snapshot, true, { ...retry, cli: fail })(probe, "x")).rejects.toThrow("Encoder")
})

test("full baselines score accepted questions independently and preserve the hybrid capture", async () => {
  const calls: string[] = []
  const saved: Capture[] = []
  const run = comparison(async command => {
    calls.push(command)
    if (command === "read") return page
    if (command === "find" || command === "explore-all") throw new LookupError("invalid_query")
    return { hits: [hit] }
  }, snapshot, true, { on: "all", encoder: "9932", cli: async (command, args) => {
    expect(args).toEqual(["q", "--semantic", "9932"])
    calls.push("semantic " + command)
    return { hits: [{ ...hit, passage: { ...first, text: session.messages[0].text,
      parts: [{ message_id: "a", role: "user", start: 0, end: 10 }] } }] }
  } })
  expect(await run(probe, "q", saved)).toMatchObject({
    initial: { rejected: false, search: { visible: false } },
    keyword: { rejected: true, all: false },
    semantic: { rejected: false, search: { visible: true } },
  })
  expect(calls).toEqual(["find-hybrid", "explore-hybrid", "read", "find", "explore-all",
    "semantic find", "semantic explore-all"])
  expect(saved).toHaveLength(1)
  expect(saved[0].search).toEqual([{ id: "a", start: 0, end: 2 }, { id: "a", start: 5, end: 10 }])
})
