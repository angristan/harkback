import { expect, test } from "bun:test"
import { coverage, explorationCoverage, originals, type EvidenceHit } from "../bench/evidence"
import { changes, summarizeReads } from "../bench/earlier"
import { followups, readLog } from "../bench/followups"
import { retrievalFold, retrievalGroups, type Question } from "../bench/longmemeval"

const sessions = [
  { id: "s", title: "", messages: [
    { id: "u", user: true, text: "é前後" },
    { id: "a", user: false, text: "ok" },
  ] },
  { id: "t", title: "", messages: [{ id: "v", user: true, text: "later" }] },
]
const messages = originals(sessions)
const prefix = { ordinal: 0, text: "é", parts: [{ message_id: "u", role: "user", start: 0, end: 2, continues: true }] }
const suffix = { ordinal: 2, text: "後\nok", parts: [
  { message_id: "u", role: "user", start: 5, end: 8 },
  { message_id: "a", role: "assistant", start: 0, end: 2 },
] }
const hit: EvidenceHit = { library: "local", source: "s", passage: suffix, before: [prefix], other_passage: prefix }

test("full evidence requires the union of the original UTF-8 ranges, even for one label", () => {
  expect(coverage(messages, [hit], ["a", "u", "u"])).toEqual({
    targets: 2, visible: 2, whole: 1, wholeAll: 0, targetBytes: 10, coveredBytes: 7,
    sources: 1, moreThanFive: 0, presentTargets: 2,
  })
  const middle = { ordinal: 1, text: "前", parts: [{ ...prefix.parts[0], start: 2, end: 5 }] }
  expect(coverage(messages, [{ ...hit, earlier_user: middle }], ["u", "a"])).toMatchObject({
    whole: 2, wholeAll: 1, coveredBytes: 10,
  })
  const overlap = { ordinal: 1, text: "é前", parts: [{ ...prefix.parts[0], end: 5 }] }
  expect(coverage(messages, [{ ...hit, second_match: { passage: overlap } }], ["u", "v"])).toMatchObject({
    targets: 2, visible: 1, whole: 1, wholeAll: 0, targetBytes: 13, coveredBytes: 8, sources: 2, presentTargets: 1,
  })
  expect(coverage(messages, [], ["u"])).toMatchObject({ wholeAll: 0, coveredBytes: 0, visible: 0 })
})

test("a repeat search can complete the evidence across pages and repeat a passage within one hit", () => {
  const middle = { ordinal: 1, text: "前", parts: [{ ...prefix.parts[0], start: 2, end: 5 }] }
  const search = { ...hit, before: [], other_passage: undefined, earlier_user: middle }
  const explore = { ...hit, second_match: { passage: prefix } }
  const target = ["u", "a"]
  expect(coverage(messages, [search], target).wholeAll).toBe(0)
  expect(coverage(messages, [explore], target).wholeAll).toBe(0)
  const compact = { ...explore, before: [{ ordinal: 0 }], second_match: { passage: { ordinal: 0 } } }
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
  expect(explorationCoverage(messages, [search], [explore], target)).toEqual({
    combinedWholeAll: 1, combinedWhole: 2, combinedCoveredBytes: 10,
    repeatedPassages: 2, repeatedTextBytes: 4, referenceSavings: bytes(explore) - bytes(compact),
  })
  expect(explore.before).toEqual([prefix])
})

test("shared ordinals alone cannot establish duplicate evidence or matching sources", () => {
  const fragment = { ...suffix, text: "後", parts: [suffix.parts[0]] }
  const a = { ...hit, before: [], earlier_user: fragment }
  const b = { library: "local", source: "t", passage: { ordinal: 0, text: "later",
    parts: [{ message_id: "v", role: "user", start: 0, end: 5 }] } }
  expect(explorationCoverage(messages, [a, b], [a, b], ["u", "v"])).toMatchObject({
    combinedWholeAll: 0, combinedWhole: 1, repeatedPassages: 0, repeatedTextBytes: 0, referenceSavings: 0,
  })
  for (const page of [[b, a], [a], [{ ...a, library: "elsewhere" }, b]]) {
    expect(() => explorationCoverage(messages, [a, b], page, ["u"])).toThrow("source order")
  }
  expect(explorationCoverage(messages, [], [], ["u"])).toMatchObject({ combinedWholeAll: 0, referenceSavings: 0 })
})

