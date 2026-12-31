import { expect, spyOn, test } from "bun:test"
import { LookupError } from "../plugin/lookup"
import { recall, type Hit } from "../plugin/recall"
import { keywords, words, type Corpus } from "../plugin/terms"

// A synthetic archive with one common passage and a much rarer one.
// The same words can play either role in different archives.
function sample(common: string, rare = ""): Corpus {
  const frequent = new Set(words(common))
  return { documents: 1000, terms: [...new Set([...frequent, ...words(rare)])]
    .map(term => ({ term, documents: frequent.has(term) ? 700 : 2 })) }
}

const question = "ski boots"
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

function trial(hits: Hit[], fail = false, aliases: string[][] = [], root = true, referencesOnly = false, corpus?: Corpus) {
  const calls: string[] = []
  const hooks = recall(async q => {
    calls.push(q)
    if (fail) throw Error("unavailable")
    return { hits, corpus }
  }, async () => root, aliases, referencesOnly)
  const prompt = (id = "one", text = question, session = "current", files?: { mention: { start: number; end: number; text: string } }[]) => {
    hooks.prompt({ messageID: id, sessionID: session, prompt: { text, files } } as Parameters<typeof hooks.prompt>[0])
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
    expect(block).toEndWith("\n\n")
    return block.trimEnd().split("\n").slice(1).map(s => JSON.parse(s))
  }
  return { calls, prompt, send }
}

test("quotes only a unique exact authored line; does not inject nearby text", async () => {
  const t = trial([hit("Gear.md", `Skiing\n${sentence}\nUnrelated details.`)], false, [], true, false, sample("", question))
  t.prompt()
  expect(await t.send()).toEqual([{ library: "notes", source: "Gear.md", quote: sentence }])
  expect(t.calls).toEqual(["ski boots"])
})

test("references mode sends only read arguments even for a unique exact match", async () => {
  for (const h of [hit("Gear.md"), hit("thread", sentence, "user")]) {
    const t = trial([{ ...h, title: "Boot fit", updated: 1700000000000 }], false, [], true, true)
    t.prompt()
    const ref = h.library === "notes" ? { library: "notes", source: "Gear.md" }
      : { library: "chat", source: "thread", context: "m1" }
    expect(await t.send()).toEqual([ref])
  }
})

test("questions and replies point to context without injecting the next exchange", async () => {
  const h = hit("thread", "Which ski boots?", "user")
  const reply = hit("thread", "Try custom liners.", "assistant").passage
  h.passage.text += "\n" + reply.text
  h.passage.parts = [...h.passage.parts, { ...reply.parts[0], message_id: "m2" }]
  const t = trial([h])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "chat", source: "thread", context: "m1" }])
  t.prompt("two", "custom liners")
  expect(await t.send("two", "custom liners")).toEqual([{ library: "chat", source: "thread", context: "m2" }])
  expect(t.calls).toEqual(["ski boots", "custom liners"])
})

test("skip credential-shaped prompts before sending lookup terms", async () => {
  const t = trial([])
  for (const text of ["check demo password=example", "Authorization: Bearer synthetic", "test https://demo:example@localhost"]) {
    t.prompt(text, text)
    await t.send(text, text)
  }
  expect(t.calls).toEqual([])
})

test("ambiguous matches yield diverse pointers, favoring a recent conversation", async () => {
  const chat = (source: string, updated: number) => ({ ...hit(source, sentence, "user"), title: "Boot fit", updated })
  const t = trial([chat("old", 1600000000000), chat("new", 1700000000000), hit("Gear.md"), hit("current")], false, [], true, false, sample("", question))
  t.prompt()
  const refs = await t.send()
  expect(refs[0]).toEqual({ library: "notes", source: "Gear.md" })
  expect(refs[1]).toEqual({ library: "chat", source: "new", title: "Boot fit", date: "2023-11-14", context: "m1" })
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
  expect(await t.send()).toEqual([{ library: "chat", source: "other", context: "m2" }])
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
  t.prompt("four", "…")
  await t.send("synthetic")
  await t.send("one", "replacement")
  await t.send("one", question, [], "elsewhere")
  await t.send("one", question, [], "current", false)
  await t.send("four", "…")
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
  expect(t.calls).toEqual(["ski boots\nchaussures de ski"])
  t.prompt("other", "Ski bootstraps")
  expect(await t.send("other", "Ski bootstraps")).toEqual([])
  expect(t.calls[1]).toBe("ski bootstraps")
  const reverse = trial([hit("Gear.md")], false, aliases)
  reverse.prompt("fr", "chaussures de ski")
  expect(await reverse.send("fr", "chaussures de ski")).toEqual([{ library: "notes", source: "Gear.md" }])
  expect(() => trial([], false, [["ski boots", ""]])).toThrow()
})

test("a single topic needs one title corroborated in the body and only sends IDs", async () => {
  const match = { ...hit("topic", "Quel dentifrice choisir ?", "user"), title: "Dentifrice de voyage" }
  const t = trial([match, hit("misc", "Mon dentifrice", "assistant")], false, [], true, false, sample("Quel", "dentifrice"))
  t.prompt("one", "Quel dentifrice ?")
  expect(await t.send("one", "Quel dentifrice ?")).toEqual([{ library: "chat", source: "topic", context: "m1" }])
  expect(t.calls).toEqual(["quel dentifrice"])
  t.prompt("again", "dentifrice")
  expect(await t.send("again", "dentifrice", ["one"])).toEqual([])
  const note = trial([hit("Things/Dentifrice.md", "Choisir un dentifrice")])
  note.prompt("one", "dentifrice")
  expect(await note.send("one", "dentifrice")).toEqual([{ library: "notes", source: "Things/Dentifrice.md" }])
  for (const hits of [
    [hit("Things/Dentifrice.md", "Dentifrice", "title")],
    [hit("Dentifrice/Index.md", "Dentifrice")],
    [{ ...match, title: "Dentifrices" }],
    [match, { ...match, source: "other", updated: Date.now() }],
    [{ ...hit("title-only", "Unrelated body", "assistant"), title: "Dentifrice" }],
    [{ ...match, source: "current" }],
  ]) {
    const weak = trial(hits)
    weak.prompt("one", "dentifrice")
    expect(await weak.send("one", "dentifrice")).toEqual([])
  }
})

test("single-word translations require title and body support for the same word", async () => {
  const aliases = [["toothpaste", "dentifrice"]]
  for (const [q, target] of [aliases[0], [...aliases[0]].reverse()]) {
    const t = trial([hit(target + ".md", "About " + target)], false, aliases)
    t.prompt("one", q)
    expect(await t.send("one", q)).toEqual([{ library: "notes", source: target + ".md" }])
    expect(t.calls).toEqual([`${q}\n${target}`])
    t.prompt("two", q + " warranty")
    expect(await t.send("two", q + " warranty")).toEqual([])
    const mixed = trial([hit(q + ".md", target)], false, aliases)
    mixed.prompt("one", q)
    expect(await mixed.send("one", q)).toEqual([])
  }
  expect(() => trial([], false, [["…", "dentifrice"]])).toThrow()
  const t = trial([hit("misc.md", "toothpaste only"),
    hit("chat", `toothpaste ${"word ".repeat(14)}warranty`, "assistant")], false, aliases)
  t.prompt("two", "toothpaste warranty")
  expect(await t.send("two", "toothpaste warranty")).toEqual([])
})

test("explicit aliases handle spelling and different token counts without stemming", async () => {
  const alert = { ...hit("router", "UniFi sent a network alert.", "assistant"), title: "UniFi notifications" }
  const exact = trial([alert, hit("Log.md", "Alerte UniFi")])
  exact.prompt("one", "alerte UniFi")
  expect((await exact.send("one", "alerte UniFi")).map(x => x.source)).toEqual(["Log.md"])
  for (const [q, target] of [["UniFi alertes", "network alert"], ["toothpaste", "pâte à dents"], ["駅", "train station"]]) {
    const t = trial([hit(target + ".md", target)], false, [[q, target]])
    t.prompt("q", q)
    expect((await t.send("q", q)).map(r => r.source)).toEqual([target + ".md"])
  }
})

