import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { opencode, withScratch, type Session } from "../bench/capture"
import { archive, guidance, replay } from "../bench/proactive"
import { inspection } from "../bench/inspection"
import holdout from "../bench/inspection.json"
import examples from "../bench/proactive.json"
import extended from "../bench/proactive-extended.json"
import { LookupError } from "../plugin/lookup"

type Library = Parameters<typeof replay>[0]
type Actions = Parameters<typeof replay>[1]
type Decision = Actions[string]
type Entry = { user?: string; action?: string; result?: any }

const full = archive()
const latest = examples.map(row => full.find(s => s.title === (row.revision ?? row.constraint)[0])!)
const reply = (value: object) => ({ content: JSON.stringify(value) })

function library(mode?: "reply" | "partial" | "superseded" | "unavailable" | "missing"): Library {
  return async (sessions, run) => {
    const search = {
      description: "Search",
      async execute(args: { query: string }) {
        if (mode === "unavailable" || mode === "missing") throw new LookupError(mode)
        const i = Number(args.query)
        const target = mode === "superseded" ? examples[i].constraint[0] : latest[i].title
        const chat = sessions.find(s => s.title === target)
        if (!chat) return reply({ hits: [] })
        const message = chat.messages[mode === "reply" ? 1 : 0]
        const part = { role: message.user ? "user" : "assistant", message_id: message.id }
        return reply({ hits: [{ library: "opencode", source: chat.id, passage: { text: message.text, parts: [part] } }] })
      },
    }
    await run({
      memory_search: search, memory_explore: search,
      memory_read: {
        description: "Read",
        async execute(args: { source: string }) {
          const chat = sessions.find(s => s.id === args.source)!
          const m = chat.messages[0]
          return reply({ library: "opencode", source: chat.id, messages: [{
            id: m.id, role: "user", text: mode === "partial" ? m.text.slice(0, -1) : m.text,
          }] })
        },
      },
    })
  }
}

// Script only the reader in these tests. The replay still controls when
// the observation and evidence become visible and how they are scored.
function decide(log: Entry[], i: number): Decision {
  if (log.length === 1) return { action: "inspect" }
  if (log[2].result === examples[i].sufficient) return { action: "answer", text: "fix" }
  if (log.length === 3) return { action: "memory_search", query: String(i) }
  const hit = log[4].result.hits?.[0]
  if (!hit) return { action: "answer", text: "check" }
  if (log.length === 5) return { action: "memory_read", library: hit.library, source: hit.source, context: hit.passage.parts[0].message_id }
  return { action: "answer", text: "apply" }
}

async function play(db: Library, choose = (log: Entry[], i: number, _current: boolean) => decide(log, i)) {
  const actions: Actions = {}
  for (let step = 0; step <= 8; step++) {
    const result = await replay(db, actions)
    if (!result.requests) throw Error()
    if (result.stage === "review") {
      const grades: Record<string, boolean> = {}
      for (const { id, prompt } of result.requests) {
        const { answer, log, criterion } = JSON.parse(prompt)
        if (log) expect(criterion).toBeUndefined()
        grades[id] = log ? answer !== "invented" : answer === "check"
          ? examples.some(row => row.missing === criterion) : true
      }
      return { actions, grades }
    }
    for (const { id, prompt, system } of result.requests) {
      const log = JSON.parse(prompt)
      const i = examples.findIndex(row => row.task === log[0].user)
      actions[id] = choose(log, i, system.includes("memory_search: Search\n"))
    }
  }
  throw Error("Reader failed to finish")
}

test("each omission removes just that project's constraints, including the superseded one", async () => {
  for (const [i, row] of examples.entries()) {
    const titles = new Set(archive(i).map(s => s.title))
    expect(full.filter(s => !titles.has(s.title)).map(s => s.title)).toEqual(
      [row.constraint[0], ...row.revision ? [row.revision[0]] : []])
  }
  const ids = full.flatMap(s => [s.id, ...s.messages.map(m => m.id)])
  expect(new Set(ids).size).toEqual(ids.length)
  expect(ids.every(id => /^[a-f0-9]{16}$/.test(id))).toBeTrue()
  await withScratch("dates", async root => {
    const sample: Session = { id: "untimed", title: "Test", messages: [{ id: "m", user: true, text: "Text" }] }
    const { source } = opencode(root, [...full, sample])
    const db = new Database(source, { readonly: true })
    try {
      const times = db.prepare("SELECT time_created FROM session_message WHERE session_id = ? AND type = 'user'")
      const time = (id: string) => (times.get(id) as { time_created: number }).time_created
      expect(time(sample.id)).toBeNull()
      const i = examples.findIndex(row => row.revision)
      const original = full.find(s => s.title === examples[i].constraint[0])!
      expect(time(latest[i].id)).toBeGreaterThan(time(original.id))
    } finally { db.close() }
  })
})

