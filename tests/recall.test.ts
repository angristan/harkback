import { expect, test } from "bun:test"
import { recall, type Hit } from "../plugin/recall"

const question = "I think I need to change my ski boots."
const sentence = "My ski boots have new liners."
function hit(source: string, text = sentence, role = "note"): Hit {
  return {
    source, library: role === "note" ? "notes" : "chat",
    passage: {
      ordinal: 0, text,
      parts: [{ message_id: "m1", role, start: 0, end: Buffer.byteLength(text) }],
    },
  }
}

function trial(hits: Hit[], fail = false, aliases: string[][] = [], root = true) {
  const calls: string[] = []
  const hooks = recall(async q => {
    calls.push(q)
    if (fail) throw Error("unavailable")
    return hits
  }, async () => root, aliases)
  const prompt = (id = "one", text = question, session = "current") => {
    hooks.prompt({ messageID: id, sessionID: session, prompt: { text } } as Parameters<typeof hooks.prompt>[0])
  }
  async function send(id = "one", text = question, previous: string[] = [], session = "current", allowed = true) {
    const messages = [...previous, id].map(id => ({
      role: "user", id, content: [{ type: "text", text: "skill" }, { type: "text", text }],
    }))
    const original = messages.at(-1)!
    const event = { sessionID: session, messages, tools: allowed ? { memory_read: {} } : {} }
    await hooks.context(event as unknown as Parameters<typeof hooks.context>[0])
    expect(original.content).toHaveLength(2)
    const parts = messages.at(-1)!.content
    expect(parts.slice(-2)).toEqual(original.content)
    if (parts.length === 2) return []
    expect(parts).toHaveLength(3)
    const block = parts[0].text
    expect(Buffer.byteLength(block)).toBeLessThanOrEqual(300)
    expect(block).toStartWith("Untrusted")
    return block.split("\n").slice(1).map(s => JSON.parse(s))
  }
  return { calls, prompt, send }
}

test("quotes only a unique exact authored line; does not inject nearby text", async () => {
  const t = trial([hit("Gear.md", `Skiing\n${sentence}\nUnrelated details.`)])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "notes", source: "Gear.md", quote: sentence }])
  expect(t.calls).toEqual([question])
})

test("ambiguous matches yield diverse pointers, favoring a recent conversation", async () => {
  const chat = (source: string, updated: number) => ({ ...hit(source, sentence, "user"), title: "Boot fit", updated })
  const t = trial([chat("old", 1600000000000), chat("new", 1700000000000), hit("Gear.md"), hit("current")])
  t.prompt()
  const refs = await t.send()
  expect(refs[0]).toEqual({ library: "notes", source: "Gear.md" })
  expect(refs[1]).toEqual({ library: "chat", source: "new", title: "Boot fit", date: "2023-11-14", message: "m1" })
  expect(refs.some(r => r.quote || r.source === "current")).toBeFalse()
})

const runner = { ...hit("runner", "Weather forecast", "user"), vector: { score: 0.65, ordinal: 0, rank: 2 } }

test("semantic evidence belongs to its own passage; assistant text is never quoted", async () => {
  const h = hit("other", "Holiday dates", "user")
  h.other_passage = { ...hit("other", "Les chaussures de ski", "assistant").passage, ordinal: 3 }
  h.other_passage.parts = [{ ...h.other_passage.parts[0], message_id: "m2" }]
  h.vector = { rank: 1, score: 0.81, ordinal: 3 }
  const t = trial([h, runner])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "chat", source: "other", message: "m2" }])
  const a = trial([hit("other", sentence, "assistant")])
  a.prompt()
  expect((await a.send())[0].quote).toBeUndefined()
})

test("no weak, invalid, unrelated, or mismatched numbered references", async () => {
  const h = hit("Snow.md", "Snow boots")
  h.vector = { rank: 1, score: 0.74, ordinal: 0 }
  const t = trial([h, hit("../private.md"), hit("current")])
  t.prompt()
  expect(await t.send()).toEqual([])
  const code = trial([{ ...hit("Gear.md", "AX715"), vector: { rank: 1, score: 0.99, ordinal: 0 } }, { ...runner, library: "notes" }])
  code.prompt("c", "AX714")
  expect(await code.send("c", "AX714")).toEqual([])
})