test("first-page alternatives follow each page's own anchor and charge cached reads each time", async () => {
  const reply = { ordinal: 3, text: "ok", parts: [suffix.parts[1]] }
  const search = { ...hit, passage: reply, before: [], other_passage: undefined }
  const explore = { ...search, earlier_user: prefix }
  const user = { id: "u", role: "user", start: 0, end: 8, text: "é前後" }
  const answer = { id: "a", role: "assistant", start: 0, end: 2, text: "ok" }
  const page = { library: "local", source: "s", messages: [user, answer] }
  const empty = { ...page, messages: [] }
  const calls: string[][] = []
  const measure = followups(async (command, args) => {
    calls.push([command, ...args])
    if (args[2] === "--after") return empty
    if (args[3] === "a") return { ...page, messages: [answer] }
    return page
  }, messages)
  const log = readLog()
  for (const hits of [[search], [explore], [explore], []]) await measure(log, hits, ["u", "a"])
  expect(calls).toEqual([
    ["read", "local", "s", "--context", "a"], ["read", "local", "s", "--after", "a"],
    ["read", "local", "s"], ["read", "local", "s", "--context", "u"], ["read", "local", "s", "--after", "u"],
  ])
  expect(log.actions.context.wholeAll).toEqual([0, 1, 1, 0])
  const costs = (value: unknown) => [...Array(3).fill(Buffer.byteLength(JSON.stringify(value))), 0]
  expect(log.actions.after).toEqual({ reads: 3, bytes: costs(empty), addedLabelBytes: 0, wholeAll: [0, 0, 0, 0] })
  expect(log.actions.start).toEqual({ reads: 3, bytes: costs(page), addedLabelBytes: 20, wholeAll: [1, 1, 1, 0] })
  expect(log.actions.two).toEqual(log.actions.start)
})

test("a read can finish a message split across search, exploration and the first read page", async () => {
  const middle = { ordinal: 1, text: "前", parts: [{ ...prefix.parts[0], start: 2, end: 5 }] }
  const explore = { library: "local", source: "s", passage: suffix }
  const search = { ...explore, passage: { ordinal: 3, text: "ok", parts: [suffix.parts[1]] }, other_passage: middle }
  const retained = readLog(), alone = readLog()
  const measure = followups(async (_, [library, source, filter, id]) => {
    if (filter && id !== "u") throw Error("Expected the exploration anchor")
    if (filter === "--after") return { library, source, messages: [] }
    return { library, source, next: "cursor", messages: [
      { id: "u", role: "user", start: 0, end: 2, text: "é" },
    ] }
  }, messages)
  await measure(alone, [explore], ["u"])
  await measure(retained, [explore], ["u"], [search])
  expect(alone.actions.context.wholeAll).toEqual([0])
  expect(retained.actions.context).toMatchObject({ wholeAll: [1], addedLabelBytes: 2 })
  expect(retained.actions.after.wholeAll).toEqual([0])
  expect(retained.actions.start.bytes).toEqual(alone.actions.start.bytes)
})