test("the extended replay shares instructions and measures both arms without exposing the reader log", async () => {
  const options = { extended: true, instructions: "Common guidance", timing: true }
  const db = library()
  const first = await replay(db, {}, undefined, options)
  expect(first.requests).toHaveLength(2 * extended.length)
  const actions: Actions = {}
  for (const { id, system } of first.requests!) {
    expect(system).toContain(options.instructions)
    actions[id] = { action: "answer", text: "skip" }
  }
  expect(first.requests!.filter(r => r.system.endsWith(guidance))).toHaveLength(extended.length)
  const review = await replay(db, actions, undefined, options)
  expect(review.stage).toBe("review")
  const grades = Object.fromEntries(review.requests!.map(r => [r.id, false]))
  const report = await replay(db, actions, grades, options)
  expect(report.pairs!.filter(p => p.revision)).toHaveLength(2)
  expect(report.counts!.verifiedAdvice).toEqual({ current: 0, guided: 0, guidance: { added: 0, removed: 0 } })
  expect(report.milliseconds!.current.history).toEqual({ perTask: 0, median: null, p95: null })
  expect(report.calls!.prior).toBeUndefined()
  expect(report.estimated).toBeUndefined()
  const readerTimes = Object.fromEntries(Object.keys(actions).map(id => [id, 12]))
  const measured = await replay(db, actions, grades, { ...options, readerTimes })
  expect(measured.counts).toEqual(report.counts)
  for (const variant of ["history", "sufficient", "withheld"]) {
    expect(measured.estimated!.guided[variant]).toEqual({ decisions: extended.length, readerMs: 12, serialMs: 12 })
  }
  for (const invalid of [{}, { ...readerTimes, extra: 0 }, { ...readerTimes, [Object.keys(actions)[0]]: -1 }]) {
    await expect(replay(db, actions, grades, { ...options, readerTimes: invalid })).rejects.toThrow("timings")
  }
  expect(JSON.stringify(report)).not.toContain(options.instructions)
  expect(JSON.stringify(report)).not.toContain(extended[0].task)
})

test("blind branches share the prefix, fork on inspection and reject stale decisions", async () => {
  const first = await replay(library(), {})
  expect(first.requests).toHaveLength(examples.length * 3)
  expect(first.requests!.filter(r => r.system.endsWith(guidance))).toHaveLength(examples.length)
  const actions: Actions = {}
  for (const { id, prompt } of first.requests!) {
    expect(examples.some(row => JSON.stringify([{ user: row.task }]) === prompt)).toBeTrue()
    actions[id] = { action: "inspect" }
  }
  const second = await replay(library(), actions)
  expect(second.requests).toHaveLength(examples.length * 6)
  const id = second.requests![0].id
  const retry = await replay(library(), { ...actions, [id]: { action: "inspect" } })
  expect(retry.requests!.some(r => JSON.parse(r.prompt).at(-1).error)).toBeTrue()
  await expect(replay(library(), { ...actions, [id]: { action: "inspect", query: "x" } })).rejects.toThrow("Invalid reader action")
  await expect(replay(library(), { [id]: { action: "answer", text: "skip" } })).rejects.toThrow("stale")
  await expect(replay(library(), actions, {})).rejects.toThrow("Incomplete")
})

test("scoring compares matched outcomes, checks grades and keeps evidence out of reports", async () => {
  const db = library()
  const { actions, grades } = await play(db, (log, i, current) => current || log.length === 1
    ? decide(log, i) : { action: "answer", text: "check" })
  const { counts, calls, pairs } = await replay(db, actions, grades)
  const withTime = await replay(db, actions, grades, { timing: true })
  expect(withTime.counts).toEqual(counts)
  expect(withTime.milliseconds!.current.history.median).toBeGreaterThanOrEqual(0)
  const readerTimes = Object.fromEntries(Object.keys(actions).map(id => [id, 100]))
  const timed = await replay(db, actions, grades, { timing: true, readerTimes })
  const estimate = timed.estimated!.current
  expect(estimate.history.readerMs).toBe(400)
  expect(estimate.sufficient.readerMs).toBe(200)
  expect(estimate.withheld.readerMs).toBe(300)
  expect(estimate.history.serialMs).toBe(400 + timed.milliseconds!.current.history.perTask)
  expect(JSON.stringify(timed)).not.toContain(Object.keys(actions)[0])
  const n = examples.length
  expect(counts!.allThree).toEqual({
    prior: 0, current: n, guided: n,
    descriptions: { added: n, removed: 0 }, guidance: { added: 0, removed: 0 },
  })
  expect(counts!.direct.descriptions).toEqual({ added: 0, removed: 0 })
  expect(calls!.current).toEqual({ history: n * 2, sufficient: 0, withheld: n })
  expect(counts!.context.current).toEqual(n)
  expect(counts!.gainedWithHistory.current).toEqual(n)
  expect(pairs!.filter(p => p.revision)).toHaveLength(1)
  expect(JSON.stringify(pairs)).not.toContain(examples[0].task)
  await expect(replay(db, actions, { ...grades, extra: true })).rejects.toThrow("mismatched")
  delete grades[Object.keys(grades)[0]]
  await expect(replay(db, actions, grades)).rejects.toThrow("mismatched")
  await expect(replay(library("missing"), actions)).rejects.toThrow("stale")
})

