import { expect, test } from "bun:test"
import { activity } from "../plugin/activity"
import { calibrate, maxCosine } from "../plugin/calibration"
import { recallPolicy, type RecallPolicy } from "../plugin/policy"
import { continuousSubject, subject } from "../plugin/terms"
import { recall, type Hit } from "../plugin/recall"
import { LookupError } from "../plugin/lookup"
import { evidence, replay, suggest } from "../bench/compare"

const query = "पुस्तक 図書館"
const corpus = { documents: 1000, terms: query.split(" ").map(term => ({ term, documents: 5 })) }
const mode = "hybrid-references"
const scores = Array.from({ length: 99 }, (_, i) => i / 100)
const calibration = { documents: 1000, scores }

function hit(source: string, text: string, score: number, rank = 1): Hit {
  return {
    library: "notes", source,
    vector: { ordinal: 1, rank, score },
    passage: { ordinal: 1, text, parts: [{ role: "note", message_id: "body", start: 0, end: Buffer.byteLength(text) }] },
  }
}

function trial(hits: Hit[], policy: RecallPolicy, prior?: string, text = query) {
  return suggest({ query: text, source: "", answer: "", kind: "", result: { hits, corpus } }, policy, prior)
}

test("policy configuration is explicit, bounded and rejects unknown modes", () => {
  expect(recallPolicy(undefined, false)).toEqual({})
  for (const opt of [true, null, [], { context: true }, { weighting: "auto" }, { surprise: [] },
    { calibration: {} }, { reranker: {} }]) expect(() => recallPolicy(opt, mode)).toThrow()
  for (const other of [true, "references", "experimental-hybrid", undefined]) {
    expect(() => recallPolicy({ context: "deduplicate" }, other)).toThrow()
  }
  const policy = recallPolicy({ context: "deduplicate", weighting: "continuous", calibration, reranker: { port: 3900 } }, mode)
  expect(policy.gate).toBeFunction()
  expect(policy.continuous).toBeTrue()
  expect(policy.deduplicate).toBeTrue()
  expect(policy.rerank).toBeFunction()
})

test("calibration rejects unresolvable risk, malformed or oversized samples", () => {
  for (const patch of [{ scores: [] }, { scores: scores.slice(0, 18) }, { scores: Array(8193).fill(0) },
    ...[Infinity, NaN, -1.1, 1.1, "x", null].map(s => ({ scores: [...scores, s] })),
    ...[Infinity, 0, NaN, 1, -1].map(risk => ({ risk })),
    ...[NaN, 0, -1, 10.1].map(documents => ({ documents }))]) {
    expect(() => calibrate({ ...calibration, ...patch })).toThrow()
  }
})

test("empirical tail counts ties, adjusts for growth and preserves profile bounds", async () => {
  const gate = calibrate(calibration)
  expect(gate(0.94, 1000)).toBeFalse()
  expect(gate(0.95, 1000)).toBeTrue()
  expect(gate(0.95, 2000)).toBeFalse()
  expect(gate(0.99, 2000)).toBeTrue()
  expect(gate(0.94, 10)).toBeFalse()
  expect(gate(0.99)).toBeFalse()
  const a = hit("a", "Une bibliothèque", 0.94)
  const b = hit("b", "Un lieu", 0.73, 2)
  expect(maxCosine([b, a])).toBe(0.94)
  expect(await trial([a, b], {})).toHaveLength(1)
  expect(await trial([a, b], { gate })).toHaveLength(0)
  const c = { ...a, vector: undefined, profileVector: { ...a.vector!, eligible: false, score: 0.999 } }
  expect(maxCosine([c, b])).toBe(0.999)
  expect(await trial([c, b], { gate })).toHaveLength(0)
  const exact = { ...hit("x", query, 0.81), lexical: { rank: 1, score: 1, ordinal: 1 } }
  expect(await trial([exact], { gate })).toHaveLength(1)
})

