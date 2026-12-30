import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { candidates, replayEncoder, withIndex } from "../bench/capture"
import { controlled, firstPage, ftsQuery } from "../bench/controlled"
import { LookupError } from "../plugin/lookup"
import { changes, conversation, expandedEvidence, filteredEvidence, manualEvidence, pageBytes, partition, pool, primaryDigest,
  replacementChanges, sourceEvidence, summarizeRun, tiedLeaders, verifyReads } from "../bench/earlier"
import { alignTranslations } from "../bench/translations"
import { checkDialogs, verifyCapture } from "../bench/locomo-data"
import { chooseSource, distinctQuestions, selectionChange } from "../bench/compare"
import { gates, growthOrder } from "../bench/growth"
import { clippedTurns, clipSession, evaluate, examples, ndcg, recalls } from "../bench/longmemeval"
import { assess, location, medianFirstRecent, paired, questionOrder, scorePairs, sources, spanMatches } from "../bench/msbench"
import { align } from "../bench/published"
import { rank, rankings } from "../bench/rank"
import { shortlists } from "../bench/shortlist"

test("manual comparisons retain blank positions, reject dropped results and count rejected queries as misses", async () => {
  const ids = new Set(["0", "2", "3"])
  const lookup = (...sources: string[]) => async (command: string, args: string[]) => {
    expect([command, args]).toEqual(["find-hybrid", ["q?"]])
    return { hits: sources.map(source => ({ source })) }
  }
  expect(await firstPage(lookup("3", "0", "2"), "q?", ids)).toEqual([3, 0, 2])
  for (const bad of [["0", "3"], ["0", "2", "2"], ["0", "1", "3"]]) {
    await expect(firstPage(lookup(...bad), "q?", ids)).rejects.toThrow("manual ranking")
  }
  const all = ["0", "1", "2", "3", "4", "5"]
  expect(await firstPage(lookup(...all.slice(1)), "q?", new Set(all))).toEqual([1, 2, 3, 4, 5])
  for (const bad of [all.slice(2), all]) {
    await expect(firstPage(lookup(...bad), "q?", new Set(all))).rejects.toThrow("manual ranking")
  }
  const reject = async () => { throw new LookupError("invalid_query") }
  expect(await firstPage(reject, "q", ids)).toEqual([])
  const down = async () => { throw new LookupError("unavailable") }
  await expect(firstPage(down, "q", ids)).rejects.toThrow("Unavailable")
})

test("turn feedback shares the joined cap and sends only the visible user text", async () => {
  const row = {
    question_id: "q", question: "where", question_type: "test",
    haystack_session_ids: ["answer", "other", "empty"],
    haystack_sessions: [
      [{ role: "user", content: "川", has_answer: true }, { role: "assistant", content: "excluded" },
        { role: "user", content: "été", has_answer: false }, { role: "user", content: "later", has_answer: false }],
      [{ role: "user", content: "A" }, { role: "user", content: "B" }], [],
    ],
  }
  const { documents } = examples(row, "session")
  for (let limit = 0; limit <= 16; limit++) {
    const capped = documents.map(text => clipSession(text, limit))
    expect(clippedTurns(row, capped).map(parts => parts.join(" "))).toEqual(capped)
  }
  const options = { limit: 6, compare: true, feedback: true, turns: true }
  const order = [0, 1]
  const scores = { keyword: [], vector: order, whole: order, hybrid: order, balanced: order,
    passage_terms: order, whole_terms: order, related: order, expanded: order, whole_coverage: order, supported: [1, 0] }
  const result = await evaluate([row], "session", { ...options, capture: async (texts, query, turns) => {
    expect(query).toBe("where")
    expect(texts).toEqual(["川 é", "A B", ""])
    expect(turns).toEqual([["川", "é"], ["A", "B"], []])
    return { ...scores, joint_supported: order, chunk_mix: [1, 0], joint_coverage: order }
  } })
  expect(result.jointVs!["supported/all@1"]).toEqual({ gains: 1, losses: 0 })
  expect(result.jointVs!["chunk_mix/all@1"]).toEqual({ gains: 1, losses: 0 })
  expect(result.jointVs!["joint_coverage/all@5"]).toEqual({ gains: 0, losses: 0 })
  await expect(evaluate([row], "session", { ...options, capture: async () => scores })).rejects.toThrow("Missing turn rankings")
  await expect(evaluate([row], "turn", options)).rejects.toThrow("controlled session")
  await expect(evaluate([row], "session", { turns: true })).rejects.toThrow("controlled session")
})

test("paired session scores cap both rankers, keep rejections and respect the manual page limit", async () => {
  const docs = ["abcé", "abcde", "a", "b", "c", "d"]
  const rows = ["ok", "rejected"].map((question, i) => ({
    question_id: `q${i}`, question, question_type: "test",
    haystack_session_ids: docs.map((_, j) => j ? String(j) : "answer"),
    haystack_sessions: docs.map((content, j) => [{ role: "user", content, has_answer: j === 0 }]),
  }))
  const check = (texts: string[]) => expect(texts).toEqual(["abc", "abcd", "a", "b", "c", "d"])
  const order = [0, 1, 2, 3, 4, 5]
  const totals = await evaluate(rows, "session", {
    limit: 4, compare: true, feedback: true,
    capture: async texts => {
      check(texts)
      return { keyword: [], vector: order, whole: order, hybrid: order, balanced: order.toReversed(),
        passage_terms: order, whole_terms: order, related: order, expanded: order.toReversed(),
        whole_coverage: order.toReversed(), supported: order }
    },
    manual: async (texts, q) => {
      check(texts)
      const page = q === "ok" ? order.slice(0, 5) : []
      return { manual: page, manualBalanced: page }
    },
  })
  expect(docs[0]).toBe("abcé")
  expect(totals.cap).toEqual({ bytes: 4, clipped: 4, targets: 2, questions: 2 })
  expect([totals.scored, totals.rejected, totals.counts["manual/all@5"], totals.ndcg["manual@5"]]).toEqual([2, 1, 1, 0.5])
  expect(totals.hybridVs["manual/all@5"]).toEqual({ gains: 1, losses: 0 })
  expect(totals.manualVs!["hybrid/all@5"]).toEqual({ gains: 0, losses: 1 })
  expect(totals.manualBalancedVs!["balanced/all@5"]).toEqual({ gains: 1, losses: 0 })
  expect(totals.relatedVs!["manualBalanced/all@5"]).toEqual({ gains: 1, losses: 0 })
  expect(totals.expandedVs!["related/all@5"]).toEqual({ gains: 0, losses: 2 })
  expect(totals.supportedVs!["whole_coverage/all@5"]).toEqual({ gains: 2, losses: 0 })
  await expect(evaluate(rows, "session", { feedback: true })).rejects.toThrow("Missing session feedback")
  expect(totals.counts["manual/all@10"]).toBeUndefined()
  expect(totals.manualVs!["hybrid/any@10"]).toBeUndefined()
  expect(totals.ndcg["manualBalanced@10"]).toBeUndefined()
  expect(totals.counts["hybrid/all@10"]).toBe(2)
})