test("two first pages can complete different messages without following cursors", async () => {
  const fragment = { id: "v", role: "user", start: 0, end: 2, text: "la" }
  const second = { library: "local", source: "t", passage: { ordinal: 0, text: "la",
    parts: [{ message_id: "v", role: "user", start: 0, end: 2, continues: true }] } }
  const secondPage = { library: "local", source: "t", messages: [{ ...fragment, end: 5, text: "later" }] }
  const log = readLog()
  const measure = followups(async (_, [library, source, filter, id, flag]) => {
    if (flag || filter === "--cursor") throw Error("Unexpected continuation")
    if (source === "t") return filter === "--after" ? { library, source, messages: [] } : secondPage
    const first = { id: "u", role: "user", start: 0, end: 5, text: "é前" }
    if (filter === "--context" && id !== first.id) throw Error("Unexpected anchor")
    if (filter === "--after") return { library, source, messages: [] }
    return { library, source, messages: [first], next: "cursor" }
  }, messages)
  await measure(log, [hit, second], ["u", "v"])
  expect(log.actions.start.wholeAll).toEqual([0])
  expect(log.actions.two).toMatchObject({ reads: 2, wholeAll: [1] })
  expect(log).toMatchObject({ firstSourceCeiling: 0, anyStartCeiling: 0, anySourceCeiling: 0 })
  expect(log.actions.two.bytes).toEqual([log.actions.start.bytes[0] + Buffer.byteLength(JSON.stringify(secondPage))])
  await measure(log, [hit, second], ["v"])
  expect(log).toMatchObject({ firstSourceCeiling: 0, anyStartCeiling: 1, anySourceCeiling: 1 })
})

test("follow-up scoring rejects unrelated pages, invalid citations and replies in later-user reads", async () => {
  const user = { id: "u", role: "user", start: 0, end: 8, text: "é前後" }
  const answer = { id: "a", role: "assistant", start: 0, end: 2, text: "ok" }
  const page = { library: "local", source: "s", messages: [user] }
  expect(() => coverage(messages, [hit], ["a"], [{ ...page, library: "other" }])).toThrow("Unranked")
  expect(() => coverage(messages, [hit], ["a"], [{ ...page, messages: [{ ...user, end: 4 }] }])).toThrow("range")
  const changed = followups(async () => ({ ...page, messages: [{ ...user, text: "other" }, answer] }), messages)
  await expect(changed(readLog(), [hit], ["a"])).rejects.toThrow("Mismatched read text")
  for (const bad of [{ ...page, source: "t" },
    { ...page, messages: [user, user] }, { ...page, messages: [answer] }, { ...page, messages: [] }]) {
    const measure = followups(async () => bad, messages)
    await expect(measure(readLog(), [hit], ["a"])).rejects.toThrow()
  }
  const measure = followups(async (_, args) => args[2] === "--after"
    ? { ...page, messages: [answer] } : { ...page, messages: [user, answer] }, messages)
  await expect(measure(readLog(), [hit], ["a"])).rejects.toThrow("read order")
})

test("after skips replies and reaches later users beyond the context window", async () => {
  const rows = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => ({
    id, user: i % 2 === 0, text: id,
  }))
  const original = originals([{ id: "s", title: "", messages: [{ id: "blank", user: true, text: " \t" }, ...rows] }])
  const fragments = rows.map(({ id, user, text }) => ({ id, role: user ? "user" : "assistant", text, start: 0, end: 1 }))
  const anchor = { library: "local", source: "s", passage: { ordinal: 1, text: "c",
    parts: [{ message_id: "c", role: "user", start: 0, end: 1 }] } }
  const tail = [fragments[4], fragments[6]]
  const window = fragments.slice(2, 6)
  const check = async (after = tail, context = window, start = fragments) => {
    const log = readLog()
    const measure = followups(async (_, [library, source, filter]) => ({
      library, source, followup: filter === "--context" ? "e" : undefined,
      messages: filter === "--context" ? context : filter === "--after" ? after : start,
    }), original)
    await measure(log, [anchor], ["g"])
    return log
  }
  const results = await check()
  expect(results.actions.after.wholeAll).toEqual([1])
  expect(results.actions.context.wholeAll).toEqual([0])
  for (const i of [0, 2, 3]) await expect(check([fragments[i], ...tail])).rejects.toThrow("read order")
  await expect(check(tail, fragments.slice(2))).rejects.toThrow("read order")
  await expect(check(tail, window, fragments.slice(1))).rejects.toThrow("read order")
})