test("decline ambiguous names, unrelated variants, split messages and changed constraints", async () => {
  const match = { ...hit("old", "UniFi sent an alert.", "assistant"), title: "UniFi" }
  const split = { ...hit("split", "UniFi", "user"), title: "UniFi" }
  split.passage.text += "\nAlert"
  split.passage.parts = [...split.passage.parts, { message_id: "m2", role: "assistant", start: 0, end: 5 }]
  for (const [q, hits] of [
    ["UniFi alertes", [match, { ...match, source: "new" }]],
    ["UniFi alerte", [match, { ...match, title: "unifi", source: "new" }]],
    ["UniFi alerte", [split]],
    ["UniFi alerte", [{ ...match, title: "Network" }]],
    ["UniFi alerte", [{ ...hit("distant", `UniFi UniFi ${"word ".repeat(20)}alert`, "assistant"), title: "UniFi" }]],
    ["UniFi alerte", [{ ...hit("demo", "For example: UniFi alert", "assistant"), title: "UniFi" }]],
    ["UniFi alerte 503", [match]],
    ["UniFi alerte routeur", [match]],
    ["UniFi alerte after", [match]],
    ["UniFi alterations", [match]],
  ] as [string, Hit[]][]) {
    const t = trial(hits)
    t.prompt("one", q)
    expect(await t.send("one", q), q).toEqual([])
  }
})

test("conflicting lines and questions stay pointers", async () => {
  for (const text of ["Ski boots size 27\nSki boots size 28", "Which ski boots?"]) {
    const t = trial([hit("Gear.md", text)])
    t.prompt()
    expect(await t.send()).toEqual([{ library: "notes", source: "Gear.md" }])
  }
})

test("skip child prompts and suppress acknowledgments common in this archive", async () => {
  const child = trial([hit("Gear.md")], false, [], false)
  child.prompt()
  expect(await child.send()).toEqual([])
  expect(child.calls).toEqual([])
  const t = trial([hit("Sensitive.md", "Sounds good, my address is here")], false, [], true, false, sample("Sounds good"))
  for (const text of ["Sounds good", "Thanks a lot!", "D’accord merci", "OK, go ahead"]) {
    t.prompt(text, text)
    expect(await t.send(text, text)).toEqual([])
  }
  expect(t.calls).toHaveLength(4)
})

test("prefer the body to its title and allow new topics in a previously suggested note", async () => {
  const h = hit("Ski boots.md", sentence + "\nThe summer cabin opens in May.")
  h.passage.text = "Ski boots\n" + h.passage.text
  h.passage.parts = [{ message_id: "title", role: "title", start: 0, end: 9 }, ...h.passage.parts]
  const t = trial([h], false, [], true, false, sample("", "ski boots summer cabin"))
  t.prompt()
  expect((await t.send())[0].quote).toBe(sentence)
  t.prompt("two", "summer cabin")
  expect((await t.send("two", "summer cabin", ["one"]))[0].quote).toBe("The summer cabin opens in May.")
})

