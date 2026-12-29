import { expect, test } from "bun:test"
import { developmentCases, hasMarker, languageCases } from "../bench/languages"
import { compareSuggestions } from "../bench/automatic"
import { reformulate } from "../bench/reformulate"
import { collect, summarize, transferCases } from "../bench/transfer"
import { mixedScores, originals, passages, retries } from "../bench/respubliqa"
import { scopes } from "../bench/notes"
import { compare, page } from "../bench/semantic"
import { grade } from "../bench/reader"
import { cases, verifyDevelopment } from "../bench/selector"
import fusion from "../bench/fusion.json"
import recall from "../bench/recall.json"

test("cosine comparison keeps rejected questions and scores complete source sets separately", () => {
  const ids = new Set(["a", "b", "c", "d", "e", "f"])
  const score = (order?: string) => page(ids, ["a", "b"], order?.split("").map(source => ({ source })))
  const all = score("cabde"), first = score("bcdef"), missed = score()
  expect(all).toEqual({ first: 0, any: 1, all: 1, rejected: 0 })
  expect(first).toEqual({ first: 1, any: 1, all: 0, rejected: 0 })
  expect(missed).toEqual({ first: 0, any: 0, all: 0, rejected: 1 })
  const totals = {}
  compare(totals, "group", all, first)
  compare(totals, "group", missed, all)
  expect(totals).toMatchObject({ group: {
    n: 2, rejected: 1, "hybrid/any": 1, "cosine/any": 2, "cosineOnly/first": 1,
    "hybridOnly/all": 1, "cosineOnly/all": 1, "afterRejection/all": 1, "afterRejection/first": 0,
  } })
  expect(() => compare(totals, "group", all, missed)).toThrow("Missing semantic")
  for (const bad of ["", "abcd", "abcdeff", "aaabc", "abcez"]) expect(() => score(bad)).toThrow("Incomplete")
  expect(() => page(ids, [])).toThrow("target")
  expect(() => page(ids, ["z"])).toThrow("target")
  expect(page(new Set(["1"]), ["1"], [{ source: "1" }]).all).toBe(1)
  const hit = { source: "private-source", passage: { text: "private passage" } }
  const sample = page(new Set([hit.source]), [hit.source], [hit])
  compare(totals, "sample", sample, sample)
  expect(JSON.stringify(totals)).not.toContain("private")
})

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