test("weighted coverage tracks relative frequency as an archive grows", () => {
  const terms = ["alpha", "beta", "gamma"]
  for (const documents of [1000, 1_000_000]) {
    const data = { documents, terms: terms.map((term, i) => ({ term, documents: documents * [0.01, 0.2, 0.9][i] })) }
    const model = continuousSubject(terms, data)
    expect(model.focus).toEqual(terms)
    expect(model.covers!(["alpha"])).toBeTrue()
    expect(model.covers!(["beta", "gamma"])).toBeFalse()
    expect(model.coverage!(["alpha", "beta"])).toBeGreaterThan(model.coverage!(["alpha"]))
    if (documents === 1_000_000) expect(subject(terms, [], data).focus).toEqual([])
  }
  expect(continuousSubject(["a", "b"], { documents: 10, terms: [{ term: "a", documents: 9 },
    { term: "b", documents: 10 }] }).focus).toEqual([])
})

test("a current answer suppresses a duplicate without promoting a distractor", async () => {
  const a = hit("a", `${query} — 17`, 0.96)
  const b = hit("b", `${query} — 18`, 0.9, 2)
  const policy = { deduplicate: true }
  expect(await trial([a, b], policy, `Already here:\n${query}   — 17`)).toEqual([])
  expect((await trial([a, b], policy, b.passage.text)).map(x => x.source)).toEqual(["a"])
  expect(await trial([a, b], policy, `${query} — 177`)).toHaveLength(2)
  expect(await trial([a, b], {}, a.passage.text)).toHaveLength(2)
})

test("one rerank reorders admissible evidence only, preserving exact identifiers and fallback", async () => {
  const a = hit("a", `${query} A`, 0.96)
  const b = hit("b", `${query} B`, 0.9, 2)
  const other = hit("other", "unrelated text", 0.63, 3)
  const calls: unknown[] = []
  const policy: RecallPolicy = { rerank: async (q, docs) => { calls.push([q, docs]); return [-1, 2] } }
  const result = await trial([a, b, other], policy)
  expect(calls).toEqual([[query, [a.passage.text, b.passage.text]]])
  expect(result.map(r => r.source)).toEqual(["b", "a"])
  for (const scores of [undefined, [0, 0]]) {
    expect((await trial([a, b], { rerank: async () => scores })).map(r => r.source)).toEqual(["a", "b"])
  }
  await trial([a, hit("c", `${query} token=example`, 0.9, 2)], policy)
  await trial([a, b], { ...policy, deduplicate: true }, b.passage.text)
  await trial([a, b], policy, undefined, "AX714")
  expect(calls).toHaveLength(1)
})

test("benchmark separates evidence recall from an answer marker or complete coverage", () => {
  const docs = [{ source: "wrong", text: "answer" }, { source: "right", text: "partial" }]
  expect(evidence(docs, ["right", "other"], "answer"))
    .toEqual({ refs: 2, any: 1, first: 0, hit: 1, all: 0, marker: 0, unrelated: 1 })
})