test("passage-level cosine points to the exchange without singling out one message", async () => {
  const h = hit("thread", "Où ?", "user")
  const reply = hit("thread", "Chez le spécialiste en montagne.", "assistant").passage
  h.passage.text += "\n" + reply.text
  h.passage.parts = [...h.passage.parts, { ...reply.parts[0], message_id: "m2" }]
  h.vector = { rank: 1, ordinal: 0, score: 0.85 }
  const t = trial([h, runner])
  t.prompt()
  expect(await t.send()).toEqual([{ library: "chat", source: "thread", context: "m1" }])
  h.passage.parts[0].message_id = "旅".repeat(90)
  const long = trial([h, runner])
  long.prompt()
  expect(await long.send()).toEqual([{ library: "chat", source: "thread" }])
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

test("ordinary prompts search locally and preserve reference numbers", async () => {
  const t = trial([hit("Needle.md", "The binding model AX714 fits.")], false, [], true, false, sample("can you check again", "AX714"))
  for (const q of [
    "Can you explain that a bit better?", "What about the second option?",
    "Can we do the same thing again?", "I’d like to see how that works.",
    "Tu peux m’expliquer un peu mieux ?", "On fait la même chose ?", "Et la suite alors ?",
  ]) {
    t.prompt(q, q)
    expect(await t.send(q, q)).toEqual([])
  }
  expect(t.calls).toHaveLength(7)
  t.prompt("id", "Can you check AX714 again?")
  expect((await t.send("id", "Can you check AX714 again?"))[0].source).toBe("Needle.md")
  expect(t.calls.at(-1)).toBe("can you check ax714 again")
})

test("two scattered words from an unrelated chat cannot ground a short follow-up", async () => {
  const t = trial([
    hit("other", "Oh btw I moved the local files under another name last night", "user"),
    hit("reply", "The words btw and name matched your search", "assistant"),
  ], false, [], true, false, sample("about the", "btw name"))
  const text = "btw about the name..."
  t.prompt("one", text)
  expect(await t.send("one", text)).toEqual([])
  expect(t.calls).toEqual(["btw about the name"])
  const nearby = trial([hit("trip", "Ferry to the island", "user")])
  nearby.prompt("one", "ferry island")
  expect(await nearby.send("one", "ferry island")).toHaveLength(1)
})

test("distant terms and weak partial matches stay silent", async () => {
  const t = trial([
    hit("Lists.md", "Ski routes\nHiking boots"),
    hit("Archive.md", `Ski ${"trip ".repeat(20)}hiking boots`),
  ])
  t.prompt()
  expect(await t.send()).toEqual([])
  const other = trial([hit("List.md", "Ski boots"), hit("old", "Ski boots", "assistant")])
  const text = "ski boots liners fitting appointment"
  other.prompt("detail", text)
  expect(await other.send("detail", text)).toEqual([])
})

test("a nearby partial match can give a pointer but must include the numeric constraint", async () => {
  const t = trial([
    hit("Loose.md", `AX714 ${"misc ".repeat(20)}ski boots`),
    hit("Nearby.md", "AX714: boots with a liner."),
  ])
  const text = "AX714 ski boots"
  t.prompt("detail", text)
  expect(await t.send("detail", text)).toEqual([{ library: "notes", source: "Nearby.md" }])
})

test("a configured translation stays competitive with a literal chat hit", async () => {
  const t = trial([
    hit("Pistes.md", "Mes chaussures de ski sont trop serrées."),
    hit("chat", "I booked a fitting for ski boots.", "user"),
  ], false, [["ski boots", "chaussures de ski"]])
  t.prompt()
  const items = await t.send()
  expect(items.map(x => x.source)).toEqual(["Pistes.md", "chat"])
  expect(items[0].quote).toBeUndefined()
  expect(t.calls).toEqual(["ski boots\nchaussures de ski"])
})

test("ambiguous examples can only supply pointers, never a quote", async () => {
  const t = trial([
    hit("question", "If I mention ski boots, will it find the right record?", "user"),
    hit("answer", "For example, try these prompts:\n- ski boots\n- bike helmet", "assistant"),
    hit("notes.md", "Si je mentionne ski boots, il faut rechercher la note."),
  ], false, [], true, false, sample("", question))
  t.prompt()
  const refs = await t.send()
  expect(refs).toHaveLength(2)
  expect(refs.every(r => !r.quote)).toBeTrue()
})

test("three terms in the same explanation can support a pointer across lines", async () => {
  const t = trial([hit("thread", "SQLite backups\nWe restore the database weekly.", "assistant")])
  const text = "restore SQLite backups locally"
  t.prompt("detail", text)
  expect(await t.send("detail", text)).toEqual([{ library: "chat", source: "thread", context: "m1" }])
})

test("only the first partial match survives, in retrieval order ahead of recency", async () => {
  const t = trial([
    { ...hit("first", "ski boots", "user"), updated: 1500000000000 },
    { ...hit("latest", "ski boots", "user"), updated: 1700000000000 },
  ])
  const text = "ski boots liners"
  t.prompt("detail", text)
  expect((await t.send("detail", text)).map(r => r.source)).toEqual(["first"])
})

test("a partial match cannot fill the second slot, even for a different source kind", async () => {
  const text = "ski boots liners"
  const t = trial([hit("Gear.md"), hit("thread", "ski boots", "user")], false, [], true, true)
  t.prompt("detail", text)
  expect(await t.send("detail", text)).toEqual([{ library: "notes", source: "Gear.md" }])
})

test("keep at most two full matches and suppress only the sources actually shown", async () => {
  const text = "AX714"
  const t = trial(["a", "b", "c"].map(id => hit(id, text, "user")), false, [], true, true)
  t.prompt("first", text)
  expect((await t.send("first", text)).map(r => r.source)).toEqual(["a", "b"])
  t.prompt("again", text)
  expect((await t.send("again", text, ["first"])).map(r => r.source)).toEqual(["c"])
})

test("an explicit phrase survives filtering when it contains conversational words", async () => {
  const t = trial([hit("Car.md", "Voyant moteur")], false, [["check engine", "voyant moteur"]])
  const text = "Check engine"
  t.prompt("car", text)
  expect(await t.send("car", text)).toEqual([{ library: "notes", source: "Car.md" }])
  expect(t.calls).toEqual(["check engine\nvoyant moteur"])
})

test("never extract a list item from under its heading as a standalone quote", async () => {
  for (const role of ["note", "user", "assistant"]) {
    const t = trial([hit("sample", "For example:\n- My ski boots are red.", role)], false, [], true, false, sample("", question))
    t.prompt()
    expect((await t.send()).map(r => r.quote)).toEqual([undefined])
  }
})

test("aliases only stand in for the matched part of the prompt", async () => {
  const aliases = [["ski boots", "chaussures de ski"]]
  const text = "ski boots liner warranty claim"
  const t = trial([
    hit("Other.md", "Chaussures de ski"),
    hit("thread", "My ski boots liner warranty claim was approved.", "user"),
  ], false, aliases, true, false, sample("", text + " chaussures de ski"))
  t.prompt("claim", text)
  const refs = await t.send("claim", text)
  expect(refs).toHaveLength(1)
  expect(refs[0].quote).toBe("My ski boots liner warranty claim was approved.")
  const oil = trial([hit("Oil.md", "Engine oil")], false, [["check engine", "voyant moteur"]])
  oil.prompt("car", "check engine oil")
  expect((await oil.send("car", "check engine oil"))[0]?.quote).toBeUndefined()
  expect(oil.calls).toEqual(["check engine oil\nvoyant moteur"])
})

test("configured topics can include deliberately generic phrases", async () => {
  const t = trial([hit("Plan.md", "Deuxième option")], false, [["second option", "deuxième option"]])
  t.prompt("choice", "second option")
  expect(await t.send("choice", "second option")).toEqual([{ library: "notes", source: "Plan.md" }])
})

test("ignore pasted image and audio markers even without mention metadata", async () => {
  const t = trial([hit("Images.md", "image 1 png")])
  for (const text of ["@pasted-image-1.png why not show the query?", "@pasted-audio-2.wav", "Only this @pasted-image-3.jpg", "Hmm, not sure"]) {
    t.prompt(text, text)
    expect(await t.send(text, text)).toEqual([])
  }
  expect(t.calls).toEqual(["why not show the query", "only this", "hmm not sure"])
  const text = "@pasted-image-1.png check AX714 again"
  t.prompt("id", text)
  await t.send("id", text)
  expect(t.calls.at(-1)).toBe("check ax714 again")
})

test("remove file mentions before matching aliases but bind to the original prompt", async () => {
  const t = trial([hit("Gear.md")], false, [["ski boots", "chaussures de ski"]])
  const text = "🎿 @private document.pdf ski boots @pasted-image-1.png"
  const files = ["@private document.pdf", "@pasted-image-1.png"].map(name => {
    const start = text.indexOf(name)
    return { mention: { text: name, start, end: start + name.length } }
  })
  t.prompt("one", text, "current", files)
  expect(await t.send("one", "🎿 ski boots")).toEqual([])
  expect((await t.send("one", text))[0].source).toBe("Gear.md")
  expect(t.calls).toEqual(["ski boots\nchaussures de ski"])
  t.prompt("two", text, "current", [{ mention: { start: 0, end: 3, text: "bad" } }])
  expect(await t.send("two", text)).toEqual([])
  expect(t.calls).toHaveLength(1)
})

test("TUI mention offsets can count cells instead of string indices", async () => {
  const t = trial([hit("Gear.md", "AX714")], false, [], true, false, sample("漢字", "AX714"))
  const text = "漢字 [Image 1] AX714"
  const files = [{ mention: { start: 5, end: 14, text: "[Image 1]" } }]
  t.prompt("wide", text, "current", files)
  expect((await t.send("wide", text))[0]?.source).toBe("Gear.md")
  const ambiguous = text + " [Image 1]"
  t.prompt("ambiguous", ambiguous, "current", files)
  expect(await t.send("ambiguous", ambiguous)).toEqual([])
  expect(t.calls).toEqual(["漢字 ax714"])
})

test("numbers support a distinctive topic but cannot match by themselves", async () => {
  const t = trial([hit("Errors.md", "HTTP 503"), hit("Other.md", "HTTP 502"), hit("Codes.md", "503 502")])
  t.prompt("http", "HTTP 503 troubleshooting")
  expect((await t.send("http", "HTTP 503 troubleshooting")).map(r => r.source)).toEqual(["Errors.md"])
  t.prompt("codes", "HTTP 503 502")
  expect(await t.send("codes", "HTTP 503 502")).toEqual([])
})

test("weak follow-up fragments do not establish the topic of a partial match", async () => {
  for (const [q, fragment] of [
    ["why did I have to approve now and not before? the plugin", "not before"],
    ["why did I have to approve now and not before? the plugin", "approve the plugin and not the script"],
    ["can we keep that in the collapsed section?", "keep this section"],
    ["only the first option for SQLite", "first option"],
    ["tu peux garder ça dans la section précédente ?", "garder cette section"],
    ["what about SQLite backups after changing servers?", "SQLite backups after lunch"],
    ["restore SQLite backups after changing servers", "Restore SQLite\nBackups"],
  ]) {
    const t = trial([hit("Unrelated.md", fragment)])
    t.prompt("one", q)
    expect(await t.send("one", q), q).toEqual([])
  }
})

test("keep specific short topics, qualified phrases and longer questions with good evidence", async () => {
  for (const [q, fragment] of [
    ["what about my back problems?", "My back problems started in June."],
    ["second mortgage", "A second mortgage came up."],
    ["before my ski trip", "Before the ski trip"],
    ["mes chaussures de ski", "Mes chaussures de ski sont là."],
    ["SQLite backup restore instructions", "SQLite backup and restore"],
    ["restore SQLite backups after changing servers", "Restore SQLite backups"],
    ["check AX714 only", "Only AX714 fits"],
  ]) {
    const t = trial([hit("Relevant.md", fragment)])
    t.prompt("one", q)
    expect((await t.send("one", q))[0]?.source).toBe("Relevant.md")
  }
})

function experimental(rows: Hit[][]) {
  return hybridTrial(rows, true)
}

function hybridTrial(rows: Hit[][], mode: true | "hybrid-references" = "hybrid-references", corpus?: Corpus) {
  const calls: string[] = []
  const hooks = recall(async q => { calls.push(q); return { hits: rows.shift() ?? [], corpus } }, async () => true, [], true, undefined, mode)
  const messages: { id: string, role: string, content: { type: string, text: string }[] }[] = []
  async function send(text: string, sessionID = "current") {
    const messageID = `m${messages.length}`
    hooks.prompt({ sessionID, messageID, prompt: { text } } as Parameters<typeof hooks.prompt>[0])
    messages.push({ role: "user", id: messageID, content: [{ type: "text", text }] })
    const event = { sessionID, messages, tools: { memory_read: {} } } as unknown as Parameters<typeof hooks.context>[0]
    await hooks.context(event)
    await hooks.context(event)
    const parts = messages.at(-1)!.content
    if (parts.length === 1) return []
    expect(parts.length).toBe(2)
    expect(Buffer.byteLength(parts[0].text)).toBeLessThanOrEqual(300)
    expect(parts[0].text.split("\n")[0]).toContain("optional memory_read")
    return parts[0].text.trim().split("\n").slice(1).map(s => JSON.parse(s))
  }
  return { send, calls }
}

function semanticHit(id: string, score: number, text = "Avec la menthe, le goût est affreux.") {
  return { ...hit(id, text, "user"), title: "Mon dentifrice", vector: { ordinal: 0, rank: 1, score } }
}

test("admission needs text, excludes numbers alone and retains short and uncased terms", async () => {
  const t = hybridTrial([])
  for (const q of ["…", "１２３", "١٢ ٣٤", "@pasted-image-2.png"]) expect(await t.send(q)).toEqual([])
  const topics = ["second mortgage", "My UniFi", "HTTP 503", "AX714", "禾", "π"]
  for (const q of topics) await t.send(q)
  expect(t.calls).toEqual(topics)
  const weak = { ...hit("loan", "Explain the loan."), vector: { ordinal: 0, rank: 1, score: 0.69 } }
  expect(await hybridTrial([[weak]]).send("Explain my ski boots")).toEqual([])
})

test("the archive, not the spelling, decides whether a phrase is distinctive", async () => {
  for (const q of ["project status", "dépôt propre", "شكل جيد", "図書館の予約", "नया घर", "a x", "καλή μέρα"]) {
    const h = { ...hit("match", q), vector: { ordinal: 0, rank: 1, score: 0.92 } }
    const common = hybridTrial([[h]], "hybrid-references", sample(q))
    const rare = hybridTrial([[h]], "hybrid-references", sample("", q))
    expect(await common.send(q), q).toEqual([])
    expect((await rare.send(q)).map(r => r.source), q).toEqual(["match"])
  }
})

test("generic project checks and vague follow-ups produce no hints even on older engines", async () => {
  const hits = [semanticHit("old", 0.86, "That's our repo!"),
    { ...hit("status", "No repository changes today.", "assistant"), vector: { ordinal: 0, rank: 1, score: 0.85 } }]
  for (const q of ["Is the repo in good shape?", "Project status?", "Le dépôt est en bon état ?",
    "Check whether the current repository is clean", "Quel est le statut actuel du projet ?",
    "How do we fix both?", "Comment résoudre les deux problèmes ?", "Is this project OK? @pasted-image-2.png"]) {
    for (const corpus of [undefined, sample(q)]) {
      const t = hybridTrial([hits], "hybrid-references", corpus)
      expect(await t.send(q), q).toEqual([])
      expect(t.calls).toHaveLength(1)
      expect(t.calls[0]).not.toContain("pasted")
    }
  }
})

test("generic replies cannot support a named project even with a high similarity or a keyword hit", async () => {
  const status = { ...hit("status", "No repository changes today.", "assistant"),
    vector: { ordinal: 0, rank: 1, score: 0.94 } }
  const shared = { ...hit("shared", "The project is in good shape.", "assistant"),
    vector: { ordinal: 0, rank: 1, score: 0.91 } }
  const user = { ...semanticHit("old", 0.95, "That's our repo!"), lexical: { ordinal: 0, rank: 1, score: 3 } }
  const project = { ...hit("plan", "Juniper repo: migrate the cache."), vector: { ordinal: 0, rank: 1, score: 0.84 } }
  const t = hybridTrial([[status, shared, user, project], [status], [shared]], "hybrid-references",
    sample("Is the repo in good shape repository status project changes", "Juniper"))
  expect(await t.send("Is the Juniper repo in good shape?")).toEqual([{ library: "notes", source: "plan" }])
  expect(await t.send("Juniper repository status")).toEqual([])
  expect(await t.send("Juniper project changes")).toEqual([])
  expect(t.calls).toHaveLength(3)
})

test("a one-word semantic overlap needs keyword support in a terse reply", async () => {
  const thin = { ...hit("reply", "Boots again.", "assistant"), vector: { ordinal: 0, rank: 1, score: 0.94 } }
  const fact = { ...hit("note", "Juniper: 42"), vector: thin.vector, lexical: { ordinal: 0, rank: 1, score: 3 } }
  const t = hybridTrial([[thin], [fact]])
  expect(await t.send("Winter boots")).toEqual([])
  expect((await t.send("Juniper size")).map(r => r.source)).toEqual(["note"])
})

test("numbered subjects and terse translated measurements still qualify", async () => {
  for (const [q, text] of [
    ["Issue #123", "Issue 123 is closed."], ["status code 503", "Status code 503"],
    ["Projet 42", "Projet 42"], ["What's my shoe size?", "Pointure : 42"],
  ]) {
    const h = { ...hit("fact", text), vector: { ordinal: 0, rank: 1, score: 0.91 }, lexical: { ordinal: 0, rank: 1, score: 1 } }
    const next = { ...hit("runner", "…"), vector: { ordinal: 0, rank: 2, score: 0.7 } }
    expect((await hybridTrial([[h, next]]).send(q)).map(r => r.source)).toEqual(["fact"])
  }
})

test("two full chat references still fit with UUID source and message IDs", async () => {
  const hits = ["a", "b"].map(c => {
    const h = semanticHit(c.repeat(36), 0.9, sentence)
    h.library = "chatgpt"
    h.passage.parts[0].message_id = "m".repeat(36)
    return h
  })
  expect(await hybridTrial([hits]).send("My ski boots")).toHaveLength(2)
})

test("hybrid context starts at the winning exchange, including an assistant reply", async () => {
  const h = hit("thread", "Earlier subject", "user")
  const passage = { ordinal: 3, text: "Which pair?\n" + sentence, parts: [
    { role: "assistant", message_id: "a3", start: 0, end: 11 },
    { role: "assistant", message_id: "a4", start: 0, end: sentence.length },
  ] }
  h.vector = { ordinal: 3, rank: 1, score: 0.96 }
  for (const match of [{ other_passage: passage }, { second_match: { passage } }]) {
    const row = { ...h, ...match }
    for (const t of [hybridTrial([[row]]), experimental([[row]])]) {
      expect(await t.send(question)).toEqual([{ library: "chat", source: "thread", context: "a3" }])
    }
  }
  passage.parts[0].message_id = "../invalid"
  expect(await hybridTrial([[{ ...h, other_passage: passage }]]).send(question)).toEqual([])
})

test("hybrid context preserves both sources when only one complete ID fits and skips notes", async () => {
  const pair = (source: string, id: string, rank: number): Hit => ({
    library: "chat", source, vector: { ordinal: 0, rank, score: 0.98 - rank / 100 },
    passage: { ordinal: 0, text: sentence + "\nWhy?", parts: [
      { role: "user", message_id: id, start: 0, end: sentence.length },
      { role: "assistant", message_id: "reply", start: 0, end: 4 },
    ] },
  })
  const a = pair("a".repeat(60), "旅".repeat(10), 1)
  const b = pair("b".repeat(60), "b".repeat(32), 2)
  const refs = [a, b].map(({ library, source }) => ({ library, source }))
  expect(await hybridTrial([[a, b]]).send(question)).toEqual([
    { ...refs[0], context: a.passage.parts[0].message_id }, refs[1],
  ])
  a.passage.parts[0].message_id = "旅".repeat(20)
  expect(await hybridTrial([[a, b]]).send(question)).toEqual([
    refs[0], { ...refs[1], context: b.passage.parts[0].message_id },
  ])
  a.passage.parts[0].role = "title"
  a.passage.parts[1].role = "note"
  expect(await hybridTrial([[a]]).send(question)).toEqual([refs[0]])
})

test("similar user questions need nearby subject words and keyword evidence on the same passage", async () => {
  const question = semanticHit("question", 0.96, "Which ski boots should I buy?")
  const lexical = { ordinal: 0, score: 2, rank: 1 }
  const t = hybridTrial([[
    question,
    { ...question, source: "other", lexical: { ...lexical, ordinal: 1 } },
    { ...semanticHit("partial", 0.94, "Are the hiking boots comfortable?"), lexical },
    { ...semanticHit("scattered", 0.93, "Will we ski soon or should I bring my walking boots?"), lexical },
    semanticHit("fact", 0.86, "My ski boots pinch."),
  ], [{ ...question, lexical }]], "hybrid-references", sample("my change", "ski boots"))
  expect((await t.send("My ski boots")).map(r => r.source)).toEqual(["fact"])
  expect((await t.send("Change my ski boots")).map(r => r.source)).toEqual(["question"])
})

test("hybrid references keep translations with a clear winner and respect custom calibration", async () => {
  const first = { ...hit("first", "Le four chauffe trop vite."), vector: { ordinal: 0, rank: 1, score: 0.86 } }
  const second = { ...hit("second", "Un autre four"), vector: { ordinal: 0, rank: 2, score: 0.85 } }
  const custom = { ...hit("custom", "Les moules sont prêts."), profileVector: { ...first.vector, score: 0.52, eligible: true } }
  for (const [hits, expected] of [
    [[first, second], []],
    [[first, { ...second, vector: { ...second.vector, score: 0.76 } },
      { ...second, library: "elsewhere", vector: { ...second.vector, rank: 1 } }], []],
    [[first], []],
    [[first, { ...second, vector: { ...second.vector, score: 0.76 } }], ["first"]],
    [[custom, { ...custom, source: "wrong", profileVector: { ...custom.profileVector, ordinal: 1 } }], ["custom"]],
  ] as const) {
    expect((await hybridTrial([[...hits]]).send("What temperature for baking bread?")).map(r => r.source)).toEqual(expected)
  }
})

test("a second hybrid reference needs a full match or two corroborated, nearly tied preset hits", async () => {
  function candidate(id: string, rank: number, score: number) {
    return { ...hit(id, "Board the ferry at noon."), lexical: { ordinal: 0, rank, score: 3 }, vector: { ordinal: 0, rank, score } }
  }
  const first = candidate("first", 1, 0.86)
  const close = candidate("close", 2, 0.855)
  const full = { ...hit("full", "The ferry ticket is blue."), vector: { ordinal: 0, rank: 3, score: 0.81 } }
  const sources = async (...hits: Hit[]) => (await hybridTrial([hits], "hybrid-references", sample("my", "ferry ticket")).send("My ferry ticket")).map(r => r.source)
  expect(await sources(first, close)).toEqual(["first", "close"])
  const exact = { ...candidate("exact", 2, 0.85), passage: hit("exact", "My ferry ticket is blue.").passage }
  expect(await sources(first, exact)).toEqual(["exact", "first"])
  expect(await sources(first, candidate("far", 2, 0.83), full)).toEqual(["first", "full"])
  expect(await sources(first, { ...close, library: "elsewhere" })).toEqual(["first"])
  expect(await sources(first, { ...close, lexical: { ...close.lexical, ordinal: 1 } })).toEqual(["first"])
  expect(await sources({ ...first, source: "x".repeat(301) }, candidate("shown", 3, 0.858), close)).toEqual(["shown"])
  const profile = (h: typeof first) => ({ ...h, vector: undefined, profileVector: { ...h.vector, eligible: true } })
  expect(await sources(profile(first), profile(close))).toEqual(["first"])
  const reply = "The ferry needs a ticket."
  const passage = { ordinal: 0, text: "Why?\n" + reply, parts: [
    { role: "user", message_id: "a", start: 0, end: 4 },
    { role: "assistant", message_id: "b", start: 0, end: reply.length },
  ] }
  expect(await sources(first, { ...candidate("chat", 3, 0.83), passage })).toEqual(["first"])
})

test("custom recall calibration applies only to its matching passage", async () => {
  const { vector, ...candidate } = semanticHit("low", 0.55)
  const high = { ...candidate, profileVector: { ...vector, score: 0.99, eligible: false } }
  const low = { ...candidate, profileVector: { ...vector, eligible: true } }
  const other = { ...low, profileVector: { ...low.profileVector, ordinal: 7 } }
  const ordinary = trial([high, runner])
  ordinary.prompt()
  expect(await ordinary.send()).toEqual([])
  const accepted = trial([low, runner])
  accepted.prompt()
  expect((await accepted.send())[0].source).toBe("low")
  const exact = { ...high, passage: hit("low", "My bicycle brakes are worn.").passage,
    lexical: { rank: 1, ordinal: 0, score: 2 }, profileVector: { ...high.profileVector, score: -0.5 } }
  const exactOnly = experimental([[exact]])
  expect((await exactOnly.send("bicycle brakes")).map(h => h.source)).toEqual(["low"])
  const t = experimental([[high], [low], [other]])
  expect(await t.send("What toothpaste should I buy?")).toEqual([])
  expect((await t.send("Which toothpaste works best?")).map(h => h.source)).toEqual(["low"])
  expect(await t.send("Which toothbrush should I buy?")).toEqual([])
})

test("experimental recall looks up the full prompt once and sends titled pointers without excerpts", async () => {
  const t = experimental([[semanticHit("old", 0.83), semanticHit("current", 0.95), semanticHit("bad/../id", 1)]])
  const text = "Which toothpaste should I buy?"
  expect(await t.send(text)).toEqual([{ library: "chat", source: "old", message: "m1", title: "Mon dentifrice" }])
  expect(t.calls).toEqual([text])
})

test("experimental recall keeps codes exact, ignores user-only echoes and omits suspect titles", async () => {
  const code = { ...hit("Device.md", "Model AX714"), lexical: { ordinal: 0, score: 10, rank: 1 } }
  const t = experimental([
    [semanticHit("echo", 0.95, "OK...")],
    [semanticHit("wrong", 0.95, "Model AX715"), code],
    [{...semanticHit("one", 0.83), title: "api key: example"}],
  ])
  expect(await t.send("ok!")).toEqual([])
  expect(await t.send("AX714")).toEqual([{ library: "notes", source: "Device.md" }])
  expect(await t.send("dentifrice")).toEqual([{ library: "chat", source: "one", message: "m1" }])
  expect(await t.send("token=example")).toEqual([])
  expect(t.calls).toEqual(["ok!", "AX714", "dentifrice"])
})

test("previous candidate only gets the second slot on corroboration within one session", async () => {
  const previous = semanticHit("prior", 0.81)
  const latest = [semanticHit("new", 0.89), semanticHit("another", 0.84), previous]
  const t = experimental([[previous], latest, [previous], latest, [semanticHit("unrelated", 0.8)]])
  await t.send("dentifrice")
  const next = await t.send("Which flavour?")
  expect(next.map(r => r.source)).toEqual(["new", "prior"])
  expect(await t.send("dentifrice")).toEqual([])
  expect((await t.send("Which flavour?", "elsewhere")).map(r => r.source)).toEqual(["new", "another"])
  expect((await t.send("Mirror lease", "elsewhere")).map(r => r.source)).toEqual(["unrelated"])
})

test("hybrid titles share the byte budget without displacing either localized reference", async () => {
  const hits = ["a", "b"].map(c => {
    const h = semanticHit(c.repeat(30), 0.8)
    h.library = "opencode"
    h.title = "Fête ".repeat(20)
    return h
  })
  const refs = await experimental([hits]).send("Quelle soirée ?")
  expect(refs.map(r => r.source)).toEqual(hits.map(h => h.source))
  for (const ref of refs) {
    expect(ref.title).toEndWith("…")
    expect(ref.message).toBe("m1")
  }
})

test("hybrid declines weak matches, scattered words, short acknowledgments and split identifiers", async () => {
  const scattered = {
    ...semanticHit("old", 0.765, "Oh btw I moved the local files under another name last night"),
    lexical: { ordinal: 0, rank: 1, score: 9 },
  }
  const split = { ...scattered, passage: hit("old", "AX714\nserial 413", "user").passage }
  const t = experimental([
    [scattered, { ...semanticHit("second", 0.744), vector: { ordinal: 0, rank: 2, score: 0.744 } }],
    [scattered], [semanticHit("old", 0.95, "Go.")], [split], [split],
  ])
  expect(await t.send("btw about the name...")).toEqual([])
  expect(await t.send("btw name")).toEqual([])
  expect(await t.send("yes")).toEqual([])
  expect(await t.send("AX714 413")).toEqual([])
  expect((await t.send("What about AX714?"))[0].source).toBe("old")
})

test("hybrid never joins lexical and vector evidence from different passages", async () => {
  const h = {
    ...semanticHit("old", 0.86, "An unrelated model"),
    lexical: { ordinal: 0, rank: 1, score: 7 },
    other_passage: { ...hit("old", "Model AX714", "assistant").passage, ordinal: 1 },
  }
  const t = experimental([[h], [{ ...h, lexical: { ...h.lexical, ordinal: 1 } }]])
  expect(await t.send("AX714")).toEqual([])
  expect((await t.send("AX714"))[0].source).toBe("old")
})

test("hybrid promotes only an emitted winner", async () => {
  const unseen = semanticHit("x".repeat(301), 0.92)
  const shown = semanticHit("shown", 0.84)
  const t = experimental([[unseen, shown], [semanticHit("a", 0.91), semanticHit("b", 0.89), shown]])
  expect((await t.send("Ferry boat")).map(r => r.source)).toEqual(["shown"])
  expect((await t.send("Next crossing?")).map(r => r.source)).toEqual(["a", "shown"])
})

test("a weaker first-place follow-up needs a previously shown source from the same chat", async () => {
  const prior = semanticHit("prior", 0.83)
  const weaker = semanticHit("prior", 0.72)
  const lower = { ...weaker, vector: { ...weaker.vector, rank: 2 } }
  const t = experimental([[prior], [weaker], [lower], [weaker], [prior], [weaker]])
  expect(await t.send("dentifrice")).toHaveLength(1)
  expect(await t.send("What flavour did I like?")).toHaveLength(1)
  expect(await t.send("Which brand?")).toEqual([])
  expect(await t.send("What colour?")).toEqual([])
  expect(await t.send("toothpaste")).toHaveLength(1)
  expect(await t.send("What flavour did I like?", "elsewhere")).toEqual([])
})

test("capitalization cannot promote a weak vector hit", async () => {
  const t = experimental([[
    semanticHit("loft", 0.70, "My UniFi access point uses a timer."),
    semanticHit("files", 0.70, "I moved files under another name."),
  ]])
  expect(await t.send("Got another UniFi alert.")).toEqual([])
})

function followups(hybrid = true, root = true, enabled = true, hits: Hit[] = [semanticHit("thread", 0.84)]) {
  const calls: string[] = []
  const suggestions: unknown[] = []
  const hooks = recall(async q => { calls.push(q); return hits }, async () => root, [], false,
    (...args) => suggestions.push(args), hybrid, enabled)
  function user(id: string, text: string, files?: unknown, sessionID = "current", metadata?: unknown) {
    hooks.prompt({ sessionID, messageID: id, prompt: { text, files }, metadata } as Parameters<typeof hooks.prompt>[0])
    return { role: "user", id, content: [{ type: "text", text: "generated skill" }, { type: "text", text }] }
  }
  async function send(messages: ReturnType<typeof user>[], allowed = true) {
    const event = { sessionID: "current", messages: [...messages], tools: allowed ? { memory_read: {} } : {} }
    await hooks.context(event as unknown as Parameters<typeof hooks.context>[0])
    return event.messages.at(-1)!.content.length > 2 ? event.messages.at(-1)!.content[0].text : ""
  }
  return { calls, suggestions, user, send }
}

test("opt-in follow-ups use only the two verified, cleaned user texts, once even on concurrent retries", async () => {
  for (const [subject, detail] of [
    ["My choice of toothpaste", "Which flavour?"],
    ["Mon choix de dentifrice", "Quel goût ?"],
  ]) {
    const t = followups()
    const files = [{ mention: { start: 0, end: 9, text: "@file.pdf" } }]
    const messages = [
      t.user("old", "Earlier private question"),
      t.user("a", `@file.pdf ${subject} @pasted-image-2.png`, files),
      { role: "assistant", id: "reply", content: [{ type: "text", text: "generated reply" }] },
      { role: "tool", id: "call", content: [{ type: "text", text: "generated result" }] },
      t.user("b", `@file.pdf ${detail} @pasted-audio-1.wav`, files),
    ]
    const [a, b] = await Promise.all([t.send(messages), t.send(messages)])
    expect(a).toContain('"source":"thread"')
    expect(a).toEqual(b)
    expect(Buffer.byteLength(a)).toBeLessThanOrEqual(300)
    expect(t.calls).toEqual([`${subject}\n${detail}`])
    expect(t.suggestions).toHaveLength(1)
    for (const text of [subject, detail, "generated", "private", "file.pdf", "pasted-"]) {
      expect(JSON.stringify([a, t.suggestions])).not.toContain(text)
    }
    const edited = { ...messages[1], content: [{ type: "text", text: "changed" }] }
    expect(await t.send([edited, messages.at(-1)!])).toBe("")
    expect(await t.send([messages.at(-1)!])).toBe("")
    expect(t.calls).toHaveLength(1)
  }
})

test("lexical follow-ups add the missing subject, keep the requested detail and emit IDs only", async () => {
  for (const [subject, detail, query] of [
    ["My ski boots", "Which size?", "my ski boots which size"],
    ["Mes chaussures de ski", "Quelle taille ?", "mes chaussures de ski quelle taille"],
    ["長距離走の練習", "靴は？", "長距離走の練習 靴は"],
  ]) {
    const t = followups(false, true, true, [hit("Gear.md", query + " private line")])
    const messages = [t.user("a", subject), t.user("b", detail)]
    const result = await t.send(messages)
    expect(t.calls).toEqual([query])
    expect(result).toContain('"source":"Gear.md"')
    expect(result).not.toContain("private line")
    await t.send([...messages, t.user("c", detail)])
    expect(t.calls).toEqual([query, keywords(detail)])
  }
})

test("disabled follow-up recall keeps both original lookup policies", async () => {
  for (const hybrid of [false, true]) {
    const t = followups(hybrid, true, false)
    await t.send([t.user("a", "ski boots"), t.user("b", "Which size?")])
    expect(t.calls).toEqual(hybrid ? ["Which size?"] : ["which size"])
  }
})

test("new questions and identifiers stay independent and cannot promote a weak previous winner", async () => {
  for (const question of [
    "AX714", "Quel dentifrice ?", "OK.", "Train fares?", "Which UniFi alert?", "train timetable", "How is my mortgage?", "OK",
    "How do we mark clay mugs?", "Comment tester un pneu de vélo ?",
  ]) {
    const hits = [semanticHit("old", 0.84)]
    const t = followups(true, true, true, hits)
    const a = t.user("a", "ski boots")
    expect(await t.send([a])).toContain('"source":"old"')
    hits[0] = semanticHit("old", 0.71)
    expect(await t.send([a, t.user("b", question)])).toBe("")
    expect(t.calls).toEqual(["ski boots", question])
  }
  const t = followups(false)
  await t.send([t.user("a", "ski boots"), t.user("b", "Train fares?")])
  expect(t.calls).toEqual(["train fares"])
})

test("never reach past a synthetic, edited, foreign, malformed or rejected user turn", async () => {
  type User = ReturnType<typeof followups>["user"]
  const blocked: ((user: User) => ReturnType<User>)[] = [
    () => ({ role: "user", id: "synthetic", content: [{ type: "text", text: "background task" }] }),
    user => ({ ...user("edited", "Original subject"), content: [{ type: "text", text: "Changed subject" }] }),
    user => user("foreign", "Different subject", undefined, "elsewhere"),
    user => user("origin", "Forwarded subject", undefined, "current", { sessionOrigin: "elsewhere" }),
    user => user("secret", "private password=example"),
    user => user("null", "private\0subject"),
    user => ({ ...user("invalid", "private\ud800subject"), content: [{ type: "text", text: "private\ufffdsubject" }] }),
    user => user("long", "é ".repeat(350)),
    user => user("empty", "@pasted-image-1.png"),
    user => user("missing", "@file.pdf private", [{ mention: { text: "@absent", start: 0, end: 7 } }]),
    user => user("bad", "private subject", [null]),
    user => user("label", "private subject", [{ mention: null }]),
    user => user("overlap", "private subject", [0, 1].map(start => ({
      mention: { start, end: 7, text: "private".slice(start) },
    }))),
  ]
  for (const make of blocked) {
    const t = followups()
    await t.send([t.user("old", "Earlier private topic"), make(t.user), t.user("follow", "Which size?")])
    expect(t.calls).toEqual(["Which size?"])
  }
})

test("omitted prompts break adjacency and queued prompts do not replace the intended subject", async () => {
  for (const omitted of ["Different subject", "token=example"]) {
    const t = followups()
    const a = t.user("a", "ski boots")
    t.user("b", omitted)
    await t.send([a, t.user("c", "Which size?")])
    expect(t.calls).toEqual(["Which size?"])
  }
  const t = followups()
  const messages = [t.user("a", "my ski boots"), t.user("b", "Which size?")]
  t.user("c", "New topic")
  await t.send(messages)
  expect(t.calls).toEqual(["my ski boots\nWhich size?"])
})

test("follow-up context stays bounded in words and UTF-8 bytes, without truncating the question", async () => {
  for (const subject of ["words ".repeat(33), "été".repeat(202) + " voilà"]) {
    const t = followups()
    await t.send([t.user("a", subject), t.user("b", "Which size?")])
    expect(t.calls).toEqual(["Which size?"])
  }
})

test("a turn without memory_read cannot be reused after tools are restored", async () => {
  for (const hybrid of [false, true]) {
    for (const synthetic of [false, true]) {
      const t = followups(hybrid)
      const a = t.user("a", "ski boots")
      const notice = { role: "user", id: "notice", content: [{ type: "text", text: "background task" }] }
      await t.send(synthetic ? [a, notice] : [a], false)
      await t.send([a])
      await t.send([a, t.user("b", "Which size?")])
      expect(t.calls).toEqual(hybrid ? ["Which size?"] : ["which size"])
    }
  }
})

test("current prompt and root checks still apply to short questions", async () => {
  for (const root of [false, true]) {
    const t = followups(true, root)
    const a = t.user("a", "ski boots")
    const b = t.user("b", "Which size?")
    await t.send([a, b], !root)
    await t.send([a, { ...b, id: "synthetic" }])
    await t.send([a, { ...b, content: [{ type: "text", text: "Edited question?" }] }])
    await t.send([a, t.user("c", "token=example Which size?")])
    await t.send([a, t.user("d", "Which size?", [{ mention: { start: -1, end: 1, text: "W" } }])])
    expect(t.calls).toEqual([])
    expect(t.suggestions).toEqual([])
  }
})

test("a contextual lookup discards user echoes of either prompt and deduplicates repeated pairs", async () => {
  const subject = "My ski boots"
  const detail = "Which size?"
  const t = followups(true, true, true, [
    semanticHit("question", 0.98, subject), semanticHit("echo", 0.96, detail), semanticHit("answer", 0.85),
  ])
  const messages = [t.user("a", subject), t.user("b", detail)]
  const block = await t.send(messages)
  expect(block).toContain('"source":"answer"')
  expect(block).not.toContain('"source":"question"')
  expect(block).not.toContain('"source":"echo"')
  expect(await t.send([...messages, t.user("c", subject), t.user("d", detail)])).toBe("")
  expect(t.calls).toEqual([`${subject}\n${detail}`, `${subject}\n${detail}`])
})

test("dialogue replay keeps pairing bounded to adjacent turns", async () => {
  const { queries } = await Bun.file(new URL("../bench/dialogue.json", import.meta.url)).json()
  for (const hybrid of [false, true]) {
    const paired: string[] = []
    for (const { previous, text, kind } of queries) {
      const t = followups(hybrid, true, true, [])
      const messages = []
      if (previous) {
        messages.push(t.user("a", previous))
        await t.send(messages)
        t.calls.length = 0
      }
      messages.push(t.user("b", text))
      await t.send(messages)
      expect(t.calls.length).toBeLessThanOrEqual(1)
      if (hybrid && t.calls[0]?.includes("\n")) {
        expect(t.calls[0]).toBe(`${previous}\n${text}`)
        paired.push(kind)
      }
      if (!hybrid && previous) {
        const standalone = followups(false, true, false, [])
        await standalone.send([standalone.user("b", text)])
        if (standalone.calls[0] !== t.calls[0]) paired.push(kind)
      }
    }
    expect(paired.length).toBeGreaterThan(0)
    expect(paired.every(kind => kind === "followup"), paired.join(",")).toBeTrue()
  }
})

test("partial matches must cover the rarer terms in a broad result set", async () => {
  for (const [question, weak, strong] of [
    ["Pourquoi les oignons font-ils pleurer ?", "Pourquoi font-ils cela ?", "Les oignons font pleurer"],
    ["Who has keys for the singers hall during their session?", "Their session has keys", "Singers hall keys session"],
  ]) {
    const common = Array.from({ length: 4 }, (_, i) => hit("common" + i, weak))
    const weakOnly = trial(common)
    weakOnly.prompt("q", question)
    expect(await weakOnly.send("q", question)).toEqual([])
    const both = trial([...common, hit("specific", strong)], false, [], true, false,
      sample(words(question).filter(w => !words(strong).includes(w)).join(" "), strong))
    both.prompt("q", question)
    expect((await both.send("q", question)).map(r => r.source)).toEqual(["specific"])
    expect(both.calls).toHaveLength(1)
  }
})

test("selection can use a result after 150 ms", async () => {
  let now = 0
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    const candidate = hit("Boots.md")
    const t = trial([{ ...candidate, get passage() { now = 150; return candidate.passage } }])
    t.prompt()
    expect((await t.send()).map(r => r.source)).toEqual(["Boots.md"])
  } finally {
    clock.mockRestore()
  }
})

test.each([[undefined, 195], [80, 75], [1000, 995]] as const)("selection reserves the final 5 ms (budget: %s)", async (budget, cutoff) => {
  const events: any[] = []
  const suggestions: unknown[] = []
  let now = 0
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    const candidate = hit("Private.md")
    const hooks = recall(async () => [{
      ...candidate, get passage() { now = cutoff; return candidate.passage },
    }], async () => true, [], true, (...args) => suggestions.push(args), false, false, e => events.push(e), budget)
    hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
    const messages = [{ role: "user", id: "m", content: [{ type: "text", text: question }] }]
    await hooks.context({ sessionID: "s", messages, tools: { memory_read: {} } } as any)
    expect(messages[0].content).toHaveLength(1)
    expect(suggestions).toEqual([])
    expect(events).toEqual([{ kind: "auto", outcome: "failed", reason: "timeout", ms: cutoff,
      rootMs: 0, prepareMs: 0, lookupMs: 0, selectMs: cutoff }])
  } finally {
    clock.mockRestore()
  }
})