test("paired automatic replay separates candidate changes from reference changes", () => {
  const labels = developmentCases()
  expect(labels).toHaveLength(316)
  expect(new Set(labels.map(q => q.query)).size).toBe(316)
  expect(labels.filter(q => !q.source)).toHaveLength(56)
  const check = compareSuggestions()
  const hit = { source: "private source", text: "private passage" }
  expect(() => check.totals()).toThrow("Incomplete")
  check.record(0, "one", [hit], [])
  check.record(0, "two", [hit], [hit])
  check.record(0, "three", [hit], [])
  expect(() => check.record(0, "one", [], [])).toThrow("Duplicate")
  check.record(1, "two", [hit], [])
  expect(() => check.record(1, "two", [hit], [])).toThrow("Unpaired")
  expect(() => check.totals()).toThrow("Incomplete")
  check.record(1, "one", [], [])
  check.record(1, "three", [{ ...hit, score: 0.9 }], [])
  expect(check.totals()).toEqual({ paired: 3, changedCandidates: 2, changedSelections: 1 })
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

test("transfer probes use the same user detail across each cross-language pair", () => {
  for (const [set, size, targets] of [["holdout", 24, 23], ["long", 8, 8]] as const) {
    const { sessions, probes } = transferCases(set)
    expect(sessions).toHaveLength(size)
    expect(probes).toHaveLength(targets * 2)
    for (const { id, title, messages } of sessions) {
      expect(title).toBe("")
      const pair = probes.filter(p => p.source === id)
      if (!pair.length) continue
      expect(pair.map(p => p.group)).toEqual(["translated", "local"])
      expect(pair[0].answer).toBe(pair[1].answer)
      expect(messages.some(m => m.user && m.text.includes(pair[0].answer))).toBeTrue()
    }
  }
})

test("note searches stay within scope and index only titles and bodies", () => {
  const documents = ["a", "b"].map(scope => ({ scope, id: scope, title: "title", body: scope }))
  const q = { scope: "a", group: "pair", text: "question", judgments: [{ id: "a", grade: 1 }] }
  const queries = [q, { ...q, scope: "b", judgments: [] }]
  expect(scopes({ documents, queries })).toEqual([
    { texts: [["a", "title\na"]], probes: [{ query: "question", group: "pair", source: "a", answer: "" }] },
    { texts: [["b", "title\nb"]], probes: [] },
  ])
  expect(() => scopes({ documents, queries: [{ ...q, scope: "b" }] })).toThrow("judgment")
  expect(() => scopes({ documents, queries: [{ ...q, scope: "c" }] })).toThrow("scope")
  expect(() => scopes({ documents: [...documents, documents[0]], queries })).toThrow("Duplicate")
})

test("the pinned passage format keeps aligned prompts out of the retrieval text", () => {
  const sample = (value: string) => `<q cnt="1"><language val="EN"><question group="a">When?</question>
    <answer><answer_string>Tomorrow</answer_string></answer></language>
    <language val="FR" original="TRUE"><question> Quand ? </question>${value}</language></q>`
  expect(passages(sample(""), 2009)).toEqual([])
  expect(passages(sample("<answer><answer_string>%quot</answer_string></answer>"), 2009)).toEqual([])
  expect(passages(sample("<answer><answer_string>%quot%demain%quot%</answer_string></answer>"), 2009))
    .toEqual([{ text: '"demain"', query: "When?", local: "Quand ?", answer: "" }])
  const body = "<paragraph_string>Venez demain.</paragraph_string><exact_answer_string>demain</exact_answer_string>"
  expect(passages(sample(body), 2010)[0]).toEqual({ text: "Venez demain.", query: "When?", local: "Quand ?", answer: "demain" })
  expect(() => passages(sample(body.replace("Venez demain", "Hier")), 2010)).toThrow("Incomplete")
  expect(() => passages(sample(body).replace("When?", "A&amp;B"), 2010)).toThrow("Incomplete")
})

test("the multilingual index keeps one original per question and excludes same-language comparisons", () => {
  const record = (a: string, b: string) => `<q cnt="1"><language val="XY"><question>Q2</question>${b}</language>
    <language val="AB"><question>Q1</question>${a}</language></q>`
  const a = "<answer_string>First</answer_string>", b = "<answer_string>Second</answer_string>"
  const labels = originals(record(a, "") + record("", b) + record("", "<answer_string>%quot</answer_string>"))
  expect(labels).toEqual([
    { language: "AB", text: "First", questions: [["AB", "Q1"], ["XY", "Q2"]] },
    { language: "XY", text: "Second", questions: [["AB", "Q1"], ["XY", "Q2"]] },
  ])
  expect(() => originals(record(a, b))).toThrow("one original")
  expect(() => originals(record("", ""))).toThrow("one original")
  expect(() => originals(record(a, "") + record("", a))).toThrow("Duplicate original")
  expect(() => originals(record(a, "").replace("Q2", ""))).toThrow("Missing translation")

  const scores = (first: number) => ({ first, top5: first, verifiedCitations: 0, rejected: 0 })
  const columns = (ab: number[], xy: number[]) => Object.fromEntries(["find-hybrid", "explore-hybrid"].flatMap(cmd =>
    [[`AB/${cmd}`, ab.map(scores)], [`XY/${cmd}`, xy.map(scores)]]))
  const languages = labels.map(l => l.language)
  const report = mixedScores(languages, columns([1, 0], [1, 0]), columns([1, 1], [0, 0]))
  expect(report.local.current["local/find-hybrid"]).toMatchObject({ n: 2, first: 1 })
  expect(report.scores.AB.current["translated/find-hybrid"]).toMatchObject({ n: 1, first: 0 })
  expect(report.scores.XY.current["translated/find-hybrid"]).toMatchObject({ n: 1, first: 1 })
  expect(report.scores.AB.paired.translated.top5).toMatchObject({ gains: 0, losses: 1 })
  expect(report.scores.XY.paired.translated.top5).toMatchObject({ gains: 1, losses: 0 })
  expect(report.scores.AB.sourceLanguage.first).toMatchObject({ gains: 0, losses: 0 })
  expect(report.scores.XY.sourceLanguage.first).toMatchObject({ gains: 0, losses: 0 })
  expect(() => mixedScores(languages, columns([1], [0, 1]))).toThrow("Unpaired")
})

test("language retries use only the returned page and can recover a hit in a third language", () => {
  const languages = ["A", "B", "A", "B", "A", "C"]
  const blank = () => languages.map(() => [] as string[])
  const orders = { A: blank(), B: blank(), C: blank() }
  orders.A[0] = [..."10235"] // First in B, no majority. Switching loses the local hit.
  orders.B[0] = [..."21345"] // First in A: the original version recovers the target.
  orders.A[5] = [..."10234"] // First in B, even though the target is in C.
  orders.B[5] = [..."10345"]
  orders.B[1] = [..."10234"] // A majority would switch to a rejected query.
  const scores = Object.fromEntries(Object.entries(orders).map(([code, rows]) =>
    [`${code}/find-hybrid`, rows.map((ids, i) => ({
      first: Number(ids[0] === String(i)), top5: Number(ids.includes(String(i))),
      rejected: Number(!ids.length), verifiedCitations: 0,
    }))]))
  const { local, translated } = retries(languages, orders, scores)
  expect(translated.first).toEqual({
    n: 12, initialRejected: 9, attempts: 2, retryRejected: 0, onMiss: 2, correctOnMiss: 1,
    gains: 2, gainsInSource: 1, losses: 0, uniformGains: 1, uniformLosses: 0,
  })
  expect(translated.majority.attempts).toBe(0)
  expect(local.first).toMatchObject({ n: 6, attempts: 1, losses: 1, retryRejected: 0, initialRejected: 4 })
  expect(local.majority).toMatchObject({ n: 6, attempts: 1, losses: 1, retryRejected: 1, uniformGains: 0, uniformLosses: 1 })
  const incomplete = { ...scores }
  delete incomplete["C/find-hybrid"]
  const subset = { A: orders.A, B: orders.B }
  expect(() => retries(languages, subset, incomplete)).toThrow("Missing aligned retry")
  expect(() => retries(languages, subset, scores)).toThrow("Unpaired")
  expect(() => retries(languages, orders, incomplete)).toThrow("Unpaired")
  expect(() => retries(languages, { ...orders, A: [] }, scores)).toThrow("Unpaired")
  orders.A[0][0] = "7"
  expect(() => retries(languages, orders, scores)).toThrow("Invalid retry page")
})

test("paired transfer counts visible answers separately and checks source order", async () => {
  const cases = transferCases("long")
  const matches = new Map(cases.probes.map(p => [p.query, p]))
  const n = matches.size / 2
  const lookup = (visible: boolean, reverse = false) => async (command: string, [q]: string[]) => {
    const { source, answer } = matches.get(q)!
    const expanded = command === "explore-hybrid"
    const hits = [{ source, passage: { text: visible || expanded ? answer : "-" } }, { source: "other", passage: { text: "-" } }]
    return { hits: reverse && expanded ? hits.reverse() : hits }
  }
  const before = await collect(lookup(true), cases)
  const pages: string[][] = []
  const after = await collect(lookup(false), cases, (_, ids) => { pages.push(ids) })
  expect(pages).toEqual(cases.probes.map(p => [p.source, "other"]))
  const report = summarize(after, before)
  expect(report.current["translated/find-hybrid"].first).toBe(n)
  expect(report.current["translated/find-hybrid"].shown).toBe(0)
  expect(report.paired.local.any).toEqual({ gains: 0, losses: n, recovered: n })
  expect(report.sourceLanguage.first).toEqual({ gains: 0, losses: 0, recovered: 0 })
  const unlabeled = await collect(lookup(true), { ...cases, probes: cases.probes.map(p => ({ ...p, answer: "" })) })
  const unmeasured = summarize(unlabeled, unlabeled)
  expect(unmeasured.current["local/find-hybrid"].first).toBe(n)
  expect(unmeasured.current["local/find-hybrid"]).not.toHaveProperty("shown")
  expect(unmeasured.baseline["translated/find-hybrid"]).not.toHaveProperty("any")
  expect(unmeasured.paired.local).not.toHaveProperty("any")
  expect(unmeasured.sourceLanguage).not.toHaveProperty("shown")
  expect(() => summarize(unlabeled, before)).toThrow("markers")
  expect(JSON.stringify(report)).not.toContain(cases.probes[0].answer)
  await expect(collect(lookup(true, true), cases)).rejects.toThrow("source order")
})

test("reformulations depend on visible evidence and never receive the expected source or answer", async () => {
  const query = "Q"
  const label = { query, language: "cross", kind: "translated", answer: "marker", source: "expected" }
  const probe = [label, { ...label, query: "negative", source: "", answer: "", kind: "absent" }]
  const lookup = async (_: string, [q]: string[]) => ({ hits: q === "short"
    ? [{ source: label.source, passage: { text: label.answer } }]
    : [{ source: "other", passage: { text: q }, earlier_user: { text: "earlier" } }] })
  const { requests } = await reformulate(lookup, probe)
  expect(requests).toHaveLength(2)
  const key = requests!.find(r => JSON.parse(r.prompt).question === query)!
  expect(JSON.parse(key.prompt)).toEqual({ question: query, matches: [["Q", "earlier"]] })
  const decisions = Object.fromEntries(requests!.map(r => [r.id, {
    action: "retry" as const, match: 1, short: "short", rewrite: "translation",
  }]))
  const { totals } = await reformulate(lookup, probe, decisions)
  expect(totals!.cross["short/recovered"]).toBe(1)
  expect(totals!.cross["chosen/visible"]).toBe(0)
  expect(totals!.cross["short/containsMarker"]).toBe(0)
  const copy = { ...decisions, [key.id]: { ...decisions[key.id], rewrite: "MARKER" } }
  expect((await reformulate(lookup, probe, copy)).totals!.cross["rewrite/containsMarker"]).toBe(1)
  expect(totals!.absent.retry).toBe(1)
  expect(JSON.stringify(totals)).not.toContain("marker")
  await expect(reformulate(lookup, probe, { ...decisions, stale: decisions[key.id] })).rejects.toThrow("Stale")
  await expect(reformulate(async () => ({ hits: [] }), probe, decisions)).rejects.toThrow("invalid")
  decisions[key.id].match = 2
  await expect(reformulate(lookup, probe, decisions)).rejects.toThrow("invalid")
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