test("snippets are explicit, bounded and attributable to one complete author span", async () => {
  const prompt = "guide vélo"
  const sentence = "Le guide vélo détaille le trajet."
  const reply = "Un guide vélo imaginaire."
  const user = { message_id: "u", role: "user", start: 0, end: Buffer.byteLength(sentence) }
  const assistant = { message_id: "a", role: "assistant", start: 0, end: Buffer.byteLength(reply) }
  const candidate = {
    ...hit("first", "", 0.94),
    passage: { ordinal: 1, text: sentence + "\n" + reply, parts: [user, assistant] },
    lexical: { rank: 1, ordinal: 1, score: 2 },
  }
  const archive = { documents: 1000, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  async function send(hits: Hit[], policy: RecallPolicy = { snippets: true }, corpus = archive) {
    const row = { query: prompt, source: "", answer: "", kind: "", result: { hits, corpus } }
    return (await suggest(row, policy))[0]?.quote
  }
  expect(await send([candidate])).toBe(sentence)
  expect(await send([candidate], {})).toBeUndefined()
  expect(await send([{ ...candidate, source: "x".repeat(178) }])).toBeUndefined()
  expect(await send([candidate, { ...candidate, source: "other" }])).toBeUndefined()
  for (const change of [{ role: "assistant" }, { continues: true }, { start: 1 }, { end: user.end + 1 }]) {
    expect(await send([{ ...candidate, passage: { ...candidate.passage, parts: [{ ...user, ...change }, assistant] } }])).toBeUndefined()
  }
  const suspect = hit("key", `${sentence} token=example`, 0.96)
  expect(await send([suspect])).toBeUndefined()
  const note = hit("gear", `Intro. ${sentence} Autre phrase.`, 0.93)
  expect(await send([note])).toBe(sentence)
  expect(await send([note], { snippets: true }, { documents: 0, terms: [] })).toBeUndefined()
  expect(() => recallPolicy({ snippets: 1 }, mode)).toThrow()
})

test("per-reference snippets preserve both IDs and spend the remaining bytes in rank order", async () => {
  const a = hit("a", `${query} 17.`, 0.96)
  const b = hit("b", `${query} 18.`, 0.93, 2)
  const policy = recallPolicy({ snippets: "per-reference" }, mode)
  expect(() => recallPolicy({ snippets: "both" }, mode)).toThrow()
  const extract = async (hits: Hit[], options: RecallPolicy, prior?: string) =>
    (await trial(hits, options, prior)).map(d => [d.source, d.quote])
  expect(await extract([a, b], {})).toEqual([["a", undefined], ["b", undefined]])
  expect(await extract([a, b], { snippets: true })).toEqual([["a", undefined], ["b", undefined]])
  expect(await extract([a, b], policy)).toEqual([["a", a.passage.text], ["b", b.passage.text]])
  const first = hit("c", `${query} ${"旅".repeat(22)}.`, 0.97)
  expect(await extract([first, b], policy)).toEqual([["c", first.passage.text], ["b", undefined]])
  const hidden = hit("d", `${query} token=example`, 0.99)
  expect(await extract([hidden, b], policy)).toEqual([["d", undefined], ["b", b.passage.text]])
  const longer = hit("e", `Intro. ${a.passage.text} More.`, 0.97)
  expect(await extract([longer, b], { ...policy, deduplicate: true }, a.passage.text))
    .toEqual([["e", undefined], ["b", b.passage.text]])
  const longIDs = [a, b].map((h, i) => ({ ...h, source: String(i).repeat(74) }))
  expect(await extract(longIDs, policy)).toEqual(longIDs.map(h => [h.source, undefined]))
})

test("a second eligible sentence can fit after the first exceeds the remaining bytes", async () => {
  const prompt = "guide vélo"
  const short = "Guide vélo ici."
  const long = `Guide vélo ${"旅".repeat(34)}.`
  const escaped = `Guide vélo ${'"'.repeat(52)}.`
  const archive = { documents: 1000, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  const b = hit("b".repeat(30), short, 0.9, 2)
  const policy = { snippets: "per-reference", deduplicate: true } as const
  for (const sentence of [long, escaped, "Guide vélo déjà vu."]) {
    const a = hit("a".repeat(30), `${sentence} ${short}`, 0.96)
    const row = { query: prompt, kind: "", answer: "", result: { hits: [a, b], corpus: archive } }
    const result = await suggest(row, policy, "Guide vélo déjà vu.")
    expect(result.map(r => r.source)).toEqual([a.source, b.source])
    expect(result[0].quote).toBe(short)
  }
})

test("repeated sentences across two references take space only once", async () => {
  const prompt = "guide vélo"
  const line = "Guide vélo ici."
  const a = hit("a", line, 0.96)
  const corpus = { documents: 1000, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  const refs = async (second: string) => {
    const row = { query: prompt, kind: "", answer: "", result: { hits: [a, hit("b", second, 0.9, 2)], corpus } }
    return (await suggest(row, { snippets: "per-reference", deduplicate: true })).map(d => [d.source, d.quote])
  }
  expect(await refs(line)).toEqual([["a", line], ["b", undefined]])
  expect(await refs("Guide ve\u0301lo  ici. Guide vélo ailleurs.")).toEqual([["a", line], ["b", "Guide vélo ailleurs."]])
})

test("quoted passages use the author's context ID in the request, activity and previews", async () => {
  const prompt = "guide vélo"
  const archive = { documents: 1000, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  const sources = ["a", "b"]
  const hits = sources.map((source, i) => {
    const user = `Guide vélo ${source}.`
    const reply = "Un guide vélo imaginaire."
    return {
      ...hit(source, "", 0.96 - i / 100, i + 1),
      passage: { ordinal: 1, text: `${reply}\n${user}`, parts: [
        { message_id: `a-${source}`, role: "assistant", start: 0, end: Buffer.byteLength(reply) },
        { message_id: `u-${source}`, role: "user", start: 0, end: Buffer.byteLength(user) },
      ] },
      lexical: { rank: i + 1, ordinal: 1, score: 2 },
    }
  })
  const log = activity()
  const hooks = recall(async () => ({ hits, corpus: archive }), async () => true, [], true, log.suggested,
    mode, false, undefined, 500, { snippets: "per-reference" })
  const sessionID = "test"
  hooks.prompt({ sessionID, messageID: "q", prompt: { text: prompt } } as Parameters<typeof hooks.prompt>[0])
  const messages = [{ role: "user", id: "q", content: [{ type: "text", text: prompt }] }]
  await hooks.context({ sessionID, messages, tools: { memory_read: {} } } as unknown as Parameters<typeof hooks.context>[0])
  const block = messages[0].content[0].text
  expect(Buffer.byteLength(block)).toBeLessThanOrEqual(300)
  const refs = sources.map(source => ({ library: "notes", source, context: `u-${source}` }))
  expect(log.list(sessionID)[0].suggested).toEqual(refs)
  expect(log.previews(sessionID, "q").map(item => item.ref)).toEqual(refs)
  expect(block.trim().split("\n").slice(1).map(s => JSON.parse(s))).toEqual(refs.map(ref => ({
    ...ref, role: "user", quote: `Guide vélo ${ref.source}.`,
  })))
})

test("numbered topics require the subject even when a number outweighs every other term", async () => {
  const terms = ["my", "order", "503"]
  const corpus = { documents: 10_000, terms: terms.map((term, i) => ({ term, documents: [6000, 1000, 1][i] })) }
  const policy = { continuous: true, snippets: true }
  const run = (text: string) => suggest({ query: terms.join(" "), answer: "", kind: "",
    result: { hits: [hit("n", text, 0.96)], corpus } }, policy)
  expect(await run("My 503 bus leaves at noon.")).toEqual([])
  expect((await run("Order 503 ships tomorrow."))[0]?.quote).toBe("Order 503 ships tomorrow.")
})

test("deduplicate a quoted sentence inside a longer note and retain its reference", async () => {
  const line = `${query} — 17.`
  const a = hit("a", `Intro. ${line} More.`, 0.96)
  const policy = { snippets: true, deduplicate: true }
  expect((await trial([a], policy))[0].quote).toBe(line)
  const again = await trial([a], policy, line)
  expect(again[0].source).toBe("a")
  expect(again[0].quote).toBeUndefined()
})

test("duplicate passages and quotes can have sentence boundaries without surrounding spaces", async () => {
  const prompt = "図書館 休館"
  const monday = "図書館の休館日は月曜です。"
  const tuesday = "図書館の休館日は火曜です。"
  const prior = `予定を確認しました。${monday}変更はありません。`
  const corpus = { documents: 200, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  const run = (text: string, visible = prior) => suggest({
    query: prompt, kind: "", answer: "", result: { hits: [hit("hours", text, 0.96)], corpus },
  }, { snippets: true, deduplicate: true }, visible)
  expect(await run(monday)).toEqual([])
  expect(await run(monday + "変更はありません。")).toEqual([])
  expect((await run(monday + tuesday))[0].quote).toBe(tuesday)
  expect((await run(tuesday))[0].quote).toBe(tuesday)
  expect((await run(monday, `別の${monday}`))[0].quote).toBe(monday)
  expect(await run(monday, `別の${monday}${monday}`)).toEqual([])
})

test("sensitive fields preclude either forwarding path and exact IDs keep their order", async () => {
  const a = hit("a", `${query} with {"password":"example"}.`, 0.96)
  const b = hit("b", `${query} — 18`, 0.87, 2)
  let calls = 0
  const policy: RecallPolicy = { snippets: true, rerank: async () => { calls++; return [-1, 2] } }
  expect((await trial([a], policy))[0].quote).toBeUndefined()
  await trial([a, b], policy)
  const codes = ["a", "b"].map((id, i) => ({ ...hit(id, `AX714 ${id}`, 0.98 - i / 10, i + 1),
    lexical: { rank: i + 1, score: 1, ordinal: 1 } }))
  expect((await trial(codes, policy, undefined, "AX714")).map(d => d.source)).toEqual(["a", "b"])
  expect(calls).toBe(0)
})

test("the model sees the cited user sentence on retries, never the Desktop preview or fallback text", async () => {
  const sentence = "Le guide vélo décrit le trajet."
  const reply = "Un guide vélo imaginaire."
  const text = `${sentence}\n${reply}`
  const candidate = {
    ...hit("first", text, 0.94),
    passage: { ordinal: 1, text, parts: [
      { message_id: "u", role: "user", start: 0, end: Buffer.byteLength(sentence) },
      { message_id: "a", role: "assistant", start: 0, end: Buffer.byteLength(reply) },
    ] },
    lexical: { rank: 1, ordinal: 1, score: 2 },
  }
  const prompt = "guide vélo"
  const corpus = { documents: 1000, terms: prompt.split(" ").map(term => ({ term, documents: 2 })) }
  for (const fallback of [false, true]) {
    const calls: boolean[] = []
    const hooks = recall(async (_, __, ___, hybrid) => {
      calls.push(hybrid)
      if (fallback && hybrid) throw new LookupError("unavailable")
      return { hits: [{ ...candidate, source: "current" }, candidate], corpus }
    }, async () => true, [], false, undefined, mode, false, undefined, 500, { snippets: true })
    hooks.prompt({ sessionID: "current", messageID: "q", prompt: { text: prompt } } as Parameters<typeof hooks.prompt>[0])
    for (let attempt = 0; attempt < 2; attempt++) {
      const messages = [{ role: "user", id: "q", content: [{ type: "text", text: prompt }] }]
      await hooks.context({ sessionID: "current", messages, tools: { memory_read: {} } } as unknown as Parameters<typeof hooks.context>[0])
      const [block, original] = messages[0].content
      expect(original.text).toBe(prompt)
      expect(block.text).not.toContain(reply)
      expect(Buffer.byteLength(block.text)).toBeLessThanOrEqual(300)
      const ref = JSON.parse(block.text.trim().split("\n")[1])
      expect(ref.source).toBe("first")
      if (fallback) expect(ref.quote).toBeUndefined()
      else expect(ref).toEqual({ library: "notes", source: "first", context: "u", role: "user", quote: sentence })
    }
    expect(calls).toEqual(fallback ? [true, false] : [true])
  }
})

test("order bounds keep rejected passages out and count gains and losses separately", async () => {
  const a = hit("a", "पुस्तक A", 0.96)
  const b = hit("b", "図書館 B", 0.86, 2)
  const hidden = hit("hidden", query, 0.6, 3)
  a.lexical = a.vector
  b.lexical = b.vector
  const row = { query, answer: "", kind: "probe", result: { hits: [a, b, hidden], corpus } }
  const { totals } = await replay(["a", "b", "hidden"].map(source => ({ ...row, source })))
  expect(totals["continuous/positive"].hit).toBe(1)
  expect(totals["order/positive"]).toEqual({
    n: 3, called: 3, documents: 6, bestFirst: 2, bestHit: 2, worstHit: 0, bestComplete: 2,
  })
  const { totals: changed, rerank } = await replay(["a", "b", "hidden"].map(source => ({ ...row, source })),
    async (_, __, ___, deadline) => {
      expect(deadline - performance.now()).toBeLessThan(500)
      return [0, 1]
    }, 500)
  expect(rerank.budgetMs).toBe(500)
  expect(rerank.calls).toBe(3)
  expect(rerank.responses).toBe(3)
  expect(changed["reordered/positive"]).toEqual({ n: 3, firstChanged: 3, gains: 1, losses: 1 })
})