test("an expired session check or lookup cannot suggest anything on a later retry", async () => {
  for (const slow of ["session", "lookup"]) {
    const events: any[] = []
    const suggestions: unknown[] = []
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    let request: AbortSignal | undefined
    const hooks = recall(async (_, signal) => {
      request = signal
      if (slow === "lookup") await blocked
      return [hit("Private.md")]
    }, async () => {
      if (slow === "session") await blocked
      return true
    }, [], true, (...args) => suggestions.push(args), false, false, e => events.push(e))
    hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
    const messages = [{ role: "user", id: "m", content: [{ type: "text", text: question }] }]
    const send = () => hooks.context({ sessionID: "s", messages, tools: { memory_read: {} } } as any)
    await send()
    release()
    await send()
    expect(request?.aborted).toBe(slow === "lookup" ? true : undefined)
    expect(messages[0].content).toHaveLength(1)
    expect(suggestions).toEqual([])
    const duration = expect.any(Number)
    expect(events).toEqual([{ kind: "auto", outcome: "failed", reason: "timeout", ms: duration,
      rootMs: duration, timerMs: duration, timerLateMs: duration,
      ...(slow === "lookup" ? { prepareMs: duration, lookupMs: duration } : {}) }])
  }
})

test("a delayed timer snapshots the pending fallback before abort cleanup", async () => {
  let now = 100
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    const events: unknown[] = []
    const hooks = recall(async (_, signal, _deadline, hybrid) => {
      if (hybrid) {
        now += 4
        throw new LookupError("busy")
      }
      now += 17
      await new Promise<void>(resolve => signal.addEventListener("abort", () => { now += 3; resolve() }))
      return []
    }, async () => { now += 2; return true }, [], false, undefined, "hybrid-references", false, e => events.push(e), 25)
    hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
    await hooks.context({ sessionID: "s", tools: { memory_read: {} },
      messages: [{ role: "user", id: "m", content: [{ type: "text", text: question }] }] } as any)
    expect(events).toEqual([{ kind: "auto", outcome: "failed", reason: "timeout", ms: 26,
      rootMs: 2, prepareMs: 0, lookupMs: 4, fallbackReason: "busy", fallbackMs: 20,
      timerMs: 23, timerLateMs: 13 }])
  } finally {
    clock.mockRestore()
  }
})