test("a read can improve search and still lose evidence compared with exploring", () => {
  const action = (wholeAll: number[]) => ({
    ...readLog(), actions: { start: { wholeAll, bytes: [10, 4, 22, 6], reads: 4, addedLabelBytes: 5 } },
  })
  const search = [0, 0, 0, 1].map(wholeAll => ({ wholeAll }))
  const explore = [1, 0, 0, 0].map((wholeAll, i) => ({ wholeAll, combinedWholeAll: Number(i !== 1) }))
  const reads = { search: action([0, 1, 0, 1]), explore: action([1, 1, 1, 0]), combined: action([1, 1, 1, 1]) }
  const report = summarizeReads(reads, search, explore, [1, 3])
  expect(report.search).toMatchObject({ reference: "combinedWholeAll", referenceCount: 3,
    actions: { start: { added: 1, wholeAll: 2, gains: 1, losses: 2, byHistory: [-1, 0] } } })
  expect(report.explore).toMatchObject({ reference: "wholeAll", referenceCount: 1,
    actions: { start: { added: 2, wholeAll: 3, gains: 2, losses: 0, byHistory: [0, 2] } } })
  expect(report.combined).toMatchObject({ reference: "combinedWholeAll", referenceCount: 3,
    actions: { start: { added: 1, wholeAll: 4, gains: 1, losses: 0, bytes: 42, p95Bytes: 22, byHistory: [0, 1] } } })
  expect(() => summarizeReads({ ...reads, search: action([1, 1, 1, 0]) }, search, explore)).toThrow("lost evidence")
  reads.combined.actions.start.bytes.pop()
  expect(() => summarizeReads(reads, search, explore)).toThrow("Unpaired read costs")
})

test("the read cost percentile includes zero-read questions and sums both pages before ranking", () => {
  const bytes = [1000, ...Array(18).fill(10), 0]
  const pages = bytes.map(() => ({ wholeAll: 0, combinedWholeAll: 0 }))
  const two = { wholeAll: bytes.map(() => 0), bytes, reads: 38, addedLabelBytes: 0 }
  const report = summarizeReads({
    search: { ...readLog(), actions: { two } }, explore: readLog(), combined: readLog(),
  }, pages, pages)
  expect(report.search.actions.two).toMatchObject({ bytes: 1180, p95Bytes: 10 })
})

test("the ceilings let one read succeed at a lower rank but never combine two reads", async () => {
  const second = { library: "local", source: "t", passage: { ordinal: 0, text: "la",
    parts: [{ message_id: "v", role: "user", start: 0, end: 2, continues: true }] } }
  const first = { id: "u", role: "user", start: 0, end: 8, text: "é前後" }
  const reply = { id: "a", role: "assistant", start: 0, end: 2, text: "ok" }
  const next = { id: "v", role: "user", start: 0, end: 5, text: "later" }
  const measure = followups(async (_, [library, source, filter, id]) => {
    if (filter === "--after") return { library, source, messages: [] }
    if (source === "s") return { library, source, messages: [first, reply] }
    if (filter === "--context" && id === "v") return { library, source, messages: [next] }
    return { library, source, messages: [{ ...next, end: 2, text: "la" }], next: "cursor" }
  }, messages)
  const log = readLog()
  for (const ids of [["v"], ["a"], ["u", "v"], ["u"]]) await measure(log, [hit, second], ids)
  expect(log).toMatchObject({ firstSourceCeiling: 2, anyStartCeiling: 2, anySourceCeiling: 3 })
  expect(log.actions.start.wholeAll).toEqual([0, 1, 0, 1])
  expect(log.actions.two.wholeAll).toEqual([0, 1, 0, 1])
})