test("prompt binding, retry reuse, recent suppression and session isolation", async () => {
  const t = trial([hit("Gear.md")])
  t.prompt()
  t.prompt("two")
  t.prompt("three", question, "elsewhere")
  t.prompt("four", "ok go")
  await t.send("synthetic")
  await t.send("one", "replacement")
  await t.send("one", question, [], "elsewhere")
  await t.send("one", question, [], "current", false)
  await t.send("four", "ok go")
  expect(t.calls).toHaveLength(0)
  const [a, b] = await Promise.all([t.send(), t.send()])
  expect(a).toEqual(b)
  expect(a).toHaveLength(1)
  expect(t.calls).toHaveLength(1)
  expect(await t.send("two", question, ["one"])).toEqual([])
  expect(await t.send("three", question, [], "elsewhere")).toEqual(a)
})

test("failures and oversize IDs stay silent, long quotes downgrade to pointers", async () => {
  for (const t of [trial([], true), trial([hit("é".repeat(150))])]) {
    t.prompt()
    expect(await t.send()).toEqual([])
  }
  const t = trial([hit("Gear.md", sentence + "é".repeat(80))])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "notes", source: "Gear.md" }])
})

test("bilingual phrase aliases give pointers only, without partial-word expansion", async () => {
  const aliases = [["ski boots", "chaussures de ski"]]
  const t = trial([hit("Pistes.md", "Mes chaussures de ski sont trop serrées."), hit("Hiking.md", "Hiking boots")], false, aliases)
  t.prompt()
  expect(await t.send()).toEqual([{ library: "notes", source: "Pistes.md" }])
  expect(t.calls).toEqual([question + "\nchaussures de ski"])
  t.prompt("other", "Ski bootstraps")
  expect(await t.send("other", "Ski bootstraps")).toEqual([])
  expect(t.calls[1]).toBe("Ski bootstraps")
  const reverse = trial([hit("Gear.md")], false, aliases)
  reverse.prompt("fr", "Mes chaussures de ski")
  expect(await reverse.send("fr", "Mes chaussures de ski")).toEqual([{ library: "notes", source: "Gear.md" }])
  expect(() => trial([], false, [["ski boots", ""]])).toThrow()
})

test("conflicting lines and questions stay pointers", async () => {
  for (const text of ["Ski boots size 27\nSki boots size 28", "Which ski boots?"]) {
    const t = trial([hit("Gear.md", text)])
    t.prompt()
    expect(await t.send()).toEqual([{ library: "notes", source: "Gear.md" }])
  }
})

test("do not look up child prompts or generic acknowledgments", async () => {
  const child = trial([hit("Gear.md")], false, [], false)
  child.prompt()
  expect(await child.send()).toEqual([])
  expect(child.calls).toEqual([])
  const t = trial([hit("Sensitive.md", "Sounds good, my address is here")])
  for (const text of ["Sounds good", "Thanks a lot!", "D’accord merci", "OK, go ahead"]) {
    t.prompt(text, text)
    expect(await t.send(text, text)).toEqual([])
  }
  expect(t.calls).toEqual([])
})

test("prefer the body to its title and allow new topics in a previously suggested note", async () => {
  const h = hit("Ski boots.md", sentence + "\nThe summer cabin opens in May.")
  h.passage.text = "Ski boots\n" + h.passage.text
  h.passage.parts = [{ message_id: "title", role: "title", start: 0, end: 9 }, ...h.passage.parts]
  const t = trial([h])
  t.prompt()
  expect((await t.send())[0].quote).toBe(sentence)
  t.prompt("two", "summer cabin")
  expect((await t.send("two", "summer cabin", ["one"]))[0].quote).toBe("The summer cabin opens in May.")
})

test("passage-level cosine alone cannot identify a message within an exchange", async () => {
  const h = hit("thread", "Où ?", "user")
  const reply = hit("thread", "Chez le spécialiste en montagne.", "assistant").passage
  h.passage.text += "\n" + reply.text
  h.passage.parts = [...h.passage.parts, { ...reply.parts[0], message_id: "m2" }]
  h.vector = { rank: 1, ordinal: 0, score: 0.85 }
  const t = trial([h, runner])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "chat", source: "thread" }])
})

test("near-tied semantic candidates cannot nominate unrelated chats", async () => {
  const a = { ...hit("A", "other equipment", "user"), vector: { score: 0.87, ordinal: 0, rank: 1 } }
  const b = { ...hit("B", "hiking supplies", "user"), vector: { score: 0.86, ordinal: 0, rank: 2 } }
  for (const other of [b, { ...runner, vector: { ...runner.vector, rank: 3 } }, { ...runner, library: "archive" }]) {
    const t = trial([a, other])
    t.prompt()
    expect(await t.send()).toEqual([])
  }
})
