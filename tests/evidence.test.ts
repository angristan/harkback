import { expect, test } from "bun:test"
import { coverage, originals, type EvidenceHit } from "../bench/evidence"
import { changes } from "../bench/earlier"
import { retrievalFold, type Question } from "../bench/longmemeval"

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