test("the controlled search uses the same nonblank positions, literal terms and one-based fusion ranks", () => {
  expect(ftsQuery('a-b*("c")^{a}:+~\\山')).toBe('"a" OR "b" OR "c" OR "a" OR "山"')
  expect(ftsQuery("é ".repeat(110)).split(" OR ")).toHaveLength(100)
  expect(ftsQuery("a".repeat(9999) + "é")).toBe('"' + "a".repeat(9999) + '"')
  const docs = ["tram", " ", "ferry", "boat"]
  expect(controlled(docs, "ferry", [0, 2, 3])).toEqual({ fts: [2], icmStyle: [2, 0, 3] })
  expect(controlled(docs, "bus", [3, 0, 2])).toEqual({ fts: [], icmStyle: [3, 0, 2] })
  expect(controlled(docs, "ferry", [0, 2, 3], [3, 2, 0])).toEqual({
    fts: [2], icmStyle: [2, 0, 3], icmWhole: [2, 3, 0],
  })
  expect(() => controlled(docs, "ferry", [0, 2, 3], [2, 0, 1])).toThrow()
  expect(controlled(["rail", "rail"], "rail", [1, 0])).toEqual({ fts: [0, 1], icmStyle: [0, 1] })
  const ten = Array(11).fill("train")
  expect(controlled(ten, "train", ten.map((_, i) => i)).fts.slice(0, 4)).toEqual([0, 1, 10, 2])
  for (const ids of [[0, 2], [0, 2, 2], [1, 2, 3], [0, 2, 4]]) {
    expect(() => controlled(docs, "ferry", ids)).toThrow()
  }
  const large = Array(101).fill("train")
  expect(() => controlled(large, "train", large.map((_, i) => i))).toThrow()
})

test("the controlled tie-break prefers the better individual rank before the ID", () => {
  const docs = Array(24).fill("train")
  // Place the ID sorted later by string at FTS rank three.
  docs[1] = "train train train"
  docs[3] = "train train train"
  docs[8] = "train train"
  const vector = docs.map((_, i) => i)
  // Equal RRF: ranks 3 and 24 against two ranks of 12.
  const { fts } = controlled(docs, "train", vector)
  const a = fts[2], b = fts[11]
  expect(String(a) > String(b)).toBe(true)
  const order = fts.slice().reverse()
  order.splice(order.indexOf(a), 1)
  order.splice(order.indexOf(b), 1)
  order.splice(11, 0, b)
  order.push(a)
  const { icmStyle } = controlled(docs, "train", order)
  expect(icmStyle.indexOf(a)).toBeLessThan(icmStyle.indexOf(b))
})

test("temporary daemons accept a port or resolve a profile before changing directories", () => {
  for (const n of ["1", "9932", "65535"]) expect(replayEncoder(n)).toBe(n)
  expect(replayEncoder("@my profile.json")).toBe("@" + join(process.cwd(), "my profile.json"))
  expect(replayEncoder("@/profiles/test.json")).toBe("@/profiles/test.json")
  for (const bad of ["", "@", "@a\0b", "0", "012", "65536", "1.5", "-1"]) {
    expect(() => replayEncoder(bad)).toThrow()
  }
})

test("offline captures retry a timed-out query once and stop on persistent or unrelated errors", async () => {
  const calls: string[][] = []
  for (const code of ["timeout", "queue_timeout"] as const) {
    calls.length = 0
    const reply = { hits: [] }
    expect(await candidates(async (command, args, _, deadline) => {
      calls.push([command, ...args])
      expect(deadline).toBeGreaterThan(performance.now())
      if (calls.length === 1) throw new LookupError(code)
      return reply
    }, "train")).toBe(reply)
    expect(calls).toEqual([["suggest-hybrid", "train"], ["suggest-hybrid", "train"]])
  }
  for (const code of ["timeout", "invalid_query", "cancelled", "encoder"] as const) {
    calls.length = 0
    const failure = new LookupError(code)
    await expect(candidates(async (command, args) => {
      calls.push([command, ...args])
      throw failure
    }, "train", "suggest")).rejects.toBe(failure)
    expect(calls).toEqual(Array(code === "timeout" ? 2 : 1).fill(["suggest", "train"]))
  }
})

test("manual enrichment counts each message once and excludes replies from earlier evidence", () => {
  const passage = (message_id: string, role = "user") => ({ parts: [{ message_id, role }] })
  const hit = {
    passage: passage("a", "assistant"), other_passage: passage("b"), earlier_user: passage("c"),
    second_match: { passage: passage("d") }, before: [passage("b")], after: [passage("e")],
  }
  const result = manualEvidence([hit], ["c", "b", "d", "e"])
  expect(result).toEqual({ primary: 1, enriched: 1, complete: 0, enrichedComplete: 1,
    userEvidence: 0, userPrimary: 0, userEnriched: 0,
    fragments: 1, labeled: 1, bytes: Buffer.byteLength(`,"earlier_user":${JSON.stringify(hit.earlier_user)}`) })
  expect(primaryDigest([hit])).toBe(primaryDigest([{ ...hit, earlier_user: passage("other") }]))
  const another = { ...hit, passage: passage("other") }
  expect(primaryDigest([hit, another])).not.toBe(primaryDigest([another, hit]))
  expect(primaryDigest([hit])).not.toBe(primaryDigest([{ ...hit, before: [] }]))
  expect(manualEvidence([hit], ["a", "c"], new Set(["c"]))).toMatchObject({
    userEvidence: 1, userPrimary: 0, userEnriched: 1, primary: 1, enriched: 1,
  })
  expect(manualEvidence([hit], ["c"]).primary).toBe(0)
  expect(manualEvidence([hit], ["b", "d", "e"]).complete).toBe(1)
  expect(() => manualEvidence([{ ...hit, earlier_user: hit.passage }], ["a"])).toThrow()
})

test("manual comparisons separate gains, losses and recoveries with broader context", () => {
  expect(changes([0, 1, 1, 1], [1, 0, 0, 1], [1, 1, 0, 1])).toEqual({ gains: 1, losses: 2, recovered: 1 })
  expect(changes([0, 1, 1, 1], [1, 0, 0, 1], [1, 1, 0, 1], [1, 2, 1]))
    .toEqual({ gains: 1, losses: 2, recovered: 1, byHistory: [1, -2, 0] })
  expect(() => changes([0], [1], [1], [])).toThrow("Unpaired histories")
  expect(() => changes([1], [], [])).toThrow()
})