test("root errors record only the session check; child sessions stay silent", async () => {
  for (const fail of [true, false]) {
    const events: unknown[] = []
    const hooks = recall(async () => [], async () => {
      if (fail) throw Error("private diagnostic")
      return false
    }, [], false, undefined, false, false, e => events.push(e))
    hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
    await hooks.context({ sessionID: "s", tools: { memory_read: {} },
      messages: [{ role: "user", id: "m", content: [{ type: "text", text: question }] }] } as any)
    expect(events).toEqual(fail ? [{ kind: "auto", outcome: "failed", ms: expect.any(Number), rootMs: expect.any(Number) }] : [])
  }
})

test("one metric per automatic lookup, including abstentions and failures", async () => {
  for (const expected of [
    { outcome: "ok", count: 1 }, { outcome: "empty", count: 0 },
    { outcome: "failed" }, { outcome: "failed", reason: "busy" },
  ]) {
    const events: any[] = []
    const hooks = recall(async () => {
      if (expected.reason === "busy") throw new LookupError("busy")
      if (expected.outcome === "failed") throw Error("private diagnostic")
      return expected.outcome === "ok" ? [hit("Private.md")] : []
    }, async () => true, [], true, undefined, false, false, e => events.push(e))
    hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
    const context = () => hooks.context({ sessionID: "s", tools: { memory_read: {} },
      messages: [{ role: "user", id: "m", content: [{ type: "text", text: question }] }] } as any)
    await Promise.all([context(), context()])
    expect(events).toHaveLength(1)
    const duration = expect.any(Number)
    expect(events[0]).toEqual({ kind: "auto", ...expected, ms: duration,
      rootMs: duration, prepareMs: duration, lookupMs: duration,
      ...(expected.outcome === "failed" ? {} : { selectMs: duration }) })
    const { ms, rootMs, prepareMs, lookupMs, selectMs = 0 } = events[0]
    expect(rootMs + prepareMs + lookupMs + selectMs).toBe(ms)
  }
})

