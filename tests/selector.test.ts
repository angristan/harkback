import { expect, test } from "bun:test"
import { grade } from "../bench/reader"
import { cases } from "../bench/selector"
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

test("answer scores preserve repeated words, Unicode and order", () => {
  expect(grade("École!", "e\u0301cole")).toEqual({ exact: 1, f1: 1 })
  expect(grade("one one two", "one two")).toEqual({ exact: 0, f1: 0.8 })
  expect(grade("two one", "one two")).toEqual({ exact: 0, f1: 1 })
  expect(grade("", "東京")).toEqual({ exact: 0, f1: 0 })
  expect(() => grade("a", "")).toThrow()
})