test("several gold messages can point to the same source, and the source alone earns no message credit", () => {
  const sources = new Map([["a", "s1"], ["b", "s1"], ["c", "s2"]])
  const hits = [{ source: "s3" }, { source: "s1" }]
  expect(sourceEvidence(hits, ["a", "b"], sources)).toEqual({ sourceFirst: 0, sourceAny: 1, sourceAll: 1, sourceNdcgAt5: 1 })
  expect(sourceEvidence(hits, ["a", "c"], sources)).toEqual({ sourceFirst: 0, sourceAny: 1, sourceAll: 0, sourceNdcgAt5: 0.5 })
  expect(sourceEvidence([], ["c"], sources)).toEqual({ sourceFirst: 0, sourceAny: 0, sourceAll: 0, sourceNdcgAt5: 0 })
  expect(() => sourceEvidence([hits[1], hits[1]], ["b"], sources)).toThrow("Duplicate source")
  expect(() => sourceEvidence(hits, ["unknown"], sources)).toThrow()
  expect(() => sourceEvidence(hits, [], sources)).toThrow()
})

test("source ranking discounts late hits and ignores the unranked reserve", () => {
  const hits = ["a", "b", "c", "d", "e", "f"].map(source => ({ source }))
  const sources = new Map([["one", "c"], ["two", "f"]])
  expect(sourceEvidence(hits, ["one", "two"], sources).sourceNdcgAt5).toBeCloseTo(0.5 / Math.log2(3), 9)
})

test("source nDCG includes rejected queries in each command and category", () => {
  const totals = {
    find: { n: 4, rejected: 2, sourceNdcgAt5: 1.5 },
    "find-hybrid": { n: 4, rejected: 4, sourceNdcgAt5: 0 },
  }
  const byType = { find: { a: { n: 3, sourceNdcgAt5: 1.5 }, b: { n: 1, sourceNdcgAt5: 0 } } }
  summarizeRun({ totals, byType, times: { find: [3, 1] } })
  expect(totals.find).toMatchObject({ sourceNdcgAt5: 0.375, p50Ms: 1, p95Ms: 3 })
  expect(totals["find-hybrid"]).toEqual({ n: 4, rejected: 4, sourceNdcgAt5: 0 })
  expect([byType.find.a.sourceNdcgAt5, byType.find.b.sourceNdcgAt5]).toEqual([0.5, 0])
})

test("filtered results count a replacement only on pages with a non-target to hide", () => {
  const sources = new Map([["a", "s1"], ["b", "s2"]])
  const hit = (source: string, message_id: string) => ({
    library: "chat", source, passage: { parts: [{ message_id, role: "user" }] },
  })
  const first = hit("s1", "a"), extra = hit("s2", "b")
  const page = [first, hit("s3", "c")]
  const score = (reserve?: typeof extra) => filteredEvidence(page, reserve, ["a", "b"], sources)
  expect(score(extra)).toEqual({ filterable: 1, filled: 1, filteredSources: 0, filledSources: 1,
    filteredMessages: 0, filledMessages: 1 })
  expect(score(hit("s2", "other"))).toMatchObject({ filledSources: 1, filledMessages: 0 })
  expect(score()).toMatchObject({ filterable: 1, filled: 0, filledSources: 0 })
  expect(score({ ...page[1], library: "archive" })).toMatchObject({ filled: 0 })
  expect(() => score(first)).toThrow("Duplicate reserve")
  expect(filteredEvidence([first], extra, ["a", "b"], sources)).toEqual({ filterable: 0 })
  expect(filteredEvidence([], extra, ["a", "b"], sources)).toEqual({ filterable: 0 })
  expect(page).toHaveLength(2)
})

test("optional exploration can complete a page even when every ranked source is relevant", () => {
  const sources = new Map([["a", "s1"], ["b", "s2"]])
  const passage = (message_id: string) => ({ parts: [{ message_id, role: "user" }] })
  const first = { library: "chat", source: "s1", passage: passage("a") }
  const reply = { library: "chat", source: "s2", passage: passage("other") }
  const hits = [first]
  const gold = ["a", "b"]
  expect(expandedEvidence(hits, undefined, gold, sources)).toEqual({
    reserveOffered: 0, expandedSourceAny: 1, expandedSourceAll: 0, expandedMessageAny: 1, expandedMessageAll: 0,
  })
  expect(expandedEvidence(hits, reply, gold, sources)).toMatchObject({
    reserveOffered: 1, expandedSourceAll: 1, expandedMessageAll: 0,
  })
  expect(expandedEvidence(hits, { ...reply, earlier_user: passage("b") }, gold, sources)).toEqual({
    reserveOffered: 1, expandedSourceAny: 1, expandedSourceAll: 1, expandedMessageAny: 1, expandedMessageAll: 1,
  })
  expect(expandedEvidence([], undefined, gold, sources)).toEqual({
    reserveOffered: 0, expandedSourceAny: 0, expandedSourceAll: 0, expandedMessageAny: 0, expandedMessageAll: 0,
  })
  expect(() => expandedEvidence(hits, first, gold, sources)).toThrow("Duplicate reserve")
  expect(hits).toEqual([first])
})

test("a reserve alone can supply the first matching source and message", () => {
  const hit = (source: string, message_id: string) => ({
    library: "chat", source, passage: { parts: [{ message_id, role: "user" }] },
  })
  const hits = [hit("s3", "c")]
  const sources = new Map([["a", "s1"], ["b", "s2"]])
  const reserve = hit("s2", "b")
  expect(expandedEvidence(hits, undefined, ["b"], sources)).toMatchObject({
    expandedSourceAny: 0, expandedMessageAny: 0,
  })
  expect(expandedEvidence(hits, reserve, ["a"], sources)).toEqual({
    reserveOffered: 1, expandedSourceAny: 0, expandedSourceAll: 0, expandedMessageAny: 0, expandedMessageAll: 0,
  })
  expect(expandedEvidence(hits, reserve, ["b"], sources)).toEqual({
    reserveOffered: 1, expandedSourceAny: 1, expandedSourceAll: 1, expandedMessageAny: 1, expandedMessageAll: 1,
  })
  expect(expandedEvidence(hits, reserve, ["a", "b"], sources)).toEqual({
    reserveOffered: 1, expandedSourceAny: 1, expandedSourceAll: 0, expandedMessageAny: 1, expandedMessageAll: 0,
  })
})

