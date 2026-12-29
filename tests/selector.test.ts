import { expect, test } from "bun:test"
import { hasMarker, languageCases } from "../bench/languages"
import { grade } from "../bench/reader"
import { cases, verifyDevelopment } from "../bench/selector"
import fusion from "../bench/fusion.json"
import recall from "../bench/recall.json"

test("selector replays the development questions as independent prompts", () => {
  const labels = cases()
  expect(labels).toHaveLength(150)
  expect(new Set(labels.map(q => q.query)).size).toBe(150)
  expect(labels.filter(q => q.kind === "followup")).toHaveLength(0)
  expect(labels.filter(q => q.kind === "identifier")).toHaveLength(16)
  expect(labels.filter(q => q.kind === "translated")).toHaveLength(20)
  expect(labels.filter(q => !q.source)).toHaveLength(30)

  const chats = [...recall.sources, ...fusion.sources]
  expect(chats).toHaveLength(20)
  expect(chats.flatMap(chat => chat.turns)).toHaveLength(68)
  for (const { source, answer } of labels) {
    if (!source) {
      expect(answer).toBe("")
      continue
    }
    const chat = chats.find(chat => chat.id === source)
    expect(answer).not.toBe("")
    expect(chat?.turns.some(turn => turn.answer.includes(answer))).toBe(true)
  }
})

test("development scores require the complete ordered set of questions and targets", () => {
  const rows = cases()
  verifyDevelopment(rows)
  expect(() => verifyDevelopment(rows.slice(0, -1))).toThrow()
  expect(() => verifyDevelopment([...rows].reverse())).toThrow()
  expect(() => verifyDevelopment([{ ...rows[0], source: "other" }, ...rows.slice(1)])).toThrow()
})

test("translations and source-language retries use the same targets, with separate controls for translations", () => {
  const probes = languageCases()
  const targets = cases().filter(q => q.kind === "translated")
  const languages = new Set(probes.map(p => p.language))
  expect([...languages].sort()).toEqual(["ar", "cross", "es", "hi", "ja", "ru", "sourceLanguage", "zh"])
  const sources = [...targets.map(t => t.source)].sort()
  for (const language of languages) {
    const rows = probes.filter(p => p.language === language)
    expect(rows.filter(p => p.source).map(p => p.source).sort()).toEqual(sources)
    const controls = language === "sourceLanguage" ? 0 : 4
    expect(rows.filter(p => p.kind === "absent" && !p.source)).toHaveLength(controls)
    expect(rows.filter(p => p.kind === "unrelated" && !p.source)).toHaveLength(controls)
    expect(new Set(rows.map(p => p.query.trim())).size).toBe(20 + 2 * controls)
    expect(rows.every(p => p.query.trim() && !p.query.includes("\uFFFD"))).toBeTrue()
  }
  expect(probes.filter(p => p.language === "cross" && p.source).map(({ language, ...row }) => row)).toEqual(targets)
  for (const { query, answer, source } of probes.filter(p => p.language === "sourceLanguage")) {
    expect(query).not.toBe(targets.find(t => t.source === source)?.query)
    expect(query.toLowerCase()).not.toContain(answer.toLowerCase())
  }
})

test("marker coverage credits returned context only in the expected conversation", () => {
  const hit = { source: "a", passage: { text: "prompt" } }
  const passage = { text: "駅口" }
  for (const field of [{ passage }, { other_passage: passage }, { second_match: { passage } },
    { earlier_user: passage }, { before: [passage] }, { after: [passage] }]) {
    expect(hasMarker({ ...hit, ...field }, "a", "駅口")).toBeTrue()
    expect(hasMarker({ ...hit, ...field }, "b", "駅口")).toBeFalse()
  }
  expect(hasMarker(undefined, "a", "駅口")).toBeFalse()
  expect(hasMarker(hit, "a", "")).toBeFalse()
  expect(hasMarker(hit, "a", "駅口")).toBeFalse()
})

test("answer scores preserve repeated words, Unicode and order", () => {
  expect(grade("École!", "e\u0301cole")).toEqual({ exact: 1, f1: 1 })
  expect(grade("one one two", "one two")).toEqual({ exact: 0, f1: 0.8 })
  expect(grade("two one", "one two")).toEqual({ exact: 0, f1: 1 })
  expect(grade("", "東京")).toEqual({ exact: 0, f1: 0 })
  expect(() => grade("a", "")).toThrow()
})