test("only a later-user read on a lower hit can skip a full page of replies", async () => {
  const turns = Array.from({ length: 17 }, (_, i) => ({ id: `m${i}`, text: `text ${i}`, user: i === 0 || i === 16 }))
  const lower = { library: "local", source: "t", passage: { ordinal: 0, text: "text 0",
    parts: [{ message_id: "m0", role: "user", start: 0, end: 6 }] } }
  const measure = followups(async (_, [library, source, filter]) => {
    const rows = source === "s" ? sessions[0].messages : turns
    const window = filter === "--after" ? rows.slice(1).filter(t => t.user) : rows
    return {
      library, source, next: window.length > 16 ? "cursor" : undefined,
      followup: source === "t" && filter === "--context" ? "m16" : undefined,
      messages: window.slice(0, 16).map(({ id, text, user }) =>
        ({ id, text, role: user ? "user" : "assistant", start: 0, end: Buffer.byteLength(text) })),
    }
  }, originals([sessions[0], { id: "t", title: "", messages: turns }]))
  const log = readLog()
  await measure(log, [hit, lower], ["m16"])
  expect(log).toMatchObject({ firstSourceCeiling: 0, anyStartCeiling: 0, anySourceCeiling: 1 })
  expect(log.actions.after).toMatchObject({ reads: 1, wholeAll: [0] })
  expect(log.actions.two).toMatchObject({ reads: 2, wholeAll: [0] })
})

test("a third hit can raise both ceilings without changing the costs of reads from the first two", async () => {
  const sources = [...sessions, {
    id: "middle", title: "", messages: [{ id: "m", user: true, text: "middle" }],
  }]
  const part = (source: string, message_id: string, text: string, continues = false) => ({
    library: "local", source, passage: { ordinal: 0, text,
      parts: [{ message_id, role: "user", start: 0, end: Buffer.byteLength(text), continues }] },
  })
  const middle = part("middle", "m", "middle"), last = part("t", "v", "la", true)
  const calls: string[][] = []
  const measure = followups(async (_, args) => {
    calls.push(args)
    const [library, source, filter] = args
    if (source !== "s" && filter) throw Error("Unexpected filtered read")
    const messages = sources
      .find(row => row.id === source)!.messages
      .map(({ id, text, user }) => ({ id, text, role: user ? "user" : "assistant",
        start: 0, end: Buffer.byteLength(text) }))
    return { library, source, messages: filter === "--after" ? [] : messages }
  }, originals(sources))
  const twoHits = readLog(), threeHits = readLog()
  await measure(twoHits, [hit, middle], ["v"])
  const count = calls.length
  await measure(threeHits, [hit, middle, last], ["v"])
  expect(calls.slice(count)).toEqual([["local", "t"]])
  expect(twoHits.anySourceCeiling).toBe(0)
  expect(threeHits).toMatchObject({ firstSourceCeiling: 0, anyStartCeiling: 1, anySourceCeiling: 1 })
  expect(threeHits.actions).toEqual(twoHits.actions)
})

test("evidence scoring rejects stale or malformed citations, including unlabeled ones", () => {
  expect(() => originals([...sessions, sessions[0]])).toThrow("Duplicate")
  expect(() => coverage(messages, [hit], ["missing"])).toThrow("Missing")
  expect(() => coverage(messages, [hit], [])).toThrow("Missing")
  expect(() => coverage(messages, [{ ...hit, source: "t" }], ["v"])).toThrow("Mismatched")
  expect(() => coverage(messages, [{ ...hit, passage: { ...suffix, text: "後ok" } }], ["v"])).toThrow("text")
  for (const change of [{ message_id: "z" }, { role: "assistant" }, { start: 1 }, { end: 1 },
    { end: 9 }, { start: -1 }, { start: 2 }, { end: 1.5 }, { continues: false }]) {
    const bad = { ...prefix, parts: [{ ...prefix.parts[0], ...change }] }
    expect(() => coverage(messages, [{ ...hit, after: [bad] }], ["v"])).toThrow()
  }
})