test("frequent translations cannot make a partial match look rare", async () => {
  const hits = Array.from({ length: 4 }, (_, i) => hit("note" + i, "Chaussures de ski"))
  const text = "ski boots warranty"
  const t = trial(hits, false, [["ski boots", "chaussures de ski"]])
  t.prompt("q", text)
  expect(await t.send("q", text)).toEqual([])
})

test("hybrid references report the selected mode and never start a late fallback", async () => {
  let now = 100
  const clock = spyOn(performance, "now").mockImplementation(() => now)
  try {
    for (const delay of [0, 400, 485]) {
      const events: any[] = []
      const calls: boolean[] = []
      const hooks = recall(async (_, _signal, _deadline, hybrid) => {
        calls.push(hybrid)
        if (!hybrid) return [hit("Plan.md")]
        if (!delay) return [semanticHit("old", 0.9, sentence)]
        now += delay
        throw new LookupError("timeout")
      }, async () => true, [], false, undefined, "hybrid-references", false, e => events.push(e), 500)
      hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text: question } } as any)
      await hooks.context({ sessionID: "s", tools: { memory_read: {} },
        messages: [{ role: "user", id: "m", content: [{ type: "text", text: question }] }] } as any)
      expect(calls).toEqual(delay === 400 ? [true, false] : [true])
      const base = { kind: "auto", ms: delay, rootMs: 0, prepareMs: 0, lookupMs: delay }
      expect(events).toEqual([delay === 485
        ? { ...base, outcome: "failed", reason: "timeout" }
        : { ...base, outcome: "ok", count: 1, mode: delay ? "lexical" : "hybrid", selectMs: 0,
          ...(delay ? { fallbackMs: 0, fallbackReason: "timeout" } : {}) }])
    }
  } finally {
    clock.mockRestore()
  }
})