test("reserve overhead counts the optional field and its UTF-8 content even without a vacancy", () => {
  const hits = [{ library: "chat", source: "one", passage: { parts: [] } }]
  const reserve = { ...hits[0], source: "été" }
  const hitsBytes = Buffer.byteLength(JSON.stringify({ hits }))
  expect(pageBytes(hits)).toEqual({ hitsBytes, reserveBytes: 0 })
  expect(pageBytes(hits, reserve)).toEqual({
    hitsBytes, reserveBytes: Buffer.byteLength(`,"reserve":${JSON.stringify(reserve)}`),
  })
})

test("paired replacements separate gains and losses and skip changed primary pages", () => {
  const miss = { page: "same", sources: 0, messages: 0 }
  const session = { ...miss, choice: "one", sources: 1 }
  const complete = { ...session, messages: 1 }
  const before = [miss, session, miss, undefined, complete]
  const after = [complete, miss, { ...complete, page: "another" }, complete, undefined]
  expect(replacementChanges(before, after)).toEqual({
    comparable: 2, changedChoice: 2, sources: { gains: 1, losses: 1 }, messages: { gains: 1, losses: 0 },
  })
  expect(() => replacementChanges(before, after.slice(1))).toThrow("Unpaired")
})

test("the replacement can change without changing coverage and vice versa", () => {
  const a = { page: "same", choice: "one", sources: 1, messages: 0 }
  const b = { ...a, choice: "two" }
  expect(replacementChanges([a, b], [b, { ...b, messages: 1 }])).toEqual({
    comparable: 2, changedChoice: 1, sources: { gains: 0, losses: 0 }, messages: { gains: 1, losses: 0 },
  })
})

test("translated questions align by id, carry original labels and exclude unchanged controls", () => {
  const original = ["train", "plane", "boat"].map((question, i) => ({
    question_id: String(i), question_type: "one", question, answer_session_ids: [`s${i}`],
    haystack_session_ids: [`s${i}`], haystack_sessions: [[{ role: "user", content: question }]],
  }))
  const a = { id: "2", type: "one", question: "船", original: "boat", sessions: ["s2"] }
  const b = { id: "0", type: "one", question: "列車" }
  expect(alignTranslations(original, [a, { ...b, id: "1", question: "plane" }, b]))
    .toEqual([{ ...original[0], question: b.question }, { ...original[2], question: a.question }])
  expect(original[0].question).toBe("train")
  expect(alignTranslations(original, [a], true)).toEqual([original[2]])
  expect(() => alignTranslations([...original, original[2]], [a])).toThrow()
  for (const wrong of [{ id: "4" }, { type: "other" }, { original: "train" }, { sessions: ["s1"] }, { question: " " }]) {
    expect(() => alignTranslations(original, [{ ...a, ...wrong }])).toThrow()
  }
  expect(() => alignTranslations(original, [b, b])).toThrow()
})

test("translated dialogs retain session order, speaker roles, question categories and evidence", () => {
  const one = (id: string, speaker = "A") => ({
    conversation: { speaker_a: "A", speaker_b: "B", session_1: [{ dia_id: id, speaker, text: "hello" }] },
    qa: [{ category: 1, question: "When?", evidence: [id] }],
  })
  const original = [one("D1:1"), one("D1:2")]
  const translated = structuredClone(original)
  translated[0].qa[0].question = "何時？"
  translated[0].conversation.session_1[0].text = "こんにちは"
  checkDialogs(original, translated)
  expect(() => checkDialogs(original, translated.toReversed())).toThrow()
  expect(() => checkDialogs(original, [one("D1:1", "B"), translated[1]])).toThrow()
  expect(() => checkDialogs([one("D1:1", "B")], [one("D1:1", "?")])).toThrow("Unknown LoCoMo speaker")
  translated[0].qa[0].category++
  expect(() => checkDialogs(original, translated)).toThrow()
  translated[0].qa[0].category--
  translated[0].qa[0].evidence = ["D1:2"]
  expect(() => checkDialogs(original, translated)).toThrow()
})

test("context verification checks user bytes, page order and the full cited message", async () => {
  const ref = { library: "chat", source: "s" }
  const sessions = [{ id: "s", title: "", messages: [{ id: "u", user: true, text: "Été" }] }]
  const part = { message_id: "u", role: "user", start: 2, end: 5 }
  const fragment = { text: "té", ordinal: 1, parts: [part] }
  const hits = [ref, { ...ref, earlier_user: fragment }]
  const first = { ...ref, messages: [{ id: "u", role: "user", start: 0, text: "É" }], next: "two" }
  const second = { ...ref, messages: [{ id: "u", role: "user", start: 2, text: "té" },
    { id: "a", role: "assistant", start: 0, text: "OK" }] }
  const calls: string[][] = []
  expect(await verifyReads(async (cmd, args) => {
    calls.push([cmd, ...args])
    return calls.length === 1 ? first : second
  }, hits, sessions)).toEqual({ verified: 1, pages: 2, partial: 1 })
  expect(calls).toEqual([["read", "chat", "s", "--context", "u"],
    ["read", "chat", "s", "--context", "u", "--cursor", "two"]])
  await expect(verifyReads(async () => ({ ...first, next: undefined }), hits, sessions)).rejects.toThrow("Incomplete")
  await expect(verifyReads(async () => second, hits, sessions)).rejects.toThrow("continuation")
  await expect(verifyReads(async () => ({ ...first, source: "t" }), hits, sessions)).rejects.toThrow("Unexpected")
  await expect(verifyReads(async () => first, [{ ...ref, earlier_user: { ...fragment, text: "é" } }], sessions))
    .rejects.toThrow("offsets")
  await expect(verifyReads(async (_, args) => args.includes("--cursor") ? { ...second, next: "two" } : first,
    hits, sessions)).rejects.toThrow("Repeated cursor")
})

test("sensitivity counts a repeated question once per archive and positive or negative arm", () => {
  const item = { group: 2, query: "q", kind: "4", gold: ["a"], answer: "a", result: { hits: [] } }
  const header = { group: 2, calibration: { documents: 10, scores: [1] } }
  const negative = { ...item, gold: [] }
  const other = { ...item, group: 3 }
  const input = [header, item, item, negative, other, negative]
  expect(distinctQuestions(input)).toEqual([header, item, negative, other])
  expect(input).toHaveLength(6)
})

test("an interrupted LoCoMo capture with all eight headers cannot enter the reader sample", () => {
  const headers = Array.from({ length: 8 }, (_, i) => ({
    group: i + 2, calibration: { documents: 200, scores: Array(233).fill(0.5) },
  }))
  expect(() => verifyCapture(headers)).toThrow("Incomplete or mismatched")
  headers[0].calibration.scores[0] = -1
  expect(() => verifyCapture(headers)).toThrow("Missing or invalid calibration maximum")
})

