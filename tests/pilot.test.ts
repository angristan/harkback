import { expect, test } from "bun:test"
import { candidates, drawDialogs, drawRumba, lines, type Item } from "../bench/answer-sample"
import { evaluate, grading, reading, summarizePilot } from "../bench/answer-pilot"

const sessions = [
  { id: "s1", title: "", messages: [
    { id: "a", user: true, text: "é前後é" }, { id: "b", user: false, text: "later" },
  ] },
  { id: "s2", title: "", messages: [{ id: "c", user: true, text: "start" }] },
]
const probe = { index: 4, question: "q", category: "4", answer: "é前後é",
  sources: ["s1"], spans: [{ id: "a", start: 0, end: 10 }] }
const snapshot = { history: 3, sessions, probes: [probe], speakers: { user: "A", assistant: "B" } }
const order = ["s2", "s1"]
const search = [
  { id: "b", start: 1, end: 4 }, { id: "a", start: 0, end: 2 },
  { id: "a", start: 5, end: 10 }, { id: "c", start: 0, end: 5 },
]
const expanded = [search[3], ...probe.spans, search[0]]
const capture = { history: 3, index: 4, order, search, expanded }
const saved = { dataset: "locomo", weights: "1:1", rows: [capture] }
const example = candidates("locomo", [snapshot], saved)[0]

test("the two views share line IDs, sort within ranked sources and preserve hidden gaps", () => {
  expect(example.search).toEqual([
    { id: "2:1", speaker: "A", fragments: ["start"] },
    { id: "1:1", speaker: "A", fragments: ["é", "後é"] },
    { id: "1:2", speaker: "B", fragments: ["ate"], cutStart: true, cutEnd: true },
  ])
  expect(example.expanded[1]).toEqual({ id: "1:1", speaker: "A", fragments: ["é前後é"] })
  expect(example.before).toBe(false)
  expect(example.after).toBe(true)
  expect(lines(snapshot, [], [])).toEqual([])
})

test("discard incomplete, mismatched and out-of-order pilot inputs", () => {
  for (const change of [{ history: 5 }, { index: 7 }, { expanded: search.slice(1) },
    { order: ["s1"] }, { order: ["s1", "s1"] }, { order: ["s3"] }]) {
    expect(() => candidates("locomo", [snapshot], { ...saved, rows: [{ ...capture, ...change }] })).toThrow()
  }
  expect(() => candidates("ru", [snapshot], saved)).toThrow()
  expect(() => candidates("locomo", [snapshot], { ...saved, weights: "1:8" })).toThrow()
  expect(() => candidates("locomo", [], saved)).toThrow()
  for (const span of [{ start: 1, end: 5 }, { start: 0, end: 11 }, { start: 2, end: 2 }, { start: 0, end: 3 }]) {
    expect(() => lines(snapshot, ["s1"], [{ id: "a", ...span }])).toThrow()
  }
  expect(() => lines(snapshot, order, [...search, search[1]])).toThrow()
})

test("sampling uses one question per history, independent of capture order and primary outcomes", () => {
  const pool = Array.from({ length: 60 }, (_, history) => (["ru", "en"] as const).flatMap(dataset =>
    ["x, single, atemporal", "Abstention, single, atemporal", "x, single, temporal"].map((category, index) =>
      ({ ...example, category, dataset, index, history, question: `Q${history}-${index}` })))).flat()
  const a = drawRumba(pool), b = drawRumba(pool.toReversed().map(r => ({ ...r, after: false })))
  expect(a.length).toBe(52)
  expect(new Set(a.map(i => i.history)).size).toBe(52)
  expect(a.slice(0, 40).map(r => r.question)).toEqual(b.map(r => r.question))
  expect(a.filter(i => i.repeat).map(i => i.repeat)).toEqual(
    ["search", "expanded", "expanded", "search", "search", "expanded", "expanded", "search"])
  expect(a.filter(r => r.draw === "gap" && r.dataset === "ru").length).toBe(6)
  expect(a.every((i, k) => i.dataset === (k % 2 === 0 ? "ru" : "en"))).toBe(true)
  expect(a.every(r => r.index === (r.draw === "abstain" ? 1 : 0))).toBe(true)
  for (const bad of [{ answer: "Q" }, { answer: "後" }]) {
    expect(drawRumba(pool.map(r => ({ ...r, ...bad }))).length).toBe(40)
  }
})

test("the first eligible duplicate is retained and cannot enter both LoCoMo diagnostics", () => {
  const rows = [example, { ...example, index: 1 }, { ...example, index: 5, before: true },
    { ...example, index: 6, before: true, question: "q2" }, { ...example, index: 7, category: "1" }]
  expect(drawDialogs(rows).map(r => [r.draw, r.index])).toEqual([["gained", 1], ["complete", 6]])
})

const trial: Item = { ...example, draw: "gained", repeat: "search" }
const predict = (item: Item, answer = "é前後é", citations = ["1:1"]) => Object.fromEntries(
  Object.keys(reading([item]).tasks).map(id => [id, { answer, citations }]))
const yes = (tasks: object) => Object.fromEntries(Object.keys(tasks).map(k => [k, { verdict: "yes" as const }]))