test("folds follow shared labeled user text across histories and partial translations", () => {
  const row = (id: string, ...content: string[]): Question => ({
    question_id: id, question_type: "test", question: id,
    haystack_session_ids: ["answer"],
    haystack_sessions: [[
      { role: "user", content: "same distractor", has_answer: false },
      ...content.map(text => ({ role: "user", content: text, has_answer: true })),
      { role: "assistant", content: "same reply", has_answer: true },
    ]],
  })
  const data = [row("c", "one"), row("b", "two"), row("a", "one", "two"),
    row("d", "independent"), row("e"), row("f_abs", "one")]
  const ids = (rows: Question[]) => rows.map(q => q.question_id)
  const { questions, labels } = retrievalGroups(data)
  expect([...questions.values()]).toEqual(["a", "a", "a", "d"])
  expect([...labels]).toEqual([["one", "a"], ["two", "a"], ["independent", "d"]])
  const dev = retrievalFold(data, data, "dev")
  const test = retrievalFold(data.toReversed(), data, "test")
  expect(ids(dev)).toEqual(["c", "b", "a"])
  expect(ids(test)).toEqual(["d"])
  const translations = [{ ...data[0], question: "別の言語" }]
  expect(retrievalFold(data, translations, "dev")).toEqual(translations)
  expect(() => retrievalFold(data, translations, "test")).toThrow("No eligible questions")
  expect(retrievalFold(data, data)).toBe(data)
  expect(() => retrievalFold(data, data, "other")).toThrow("fold")
  expect(() => retrievalFold([...data, data[1]], data, "dev")).toThrow("Duplicate")
})

test("test-unseen drops whole groups when a development distractor matches a labeled user turn", () => {
  const row = (id: string, ...texts: string[]): Question => ({
    question_id: id, question_type: "test", question: id,
    haystack_session_ids: ["answer"],
    haystack_sessions: [texts.map(content => ({ role: "user", content, has_answer: true }))],
  })
  const dev = row("a", "independent")
  dev.haystack_sessions[0].push(
    { role: "user", content: "already present", has_answer: false },
    { role: "assistant", content: "only a reply", has_answer: false },
  )
  const shared = row("d", "already present", "link")
  const linked = row("e", "link")
  const fresh = row("g", "only a reply", "already present!")
  const data = [linked, fresh, dev, shared]
  const translated = [linked, fresh].map(q => ({ ...q, question: "別の言語" }))
  expect(retrievalFold(data, data, "dev")).toEqual([dev])
  expect(retrievalFold(data, data, "test")).toEqual([linked, fresh, shared])
  expect(retrievalFold(data, data, "test-unseen")).toEqual([fresh])
  expect(retrievalFold(data.toReversed(), translated, "test-unseen")).toEqual([translated[1]])
  expect(() => retrievalFold(data, [linked], "test-unseen")).toThrow("No eligible questions")
})

test("paired exploration has no broader command to recover a loss", () => {
  expect(changes([1, 0], [0, 1], undefined, [1, 1])).toEqual({ gains: 1, losses: 1, byHistory: [-1, 1] })
})

test("five-source ceiling counts sessions, independently of the number of labels", () => {
  const turns = Array.from({ length: 6 }, (_, i) => ({ id: String(i), user: true, text: "x" }))
  const ids = turns.map(t => t.id)
  const separate = turns.map(turn => ({ id: turn.id, title: "", messages: [turn] }))
  expect(coverage(originals(separate), [], ids).moreThanFive).toBe(1)
  expect(coverage(originals(separate), [], ids.slice(1)).moreThanFive).toBe(0)
  expect(coverage(originals([{ id: "s", title: "", messages: turns }]), [], ids).moreThanFive).toBe(0)
})