test("paired gains and losses score abstention for negative controls", () => {
  const item = [{ source: "a", text: "example" }]
  expect(selectionChange([], item, [])).toEqual({ gains: 0, losses: 1 })
  expect(selectionChange(item, [], [])).toEqual({ gains: 1, losses: 0 })
  expect(selectionChange([], item, ["a"])).toEqual({ gains: 1, losses: 0 })
  expect(selectionChange(item, [], ["b"])).toEqual({ gains: 0, losses: 0 })
})

test("shortlist controls keep both cosine leaders without duplicating a shared hit or changing its text", () => {
  const hits = Array.from("abcdefg", (source, i) => ({
    library: "chat", source, passage: { ordinal: 1, parts: [], text: source },
    vector: { rank: i + 1, score: 1 - i / 10, ordinal: 1 },
  }))
  const cosine = hits.slice(0, 5)
  const names = (xs: { source: string }[]) => xs.map(h => h.source).join("")
  const neither = shortlists(hits.slice(2), cosine)
  expect(names(neither.fused)).toBe("cdefg")
  expect(names(neither.bounded)).toBe("cdeab")
  expect(names(neither.union)).toBe("cdefgab")
  const one = shortlists(hits.slice(1, 6).reverse(), cosine)
  expect(names(one.bounded)).toBe("fedba")
  expect(names(one.union)).toBe("fedcba")
  expect(shortlists(cosine, cosine).bounded).toEqual(cosine)
  expect(() => shortlists(hits.slice(2), [...cosine].reverse())).toThrow("cosine order")
  expect(() => shortlists(hits.slice(2), cosine.slice(0, 4))).toThrow("five distinct")
  expect(() => shortlists([hits[1], ...cosine.slice(1)], cosine)).toThrow("five distinct")
  expect(() => shortlists(cosine, [{ ...hits[0], library: "other" }, ...cosine.slice(1)])).toThrow("one collection")
  const changed = { ...hits[0], vector: { ...hits[0].vector, score: 0.8 } }
  expect(() => shortlists([changed, ...cosine.slice(1)], cosine)).toThrow("Inconsistent")
})

test("growth never indexes the swapped control or uses later scores in the initial gates", () => {
  const groups = [2, 3, 4, 5]
  expect(growthOrder(2, groups)).toEqual({ order: [2, 5, 4], negative: 3 })
  expect(growthOrder(5, groups)).toEqual({ order: [5, 4, 3], negative: 2 })
  for (const group of groups) {
    const { order, negative } = growthOrder(group, groups)
    expect(order[0]).toBe(group)
    expect(order).not.toContain(negative)
    expect(new Set([...order, negative])).toEqual(new Set(groups))
  }
  expect(() => growthOrder(2, [2, 3, 2])).toThrow()
  const base = { documents: 10, scores: Array(19).fill(0.5) }
  const { fixed, adjusted, fresh } = gates(base, { documents: 40, scores: Array(19).fill(0.9) })
  expect(fixed(0.8)).toBeTrue()
  expect(adjusted(0.8, 10)).toBeTrue()
  expect(adjusted(0.99, 40)).toBeFalse()
  expect(fresh(0.8, 40)).toBeFalse()
  expect(fresh(0.99, 40)).toBeTrue()
})

test("LongMemEval labels and text follow user turns across session and turn boundaries", () => {
  expect(clipSession("Aひé", 3)).toBe("A")
  expect(clipSession("Aひé", 4)).toBe("Aひ")
  expect(clipSession("Aひé", 6)).toBe("Aひé")
  const user = (content: string, has_answer = false) => ({ content, role: "user", has_answer })
  const assistant = { role: "assistant", content: "a", has_answer: true }
  const row = { question_id: "x", question_type: "test", question: "q", haystack_session_ids: ["x", "answer1", "answer2"], haystack_sessions: [
    [assistant], [user("b"), assistant, user("c", true)], [user("d", true), user("e", true)],
  ] }
  expect(examples(row, "session")).toEqual({ documents: ["", "b c", "d e"], labels: [1, 2] })
  expect(examples(row, "turn")).toEqual({ documents: ["b", "c", "d", "e"], labels: [1, 2, 3] })
  const [history] = conversation(row)
  const [translated] = conversation({ ...row, question: "別の言語" }, false, row.question)
  expect(translated.sessions).toEqual(history.sessions)
  expect(translated.questions[0]).toEqual({ ...history.questions[0], question: "別の言語", original: row.question })
  expect(history.questions).toEqual([{ question: "q", evidence: ["1-2", "2-0", "2-1"] }])
  expect(history.sessions[1].messages).toEqual([
    { id: "1-0", user: true, text: "b" }, { id: "1-1", user: false, text: "a" }, { id: "1-2", user: true, text: "c" },
  ])
  expect(JSON.stringify(history.sessions)).not.toContain("answer")
  expect(conversation({ ...row, question_id: "x_abs" })).toEqual([])
  const assistantOnly = { ...row, haystack_session_ids: ["answer1"], haystack_sessions: [[user("b"), assistant]] }
  expect(conversation(assistantOnly)).toEqual([])
  expect(conversation(assistantOnly, true)[0].questions).toEqual([{ question: "q", evidence: ["0-1"] }])
  expect(conversation({ ...assistantOnly, question_id: "x_abs" }, true)).toEqual([])
  expect(() => conversation(row, true)).toThrow("Inconsistent retrieval labels")
  const both = { ...row, haystack_sessions: [[{ ...assistant, has_answer: false }], ...row.haystack_sessions.slice(1)] }
  expect(conversation(both, true)[0].sessions).toEqual(history.sessions)
  expect(conversation(both, true)[0].questions[0].evidence).toEqual(["1-1", "1-2", "2-0", "2-1"])
  expect(() => examples({ ...row, haystack_session_ids: ["x", "not-labeled", "answer2"] }, "turn")).toThrow()
  const result = { keyword: [], vector: [0, 1, 2], balanced: [1, 2, 0], hybrid: [2, 1, 0] }
  expect(recalls(result, [1, 2], 2)).toEqual({
    "keyword/any@2": 0, "keyword/all@2": 0, "vector/any@2": 1, "vector/all@2": 0,
    "balanced/any@2": 1, "balanced/all@2": 1,
    "hybrid/any@2": 1, "hybrid/all@2": 1,
  })
  expect(() => recalls(result, [], 2)).toThrow()
})