test("keyword fallback discards partial matches that miss the named subject", async () => {
  const hits = [hit("weak", "Project changes"), hit("strong", "Juniper project")]
  const hooks = recall(async (_, _signal, _deadline, hybrid) => {
    if (hybrid) throw new LookupError("encoder")
    return { hits, corpus: { documents: 10000, terms: [
      { term: "juniper", documents: 1 }, { term: "project", documents: 120 }, { term: "changes", documents: 120 },
    ] } }
  }, async () => true, [], false, undefined, "hybrid-references")
  const text = "Juniper project changes"
  const messages = [{ role: "user", id: "m", content: [{ type: "text", text }] }]
  hooks.prompt({ sessionID: "s", messageID: "m", prompt: { text } } as any)
  await hooks.context({ sessionID: "s", tools: { memory_read: {} }, messages } as any)
  expect(JSON.parse(messages[0].content[0].text.split("\n")[1]).source).toBe("strong")
})

test("hybrid references keep standalone questions independent during fallback", async () => {
  const calls: string[] = []
  const hooks = recall(async (q, _signal, _deadline, hybrid) => {
    calls.push(q)
    if (hybrid) throw new LookupError("encoder")
    return []
  }, async () => true, [], false, undefined, "hybrid-references", true)
  const messages: any[] = []
  for (const text of ["My ski boots", "And the other group?", "And the ferry ticket?"]) {
    const id = String(messages.length)
    hooks.prompt({ sessionID: "s", messageID: id, prompt: { text } } as any)
    messages.push({ role: "user", id, content: [{ type: "text", text }] })
    await hooks.context({ sessionID: "s", tools: { memory_read: {} }, messages } as any)
  }
  expect(calls).toEqual(["My ski boots", "my ski boots", "And the other group?", "and the other group",
    "And the ferry ticket?", "and the ferry ticket"])
})