test("only the question and visible lines reach the reader, with an identical repeat", () => {
  const { tasks } = reading([trial])
  expect(Object.keys(tasks).length).toBe(3)
  expect(Object.values(tasks).filter(t => t.lines === trial.search).length).toBe(2)
  for (const t of Object.values(tasks)) {
    expect(Object.keys(t)).toEqual(["question", "lines"])
    expect(t.lines === trial.search || t.lines === trial.expanded).toBe(true)
  }
  expect(() => grading([trial], {})).toThrow("Missing")
  expect(() => grading([trial], { ...predict(trial), extra: { answer: "", citations: [] } })).toThrow()
  expect(() => grading([{ ...trial, question: "changed" }], predict(trial))).toThrow()
  expect(() => grading([{ ...trial, expanded: trial.search }], predict(trial))).toThrow()
})

test("meaning is judged once per distinct answer; support sees just the cited lines, without the reference", () => {
  const answers = predict(trial, "answer")
  const { semantic, cited } = grading([trial], answers)
  expect(Object.values(semantic.tasks)).toEqual([{ question: "q", answer: "answer", reference: trial.answer }])
  expect(Object.values(cited.tasks).length).toBe(2)
  for (const t of Object.values(cited.tasks)) {
    expect(Object.keys(t)).toEqual(["question", "answer", "lines"])
    expect(t.lines.map(l => l.id)).toEqual(["1:1"])
  }
  const both = evaluate([trial], answers, yes(semantic.tasks), yes(cited.tasks))
  expect(Object.keys(both.batch.tasks)).toEqual([])
  expect(both.finish({})[0]).toMatchObject({ search: { pass: true }, expanded: { pass: true },
    repeat: { arm: "search", pass: true, sameAnswer: true, sameCitations: true } })
  expect(() => evaluate([trial], answers, {}, yes(cited.tasks))).toThrow()
})

test("a correct answer with a bad citation fails, as does uncertainty in either judgment", () => {
  const bad = predict(trial, "answer", ["1:1", "unknown"])
  const missing = grading([trial], bad)
  expect(missing.cited.tasks).toEqual({})
  const failed = evaluate([trial], bad, yes(missing.semantic.tasks), {}).finish({})[0]
  expect(failed.search).toMatchObject({ correct: true, supplied: true, valid: false, pass: false })
  const answers = predict(trial)
  const { semantic, cited } = grading([trial], answers)
  const unclear = (tasks: object) => Object.fromEntries(Object.keys(tasks).map(k => [k, { verdict: "unclear" as const }]))
  const a = evaluate([trial], answers, unclear(semantic.tasks), yes(cited.tasks)).finish({})
  const b = evaluate([trial], answers, yes(semantic.tasks), unclear(cited.tasks)).finish({})
  expect(a[0].search).toMatchObject({ correct: false, supported: true, pass: false, exact: 1 })
  expect(b[0].expanded).toMatchObject({ correct: true, supported: false, pass: false, exact: 1 })
})

test("only the visible portions of the chosen citations survive the removal check", () => {
  const answers = predict(trial)
  for (const [id, r] of Object.entries(reading([trial]).tasks)) {
    if (r.lines === trial.search) answers[id] = { answer: "", citations: [] }
  }
  const { semantic, cited } = grading([trial], answers)
  const result = evaluate([trial], answers, yes(semantic.tasks), yes(cited.tasks))
  expect(Object.values(result.batch.tasks)).toEqual([{ question: "q", answer: trial.answer, lines: [trial.search[1]] }])
  expect(() => result.finish({})).toThrow()
  const scored = result.finish(yes(result.batch.tasks))
  expect(scored[0]).toMatchObject({ search: { supplied: false, pass: false }, expanded: { pass: true }, retained: "yes" })
  expect(summarizePilot(scored)).toMatchObject({ gained: { n: 1, gains: 1, losses: 0, search: { exact: 0 },
    expanded: { exact: 1, f1: 1, pass: 1 } } })
  expect(JSON.stringify(scored).includes(trial.answer)).toBe(false)
})

test("empty intersections fail support, and a previous identical judgment is reused", () => {
  const answers = predict(trial)
  const { semantic, cited } = grading([trial], answers)
  const verdicts = yes(cited.tasks)
  const initial = Object.keys(cited.tasks).find(k => cited.tasks[k].lines[0].fragments.length === 2)!
  const result = evaluate([trial], answers, yes(semantic.tasks), { ...verdicts, [initial]: { verdict: "no" } })
  expect(result.batch.tasks).toEqual({})
  expect(result.finish({})[0]).toMatchObject({ retained: "no" })
  const noLine = { ...trial, search: [] }
  const updated = predict(noLine), other = grading([noLine], updated)
  const empty = evaluate([noLine], updated, yes(other.semantic.tasks), yes(other.cited.tasks))
  expect(empty.batch.tasks).toEqual({})
  expect(empty.finish({})[0]).toMatchObject({ retained: "empty" })
})

test("correctly abstaining is a separate outcome, with no credit for silence on a positive item", () => {
  const control: Item = { ...trial, draw: "abstain" }
  const silent = predict(control, "", [])
  expect(evaluate([control], silent, {}, {}).finish({})[0].search.pass).toBe(true)
  expect(evaluate([trial], silent, {}, {}).finish({})[0].search.pass).toBe(false)
  const supplied = predict(control, "unknown", [])
  expect(evaluate([control], supplied, {}, {}).finish({})[0].search.pass).toBe(false)
})