test("published session ranks keep repeated distractors and reject incomplete or misaligned rows", () => {
  const ids = ["a", "a", "b", "c", "d", "e", "f", "g", "h", "i"]
  const questions = [{ question_id: "one", question: "q", haystack_session_ids: ids }]
  const row = { id: "one", query: "q", ranking: [...ids].reverse() }
  expect(align(questions, [row]).get("one")).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 0, 1])
  expect(() => align(questions, [{ ...row, ranking: ["a", ...ids] }])).toThrow()
  expect(() => align(questions, [{ ...row, ranking: ids.slice(1) }])).toThrow()
  expect(() => align(questions, [{ ...row, query: "other" }])).toThrow()
  expect(() => align(questions, [row, row])).toThrow()
  expect(() => align(questions, [])).toThrow()
  const repeated = ["answer1", "answer1", ...ids.slice(2)]
  expect(() => align([{ ...questions[0], haystack_session_ids: repeated }], [{ ...row, ranking: repeated }]))
    .toThrow("Ambiguous answer ID")
})

test("LongMemEval discounts only positions after the first two, with an ideal list truncated at k", () => {
  expect(ndcg([3, 4], [4], 2)).toBe(1)
  expect(ndcg([3, 4, 5], [5], 3)).toBeCloseTo(1 / Math.log2(3), 9)
  expect(ndcg([0, 3], [0, 1, 2], 2)).toBe(0.5)
  expect(ndcg([2, 1, 0], [1, 0], 1)).toBe(0)
  expect(ndcg([], [0], 5)).toBe(0)
  expect(() => ndcg([0], [], 1)).toThrow()
})