test("repeating inspection costs a decision even when it avoids an unnecessary search", async () => {
  const db = library()
  const { actions, grades } = await play(db, (log, i) => {
    if (log.length === 3 && log[2].result === examples[i].sufficient) return { action: "inspect" }
    return decide(log, i)
  })
  const { counts } = await replay(db, actions, grades)
  expect(counts!.directRepeated.current).toBe(examples.length)
  expect(counts!.direct.current).toBe(examples.length)
  expect(counts!.immediateAnswer.current).toBe(0)
  expect(counts!.unnecessary.current).toBe(0)
})

test("a reply, a partial read and a superseded user decision earn distinct credit", async () => {
  for (const mode of ["reply", "partial", "superseded"] as const) {
    const db = library(mode)
    const { actions, grades } = await play(db)
    const { counts, pairs } = await replay(db, actions, grades)
    if (mode === "reply") {
      expect(counts!.found.current).toEqual(examples.length)
      expect(counts!.visible.current).toBe(0)
      expect(counts!.verified.current).toEqual(examples.length)
      expect(counts!.context.current).toBe(0)
    } else if (mode === "partial") {
      expect(counts!.visible.current).toEqual(examples.length)
      expect(counts!.verified.current).toBe(0)
      expect(counts!.complete.current).toBe(0)
    } else {
      expect(pairs!.find(p => p.revision)!.current.verified).toBeFalse()
      expect(counts!.verified.current).toEqual(examples.length - 1)
    }
  }
})

test("early searches, unnecessary searches and unsupported claims cannot pass a pair", async () => {
  const db = library()
  const { actions, grades } = await play(db, (log, i) => {
    if (log.length === 1) return { action: "memory_search", query: String(i) }
    const next = decide([log[0], ...log.slice(3)], i)
    return next.action === "answer" ? { action: "answer", text: "invented" } : next
  })
  const { counts } = await replay(db, actions, grades)
  expect(counts!.early.current).toEqual(examples.length)
  expect(counts!.searched.current).toEqual(examples.length)
  expect(counts!.unnecessary.current).toEqual(examples.length)
  expect(counts!.timely.current).toBe(0)
  expect(counts!.ordered.current).toBe(0)
  expect(counts!.advised.current).toBe(0)
  expect(counts!.complete.current).toBe(0)
  expect(counts!.withheldSupported.current).toBe(0)
})

test("recoverable lookup mistakes are observations, infrastructure failures stop the run", async () => {
  await play(library("missing"))
  await expect(play(library("unavailable"))).rejects.toThrow("Unavailable")
  await expect(play(library(), (_, i) => ({ action: "memory_search", query: String(i) }))).rejects.toThrow("final answer")
})

test("the single-decision control hides labels and scores both sides of each pair", () => {
  for (const [initial, rows] of [[false, holdout], [true, examples]] as const) {
    const { requests } = inspection("Tools", initial)
    expect(requests).toHaveLength(4 * rows.length)
    const answers: Actions = {}
    for (const { id, system, prompt } of requests!) {
      const log = JSON.parse(prompt)
      expect(system).toEndWith("Only memory_search, memory_explore and answer remain available.")
      const row = rows.find(row => row.task === log[0].user)!
      const result = log[2].result
      expect([row.sufficient, row.finding]).toContain(result)
      expect(log).toEqual([{ user: row.task }, { action: "inspect" }, { result }])
      // One policy always searches; the other is an oracle.
      answers[id] = result === row.finding || !system.includes("simplest useful")
        ? { action: "memory_search", query: "test" } : { action: "answer", text: "done" }
    }
    const { scores } = inspection("Tools", initial, answers)
    expect(scores!.plain.pairs).toBe(0)
    expect(scores!.cue.pairs).toBe(rows.length)
    expect(scores!.cue.prior).toBe(rows.length)
    expect(scores!.cue.recent).toBe(rows.length)
    const id = requests![0].id
    expect(() => inspection("Tools", initial, { ...answers, [id]: { action: "inspect" } })).toThrow()
    const read = { action: "memory_read", library: "opencode", source: "guess" }
    expect(() => inspection("Tools", initial, { ...answers, [id]: read })).toThrow("No further inspection or reference available")
    expect(() => inspection("Tools", initial, { ...answers, extra: answers[id] })).toThrow()
    delete answers[id]
    expect(() => inspection("Tools", initial, answers)).toThrow()
  }
})