test("missing corpus evidence permits IDs alone, never titles or quotes", async () => {
  const h = { ...hit("note", "Sounds good, my address is here"), title: "Personal" }
  for (const corpus of [undefined, sample("", "unrelated")]) {
    const t = trial([h], false, [], true, false, corpus)
    t.prompt("q", "Sounds good")
    expect(await t.send("q", "Sounds good")).toEqual([{ library: "notes", source: "note" }])
  }
})

test("a bare word needs an exact title and a body match in both reference modes", async () => {
  for (const text of ["merci", "駅", "π"]) {
    const match = { ...hit("thread", text + " …", "assistant"), title: text,
      vector: { ordinal: 0, rank: 1, score: 0.96 }, lexical: { ordinal: 0, rank: 1, score: 1 } }
    for (const h of [match, { ...match, title: text + " alpha" }]) {
      const corpus = sample("", text)
      const t = trial([h], false, [], true, false, corpus)
      t.prompt("q", text)
      const n = h === match ? 1 : 0
      expect(await t.send("q", text)).toHaveLength(n)
      expect(await hybridTrial([[h]], "hybrid-references", corpus).send(text)).toHaveLength(n)
    }
  }
})

test("keyword retrieval preserves continuous text and normalized passage evidence", async () => {
  for (const text of ["長距離走", "図書館の予約", "नया घर", "cafe\u0301 noir"]) {
    const t = trial([hit("note", text.normalize("NFC"))])
    t.prompt("q", text)
    expect(await t.send("q", text)).toHaveLength(1)
    expect(t.calls[0]).toContain(text)
    for (const token of text.normalize("NFC").split(" ")) expect(t.calls[0].split(" ")).toContain(token)
  }
})

test("mixed-script identifiers keep their original boundaries", async () => {
  for (const code of ["箱７", "Ж42", "ج١٢", "३क"]) {
    const lexical = { ordinal: 0, rank: 1, score: 2 }
    const exact = { ...hit("right", code), lexical }
    const split = { ...hit("split", [...code].join(" ")), lexical }
    const t = trial([split, exact])
    t.prompt("id", code)
    expect((await t.send("id", code)).map(r => r.source)).toEqual(["right"])
    expect((await hybridTrial([[split, exact]]).send(code)).map(r => r.source)).toEqual(["right"])
  }
})

test("both selectors use the index frequency of a whole unspaced run", async () => {
  for (const q of ["図書館の予約", "長距離走"]) {
    const h = { ...hit("match", q), vector: { ordinal: 0, rank: 1, score: 0.92 } }
    for (const documents of [2, 700]) {
      const corpus = { documents: 1000, terms: [{ term: q, documents }] }
      const t = trial([h], false, [], true, false, corpus)
      t.prompt("q", q)
      const n = documents === 2 ? 1 : 0
      expect(await t.send("q", q)).toHaveLength(n)
      expect(await hybridTrial([[h]], "hybrid-references", corpus).send(q)).toHaveLength(n)
    }
  }
})

test("rare numbers retain a common subject even in a specialized archive", async () => {
  for (const [word, number] of [["HTTP", "503"], ["رمز", "٣٢"], ["項目", "４"]]) {
    const q = word + " " + number
    const corpus = sample(word, number)
    const candidates = [q, "misc " + number].map((text, i) => ({
      ...hit(String(i), text), lexical: { ordinal: 0, rank: 1, score: 1 },
      vector: { ordinal: 0, rank: i + 1, score: 0.9 },
    }))
    const t = trial(candidates, false, [], true, false, corpus)
    t.prompt("q", q)
    expect((await t.send("q", q)).map(r => r.source)).toEqual(["0"])
    const hybrid = hybridTrial([candidates], "hybrid-references", corpus)
    expect((await hybrid.send(q)).map(r => r.source)).toEqual(["0"])
  }
})