test("the ranker sees only the current question and newly available text", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harkback-wire-"))
  try {
    const binary = join(dir, "rank")
    // Echo each request to a test-only file before acknowledging it.
    await writeFile(binary, `#!/bin/sh
set -eu
printf '%s\\n' "$3" > "$0.root"
ids='"0"'
while IFS= read -r request; do
  printf '%s\\n' "$request" >> "$0.inputs"
  if [ "$2" = "fail" ]; then exit 1; fi
  case "$request" in *'next text'*) ids='"0","2"';; esac
  printf '{"keyword":[],"vector":[%s],"balanced":[%s],"hybrid":[%s]}\\n' "$ids" "$ids" "$ids"
done
`, { mode: 0o700 })
    const steps = [
      { documents: ["été", ""], queries: ["train?", "ship?"], label: "hidden" },
      { documents: ["next text"], queries: ["bus?"], label: "future" },
    ]
    const rows = await rank(binary, "test", steps)
    expect(rows.map(r => r.hybrid)).toEqual([[0], [0], [0, 2]])
    expect((await readFile(binary + ".inputs", "utf8")).trim().split("\n").map(line => JSON.parse(line))).toEqual([
      { documents: ["été", ""], query: "train?" }, { documents: [], query: "ship?" },
      { documents: ["next text"], query: "bus?" },
    ])
    const cleaned = async () => {
      const root = dirname((await readFile(binary + ".root", "utf8")).trim())
      expect(existsSync(root)).toBe(false)
    }
    await cleaned()
    await expect(rank(binary, "fail", steps)).rejects.toThrow()
    await cleaned()
    const ids = Array.from({ length: 61 }, (_, i) => String(i))
    const sessions = [{ documents: ids, queries: ["all"] }]
    const full = JSON.stringify({ keyword: [], vector: ids, balanced: ids, hybrid: ids })
    await writeFile(binary, `#!/bin/sh
IFS= read -r request
printf '%s\\n' "$request" > "$0.inputs"
printf '%s\\n' '${full}'
`)
    expect((await rank(binary, "test", sessions, 100))[0].vector).toHaveLength(61)
    expect(JSON.parse(await readFile(binary + ".inputs", "utf8"))).toEqual({ documents: ids, query: "all", depth: 100 })
    expect(() => rankings(sessions, full)).toThrow()
    expect(() => rankings(sessions, JSON.stringify({ ...JSON.parse(full), vector: ids.slice(0, 50) }), 100)).toThrow()
    const whole = [{ ...sessions[0], whole: true }]
    expect(() => rankings(whole, full, 100)).toThrow()
    expect(rankings(whole, JSON.stringify({ ...JSON.parse(full), whole: ids }), 100)[0].whole).toHaveLength(61)
    const feedback = [{ ...whole[0], feedback: true }]
    const signals = { ...JSON.parse(full), whole: ids, passage_terms: ids, whole_terms: ids,
      related: ids, expanded: ids, whole_coverage: ids, supported: ids }
    expect(rankings(feedback, JSON.stringify(signals), 100)[0].related).toHaveLength(61)
    for (const key of ["passage_terms", "whole_terms", "related", "expanded", "whole_coverage", "supported"]) {
      expect(() => rankings(feedback, JSON.stringify({ ...signals, [key]: ids.slice(1) }), 100)).toThrow()
    }
    const turns = ids.map(id => [id])
    const joint = [{ ...feedback[0], turns }]
    const combined = { ...signals, joint_supported: ids, joint_coverage: ids, chunk_mix: ids }
    expect(() => rankings(joint, JSON.stringify(signals), 100)).toThrow()
    for (const key of ["joint_supported", "joint_coverage", "chunk_mix"]) {
      expect(() => rankings(joint, JSON.stringify({ ...combined, [key]: ids.slice(1) }), 100)).toThrow()
    }
    await expect(rank(binary, "test", [{ ...whole[0], turns }], 100)).rejects.toThrow("same session text")
    await expect(rank(binary, "test", [{ ...joint[0], turns: turns.toReversed() }], 100)).rejects.toThrow("same session text")
    await writeFile(binary, `#!/bin/sh
IFS= read -r request
printf '%s\\n' "$request" > "$0.inputs"
printf '%s\\n' '${JSON.stringify(combined)}'
`)
    expect((await rank(binary, "test", joint, 100))[0].joint_supported).toHaveLength(61)
    expect(JSON.parse(await readFile(binary + ".inputs", "utf8"))).toEqual({
      documents: [], turns, query: "all", depth: 100, feedback: true, whole: true,
    })
    await expect(rank(binary, "test", [{ ...sessions[0], feedback: true }], 100)).rejects.toThrow("whole-session vectors")
    await expect(rank(binary, "test", whole)).rejects.toThrow("one complete checkpoint")
    await expect(rank(binary, "test", [...whole, ...sessions], 100)).rejects.toThrow("one complete checkpoint")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an interrupted replay removes the private index after stopping its child", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harkback-interrupt-"))
  try {
    const binary = join(dir, "rank")
    // Signal only the disposable driver process. The ranker blocks on
    // stdin until the driver either terminates it or closes the pipe.
    await writeFile(binary, `#!/bin/sh
set -eu
IFS= read -r request
printf '%s\\n' "$3" > "$0.root"
kill -TERM "$PPID"
IFS= read -r rest
`, { mode: 0o700 })
    const script = `import { rank } from ${JSON.stringify(join(import.meta.dir, "../bench/rank"))};
      await rank(${JSON.stringify(binary)}, "test", [{documents:["rail"], queries:["train?"]}])`
    const child = Bun.spawn([process.execPath, "-e", script], {
      env: { TMPDIR: dir }, stdout: "ignore", stderr: "pipe",
    })
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000)
    try {
      expect(await child.exited).not.toBe(0)
      expect(await new Response(child.stderr).text()).toContain("Ranking ended before a complete reply")
      const root = dirname((await readFile(binary + ".root", "utf8")).trim())
      expect(dirname(root)).toBe(dir)
      expect(existsSync(root)).toBeFalse()
    } finally {
      clearTimeout(timer)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("pooled histories keep repeated IDs distinct without adding anything to the search text", () => {
  const history = (text: string) => ({
    sessions: [{ id: "s", title: "", messages: [{ id: "a", user: true, text }] }],
    questions: [{ question: "q", original: "Q", evidence: ["a"] }],
  })
  const first = history("a"), second = history("b")
  const { sessions, questions } = pool([first, second])
  expect(sessions.map(s => s.id)).toEqual(["0:s", "1:s"])
  expect(sessions.map(s => s.messages[0])).toEqual([
    { id: "0:a", user: true, text: "a" }, { id: "1:a", user: true, text: "b" },
  ])
  expect(questions).toEqual([
    { question: "q", original: "Q", evidence: ["0:a"], distinctKey: "0:Q" },
    { question: "q", original: "Q", evidence: ["1:a"], distinctKey: "1:Q" },
  ])
  const repeated = { ...first, questions: [...first.questions, { ...first.questions[0], question: "different" }] }
  const combined = pool([repeated, second])
  expect(new Set(combined.questions.map(q => q.distinctKey)).size).toBe(2)
  const labels = new Map(sessions.map(s => [s.messages[0].id, s.id]))
  expect(sourceEvidence([{ source: "0:s" }], questions[1].evidence, labels).sourceAny).toBe(0)
  expect(first).toEqual(history("a"))
  expect(second).toEqual(history("b"))
})

test("hybrid ties require two leading hits with equal scores in different collections", () => {
  const a = { library: "a", score: 1 / 61 }, b = { library: "b", score: 1 / 61 }
  expect(tiedLeaders([])).toBe(false)
  expect(tiedLeaders([a])).toBe(false)
  expect(tiedLeaders([a, b])).toBe(true)
  expect(tiedLeaders([a, { ...a }, b])).toBe(false)
  expect(tiedLeaders([{ ...a, score: 0.9 }, b, a])).toBe(false)
  expect(() => tiedLeaders([{ ...a, score: NaN }, b])).toThrow("hybrid score")
})

test("partitions use stable session IDs and each index must finish and keep its generation", async () => {
  const sessions = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title: "", messages: [] }))
  const ids = (xs: typeof sessions, seed?: string) => partition(xs, 4, seed).map(group => group.map(s => s.id).sort())
  expect(ids(sessions).flat().sort()).toEqual(sessions.map(s => s.id).sort())
  expect(ids(sessions.toReversed().map(s => ({ ...s, title: "other" })))).toEqual(ids(sessions))
  expect(ids(sessions, "a")).toEqual(ids(sessions))
  expect(ids(sessions, "b")).not.toEqual(ids(sessions))
  expect(ids(sessions.toReversed(), "b")).toEqual(ids(sessions, "b"))
  for (const n of [0, 1.5, 33]) expect(() => partition(sessions, n)).toThrow("collections")

  const dir = await mkdtemp(join(tmpdir(), "harkback-partitions-"))
  try {
    const binary = join(dir, "serve")
    const run = async (second: string, generation = "4") => {
      await writeFile(binary, `#!/bin/sh
row() { printf '{"library":"%s","report":{"extracted":%s,"discovered":1,"removed":0,"index":{"generation":%s}}}\\n' "$@"; }
case "$3" in
  */0.sock) row b 1 ${generation}; row a 1 2 ;;
  *) row a 0 2; ${second} ;;
esac
`, { mode: 0o700 })
      const collections = ["a", "b"].map(name => ({ name, count: 1, source: "", adapter: "" }))
      const steps: number[] = []
      await withIndex(binary, undefined, () => ({ collections }), async (_, step) => { steps.push(step) }, 2)
      return steps
    }
    expect(await run("row b 0 4")).toEqual([0, 1])
    for (const n of ["null", "-1", "1.5", "9007199254740992"]) {
      await expect(run(`row b 0 ${n}`, n)).rejects.toThrow("Invalid index generation")
    }
    await expect(run("row b 0 5")).rejects.toThrow("Index changed")
    await expect(run("row a 0 2")).rejects.toThrow("Incomplete index")
    await expect(run(":")).rejects.toThrow("before indexing")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("interrupts during preparation or after a final lookup cancel the remaining checkpoints", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harkback-stages-"))
  try {
    const binary = join(dir, "serve")
    await writeFile(binary, `#!/bin/sh
printf '%s\\n' '{"library":"demo","report":{"extracted":1,"discovered":1,"removed":0,"index":{"generation":1}}}'
`, { mode: 0o700 })
    for (const stage of ["prepare", "complete"]) {
      // Deliver the handler synchronously in a disposable driver to exercise
      // the narrow gap between the last lookup and the next checkpoint.
      const script = `import { withIndex } from ${JSON.stringify(join(import.meta.dir, "../bench/capture"))};
        await withIndex(${JSON.stringify(binary)}, undefined, (dir, i) => {
          console.log(dir)
          if (i) throw Error("Unexpected checkpoint")
          if ("${stage}" === "prepare") process.emit("SIGTERM")
          return { name:"demo", source:"", adapter:"", count:1 }
        }, async () => { process.emit("SIGTERM") }, 2)`
      const child = Bun.spawn([process.execPath, "-e", script], {
        env: { TMPDIR: dir }, stdout: "pipe", stderr: "pipe",
      })
      expect(await child.exited).not.toBe(0)
      expect(await new Response(child.stderr).text()).toContain("Replay interrupted")
      const root = (await new Response(child.stdout).text()).trim()
      expect(dirname(root)).toBe(dir)
      expect(existsSync(root)).toBeFalse()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("rankings reject future, skipped and duplicate positions or a dropped question", () => {
  const steps = [{ documents: ["x", ""], queries: ["a"] }, { documents: ["y"], queries: ["b"] }]
  const line = (ids: string[]) => JSON.stringify({ keyword: [], vector: ids, balanced: ids, hybrid: ids })
  const output = (ids: string[]) => `${line(ids)}\n${line(["2", "0"])}\n`
  expect(rankings(steps, output(["0"]))[1].vector).toEqual([2, 0])
  for (const ids of [[], ["1"], ["2"], ["-1"], ["0", "0"], ["00"]]) expect(() => rankings(steps, output(ids))).toThrow()
  expect(() => rankings(steps, line(["0"]))).toThrow()
})

test("MSBench splits the last 16 messages and checks that every checkpoint extends the last", () => {
  const all = Array.from({ length: 19 }, (_, i) => ({ role: "user", content: String(i) }))
  const step = { checkpoint_id: "x", end_index: 18, memory_corpus: all, short_context: all.slice(-16) }
  const split = sources(step, all.slice(0, 17))
  expect(split.prior).toEqual(["0", "1", "2"])
  expect(split.visible).toEqual(all.slice(3).map(m => m.content))
  expect(split.appended).toEqual(["17", "18"])
  expect(() => sources({ ...step, end_index: 17 })).toThrow()
  expect(() => sources(step, all.slice(1))).toThrow()
  expect(() => sources(step, all)).toThrow()
  expect(() => sources({ ...step, short_context: all.slice(0, 16) })).toThrow()
})

test("the median rank of the first recent message changes with the size of the archive", () => {
  expect(medianFirstRecent(7, 16)).toBe(1)
  expect(medianFirstRecent(16, 16)).toBe(1)
  expect(medianFirstRecent(3, 1)).toBe(2)
  expect(medianFirstRecent(248, 16)).toBe(11)
  expect(() => medianFirstRecent(1, 0)).toThrow()
})

test("MSBench scores overlap with the inclusive history span separately from choosing history", () => {
  const span = { e_start: 7, e_end: 8 }
  const spans = spanMatches(span, 13, { first: [1], fifth: [1, 7], suggested: [8], other: [6, 9], empty: [] })
  expect(spans).toMatchObject({ first: false, fifth: true, "fifth/all": false, suggested: true, other: false, empty: false })
  expect(spanMatches(span, 13, { full: [8, 1, 7], partial: [7, 7] })).toEqual({
    full: true, "full/all": true, partial: true, "partial/all": false,
  })
  const pair = paired(["B", "A"], [{ prior: true }, { prior: false }])
  const score = scorePairs([{ ...pair, spans }, { ...pair, spans: { ...spans, suggested: false } }])
  expect(score.scores.prior.pairs).toBe(2)
  expect(score.spanHits).toMatchObject({ first: 0, fifth: 2, "fifth/all": 0, suggested: 1, other: 0, empty: 0 })
  expect(() => scorePairs([{ ...pair, spans }, pair])).toThrow()
  expect(() => scorePairs([{ ...pair, spans }, { ...pair, spans: {} }])).toThrow()
  expect(() => scorePairs([{ ...pair, spans }, { ...pair, spans: { ...spans, extra: true } }])).toThrow()
  expect(() => spanMatches(span, 8, {})).toThrow()
  expect(() => spanMatches({ e_start: 2, e_end: 1 }, 3, {})).toThrow()
})

test("only the history question contributes span hits in either execution order", () => {
  const prior = ["irrelevant", "target"]
  const span = { e_start: 1, e_end: 1 }
  const recent = { keyword: [1], hybrid: [2] }
  const history = { keyword: [0], hybrid: [1] }
  for (const types of [["A", "B"], ["B", "A"]]) {
    const choices = types.map(type => ({ hybrid: type === "B" }))
    const returned = types.map(type => type === "B" ? history : recent)
    const step = { prior, span, types }
    const scores = scorePairs([assess(step, choices, returned)])
    expect(scores.scores.hybrid.pairs).toBe(1)
    expect(scores.spanHits).toEqual({ latest5: 1, "latest5/all": 1, keyword: 0, "keyword/all": 0, hybrid: 1, "hybrid/all": 1 })
    expect(() => assess(step, choices, [recent])).toThrow("Incomplete pair")
  }
})

test("the last five prior messages can overlap the evidence without containing it all", () => {
  const step = { prior: Array(13).fill("message"), types: ["B", "A"] }
  const control = (e_start: number, e_end: number) => assess({ ...step, span: { e_start, e_end } },
    [{ keyword: true }, { keyword: false }], []).spans
  expect(control(6, 7)).toEqual({ latest5: false, "latest5/all": false })
  expect(control(7, 8)).toEqual({ latest5: true, "latest5/all": false })
  expect(control(8, 12)).toEqual({ latest5: true, "latest5/all": true })
})

test("MSBench orders by question text and requires the whole shortlist to point to history", () => {
  const questions = [{ question: "Ferry", type: "A" }, { question: "Train", type: "B" }]
  const order = questionOrder(questions)
  expect(order).toEqual(questionOrder([...questions].reverse()))
  const swapped = questions.map(q => ({ ...q, type: q.type === "A" ? "B" : "A" }))
  expect(questionOrder(swapped).map(q => q.question)).toEqual(order.map(q => q.question))
  const shortlist = location({ keyword: [3], vector: [0], balanced: [0], hybrid: [0, 1, 3, 2, 4] }, 3, 2)
  expect(shortlist.top2).toBeTrue()
  expect(shortlist.top5).toBeFalse()
  expect(location({ keyword: [], vector: [0], balanced: [0], hybrid: [0, 1, 2, 3, 4] }, 5, 1).top5).toBeTrue()
})

test("source selection breaks lexical ties toward visible context and scores independent pairs", () => {
  const old = chooseSource("ferry", ["ferry"], ["rail"])
  const now = chooseSource("rail", ["rail"], ["rail"])
  expect(old.message).toBe(true)
  expect(now.message).toBe(false)
  expect(location({ keyword: [], vector: [0], balanced: [0], hybrid: [1] }, 1, 1)).toEqual({
    keyword: false, vector: true, balanced: true, hybrid: false, agree: false, top2: false, top5: false, median: false,
  })
  expect(() => location({ keyword: [], vector: [], balanced: [0], hybrid: [1] }, 1, 1)).toThrow()
  const x = paired(["B", "A"], [old, now])
  const y = paired(["A", "B"], [now, now])
  expect(scorePairs([x, y]).scores.message).toEqual({ recent: 2, prior: 1, pairs: 1, accuracy: 0.75 })
  expect(() => paired(["B", "B"], [old, now])).toThrow()
  expect(() => scorePairs([x, { a: {}, b: {} }])).toThrow()
})
