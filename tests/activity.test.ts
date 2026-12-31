import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { activity } from "../plugin/activity"
import { recall } from "../plugin/recall"

const sessionID = "s"
const prompt = { sessionID, messageID: "u", prompt: { text: "Ski boots" } }
const context = () => ({
  sessionID, tools: { memory_read: {} },
  messages: [{ id: "u", role: "user", content: [{ type: "text", text: prompt.prompt.text }] }],
})
const call = { sessionID, id: "call", messageID: "second", tool: "memory_search", status: "completed" }
const ref = { library: "notes", source: "Gear.md" }
const note = { ref, title: "", role: "note", text: "My ski boots" }

test("summaries retain query labels without results, once across retries and queued prompts", async () => {
  const log = activity()
  const hooks = recall(async () => [
    { ...ref, passage: { ordinal: 1, text: "My ski boots", parts: [{ role: "note", message_id: "a", start: 0, end: 12 }] } },
  ], async () => true, [], true, log.suggested)
  log.prompt(prompt as any)
  hooks.prompt(prompt as any)
  for (let i = 0; i < 2; i++) {
    const event = context()
    log.context(event as any)
    await hooks.context(event as any)
    expect(event.messages[0].content[0].text).toContain(ref.source)
    expect(event.messages[0].content[0].text).not.toContain(note.text)
  }
  log.prompt({ ...prompt, messageID: "queued" } as any)
  const event = context()
  event.messages.push({ id: "skill", role: "user", content: [] })
  log.context(event as any)
  log.after({ ...call, input: { query: " winter\nboots ", extra: "private" }, result: { content: "private", metadata: { matches: 3 } } } as any)
  log.after(call as any)
  log.after({ ...call, id: "read", tool: "memory_read", input: ref } as any)
  log.after({ ...call, id: "other", tool: "shell" } as any)
  log.after({ ...call, id: "failed", tool: "memory_read", status: "error", input: { source: sessionID } } as any)
  expect(log.list("other")).toEqual([])
  expect(log.list(sessionID)).toHaveLength(1)
  const [item] = log.list(sessionID)
  expect(item.prompt).toBe("u")
  expect(item.ms).toBeGreaterThanOrEqual(0)
  expect(item.suggested).toStrictEqual([ref])
  expect(log.previews(sessionID, "u")).toStrictEqual([note])
  expect(log.previews("other", "u")).toEqual([])
  expect(log.previews(sessionID, "queued")).toEqual([])
  expect(log.list(sessionID)).toStrictEqual(JSON.parse(JSON.stringify(log.list(sessionID))))
  expect(item.calls).toHaveLength(3)
  expect(item.calls[0].count).toBe(3)
  expect(item.calls[0].query).toBe("winter boots")
  expect(item.calls[2].current).toBe(true)
  expect(item.calls[1].opened).toEqual(ref)
  expect(item.calls[2].failed).toBe(true)
  expect(item.calls[2].opened).toBeUndefined()
  expect(JSON.stringify(item)).not.toContain("private")
  expect(JSON.stringify(item)).not.toContain("ski boots")
})

test("previews follow the winning passage, including a different second match, without changing model pointers", async () => {
  const first = { ordinal: 1, text: "Earlier topic", parts: [{ role: "user", message_id: "a", start: 0, end: 13 }] }
  const text = "These ski boots fit."
  const passage = { ordinal: 2, text, parts: [{ role: "assistant", message_id: "b", start: 0, end: text.length }] }
  for (const hybrid of [false, "hybrid-references"] as const) {
    const log = activity()
    const hooks = recall(async () => [{
      library: "chat", source: "thread", title: "  Winter\nplans  ", passage: first,
      second_match: { passage }, vector: { ordinal: 2, score: 0.9, rank: 1 },
    }], async () => true, [], true, log.suggested, hybrid)
    hooks.prompt(prompt as any)
    const event = context()
    await hooks.context(event as any)
    const pointer = { library: "chat", source: "thread", [hybrid ? "message" : "context"]: "b" }
    expect(JSON.parse(event.messages[0].content[0].text.split("\n")[1])).toEqual(pointer)
    expect(log.previews("s", "u")).toEqual([{ ref: pointer, title: "Winter plans", role: "assistant", text }])
  }
})

test("a weaker full match cannot supply the winning passage's preview or second slot", async () => {
  const passage = (ordinal: number, text: string) => ({
    ordinal, text, parts: [{ role: "assistant", message_id: String(ordinal), start: 0, end: text.length }],
  })
  const winner = passage(2, "Those boots fit.")
  const thread = {
    library: "chat", source: "thread", passage: passage(1, "Change my ski boots?"),
    lexical: { ordinal: 1, score: 4, rank: 1 },
    other_passage: winner, profileVector: { ordinal: 2, score: 0.86, rank: 1, eligible: true },
  }
  const stronger = { library: "notes", source: "gear", passage: passage(0, "Ski boots fit."),
    vector: { ordinal: 0, score: 0.91, rank: 1 } }
  for (const hits of [[thread], [stronger, thread]]) {
    const log = activity()
    const hooks = recall(async () => hits, async () => true, [], true, log.suggested, "hybrid-references")
    hooks.prompt(prompt as any)
    const event = context()
    await hooks.context(event as any)
    const { library, source } = hits[0]
    const ref = { library, source, message: hits.length === 1 ? "2" : "0" }
    expect(event.messages[0].content[0].text.trim().split("\n").slice(1)).toEqual([JSON.stringify(ref)])
    expect(log.previews("s", "u")).toEqual([{ ref, title: "", role: "assistant",
      text: hits.length === 1 ? winner.text : stronger.passage.text }])
  }
})

test("a semantic match across speakers shows the exchange without attributing it to the first speaker", async () => {
  const text = "Where?\nAt the mountain shop."
  const parts = [{ role: "user", message_id: "a", start: 0, end: 6 },
    { role: "assistant", message_id: "b", start: 0, end: text.length - 7 }]
  for (const hybrid of [false, "hybrid-references"] as const) {
    const log = activity()
    const hooks = recall(async () => [{
      library: "chat", source: "thread", passage: { ordinal: 1, text, parts },
      profileVector: { ordinal: 1, score: 0.9, rank: 1, eligible: true },
    }], async () => true, [], true, log.suggested, hybrid)
    hooks.prompt(prompt as any)
    const event = context()
    await hooks.context(event as any)
    const ref = { library: "chat", source: "thread", context: "a" }
    expect(JSON.parse(event.messages[0].content[0].text.split("\n")[1])).toEqual(ref)
    expect(log.previews("s", "u")).toEqual([{ ref, title: "", role: "", text }])
  }
})

test("Desktop excerpts bound long text and omit suspect values", async () => {
  const log = activity()
  const text = "Ski boots " + "fit ".repeat(509) + "a🌲"
  const hooks = recall(async () => [text, "Ski boots\npassword: example"].map((body, i) => ({
    library: "chat", source: `thread-${i}`, title: "token: example",
    passage: { ordinal: 1, text: body, parts: [{ role: "user", message_id: "a", start: 0, end: Buffer.byteLength(body) }] },
    vector: { ordinal: 1, score: 0.91, rank: 1 },
  })), async () => true, [], false, log.suggested, "hybrid-references")
  hooks.prompt(prompt as any)
  await hooks.context(context() as any)
  const [long, hidden] = log.previews("s", "u")
  expect(long.text).toBe(text.slice(0, 2047) + "…")
  expect(hidden.text).toBe("")
  expect(hidden.title).toBe("")
})

test("a hashed image path does not hide the accompanying text or disable credential filtering", async () => {
  const image = `@image:/archive/${"a".repeat(64)}/photo.jpeg`
  const log = activity()
  const hooks = recall(async () => ["Ski boots fit", "Ski boots token: example"].map((caption, i) => {
    const text = `${caption}\r\n${image}`
    return { library: "chat", source: `thread-${i}`, vector: { ordinal: 1, score: 0.9, rank: 1 },
      passage: { ordinal: 1, text, parts: [{ role: "user", message_id: "a", start: 0, end: text.length }] } }
  }), async () => true, [], false, log.suggested, "hybrid-references")
  hooks.prompt(prompt as any)
  await hooks.context(context() as any)
  expect(log.previews("s", "u").map(p => p.text)).toEqual(["Ski boots fit\n[Image attached]", ""])
})

test("activity retains a bounded number of references and calls", () => {
  const log = activity()
  for (let i = 0; i < 128; i++) log.suggested("s", String(i), [note], 0)
  log.prompt(prompt as any)
  log.context(context() as any)
  for (let i = 0; i < 35; i++) log.after({ ...call, id: String(i) } as any)
  expect(log.list("s")).toHaveLength(128)
  expect(log.previews("s", "0")).toEqual([])
  expect(log.previews("s", "1")).toEqual([note])
  const last = log.list("s").at(-1)!
  expect(last.calls).toHaveLength(32)
  expect(last.omitted).toBe(3)
  expect(last.calls[0].id).toBe("3")
})

const code = await Bun.file(new URL("../plugin/gui/init.js", import.meta.url)).text()
const part = { type: "tool", name: call.tool, id: call.id,
  state: { status: "completed", input: { query: "boots" }, content: [{ type: "text", text: '{"hits":[]}' }] } }
const saved = { id: "second", type: "assistant", content: [part] }

// Execute the packaged Desktop entry with synthetic services and real callbacks.
function desktop(previews: any[] = []) {
  const requests: string[] = []
  const tasks: Function[] = []
  const specs: any = {}
  const pages: any[] = []
  let activity: any[] = []
  const services = {
    Sessions: { Get: (id: string) => ({ id, serverId: "test", directory: "/test" }) },
    Timeline: { Turns: () => [{ role: "user", messageId: "u" }, { role: "assistant", messageId: "first" }] },
    Dialog: { Open() {} },
    Server: {
      Connected: { Connect: (f: Function) => specs.connected = f },
      EncodeUri: encodeURIComponent,
      RpcAsync: async (_: string, method: string, input: any, options: any) => {
        expect(options.directory).toBe("/test")
        requests.push(`${method}:${input.sessionID}`)
        if (method === "previews") {
          expect(input.prompt).toBe("u")
          return { ok: true, json: { output: await previews.shift() || [] } }
        }
        return { ok: activity !== null, json: { output: activity } }
      },
      RequestAsync: async (method: string, path: string) => {
        requests.push(`${method}:${path}`)
        return { ok: true, json: pages.shift() || { data: saved } }
      },
    },
  }
  const module: any = {}
  const node = (props: any, children: any[]) => ({ props, children })
  const schedule = (f: Function) => tasks.push(f)
  runInNewContext(code, {
    module, task: { defer: schedule, spawn: schedule },
    require: (id: string) => id === "@opencode/plugin" ? { defineWindow: (fn: Function) => fn } :
      { col: node, row: node, box: node, icon: (name: string) => name, text: (value: string) => value },
  })
  module.exports({
    GetService: (name: keyof typeof services) => services[name],
    CreateSignal: () => ({ Fire() {} }),
    AddMenuItem: (s: any) => specs.menu = s,
    AddDialog: (s: any) => specs.dialog = s,
    AddSlot: (s: any) => specs.slot = s,
  })
  return {
    requests, specs, pages,
    set: (data: any[] | null) => { activity = data },
    next: () => tasks.shift()!(),
    flush: async () => { while (tasks.length) await tasks.shift()!() },
    footer: (id = "first", completed = true) => specs.slot.render({}, { sessionId: "s", messageId: id, completed }),
  }
}

test("footer batches summaries, expands suggestions and opens exactly the requested saved step", async () => {
  const gui = desktop()
  gui.set([{ prompt: "u", suggested: [ref], calls: [call], ms: 12 }])
  expect(gui.footer()).toBeNull()
  expect(gui.footer("unrelated")).toBeNull()
  await gui.flush()
  expect(gui.footer("unrelated")).toBeNull()
  expect(gui.requests).toEqual(["activity:s"])
  const row = gui.footer().children[0]
  expect(row.props.label).toContain("1 suggested")
  expect(row.props.label).toContain("1 search")
  expect(row.props.label).toContain("12 ms recall")
  row.props.onPress()
  const rows = gui.footer().children
  expect(rows[2].children[0].children[0].props.label).toContain("Gear.md")
  await rows[3].props.onPress()
  expect(gui.requests[1]).toBe("GET:/api/session/s/message/second")
  const text = JSON.stringify(gui.specs.dialog.render())
  expect(text).toContain("boots")
  expect(text).toContain("No matches")
  gui.specs.dialog.render().children[2].children[0].children[1].props.onPress()
  expect(JSON.stringify(gui.specs.dialog.render())).toContain("hits")
  gui.specs.dialog.onDismiss()
  expect(gui.specs.dialog.render()).toBeNull()
  row.props.onPress()
  expect(gui.footer().children).toHaveLength(1)
})

test("an empty turn stays hidden and a later read appears on completion", async () => {
  const gui = desktop()
  gui.footer("first", false)
  await gui.flush()
  expect(gui.footer("first", false)).toBeNull()
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, tool: "memory_read", opened: ref }] }])
  gui.footer()
  await gui.flush()
  const row = gui.footer().children[0]
  expect(row.props.label).toContain("1 read")
  row.props.onPress()
  const read = gui.footer().children[2]
  expect(read.props.label).toContain("Gear.md")
  await read.props.onPress()
  expect(JSON.stringify(gui.specs.dialog.render())).toContain("no longer available")
})

test("reconnecting restores a completed reply after a failed RPC", async () => {
  const gui = desktop()
  gui.set(null)
  gui.footer()
  await gui.flush()
  expect(gui.footer()).toBeNull()
  gui.set([{ prompt: "u", suggested: [ref], calls: [] }])
  gui.specs.connected(true)
  await gui.flush()
  expect(gui.footer().children[0].props.label).toContain("1 suggested")
})

test("the message menu spans idle markers and pages without mixing adjacent replies", async () => {
  const gui = desktop()
  gui.pages.push({ data: [saved, { type: "shell" }, saved, { type: "idle" }], cursor: { next: "a/b" } },
    { data: [{ id: "first", type: "assistant", content: [] }, { type: "user" }, saved] })
  gui.specs.menu.run("first", { sessionId: "s", role: "assistant" })
  await gui.flush()
  expect(gui.requests[1]).toEndWith("cursor=a%2Fb")
  const rows = gui.specs.dialog.render().children
  expect(rows).toHaveLength(2)
  expect(rows[1].children).toContain("boots")
  await rows[1].props.onPress()
  expect(JSON.stringify(gui.specs.dialog.render())).toContain("boots")
})

test("opening Memory fetches only this turn’s previews and keeps IDs behind a separate disclosure", async () => {
  const source = "Notes/Winter/Gear.md"
  const input = { ...ref, source, message: "body" }
  const gui = desktop([[{ ...note, ref: input, text: "My ski boots\nFit notes" }]])
  gui.set([{ prompt: "u", suggested: [input], calls: [] }])
  gui.footer()
  await gui.flush()
  expect(gui.requests).toEqual(["activity:s"])
  gui.footer().children[0].props.onPress()
  expect(JSON.stringify(gui.footer())).toContain("Loading preview")
  await gui.flush()
  const suggestion = gui.footer().children[2]
  expect(JSON.stringify(suggestion.children)).toContain("Gear.md")
  expect(JSON.stringify(suggestion.children)).toContain("My ski boots Fit notes")
  expect(JSON.stringify(suggestion.children)).not.toContain(source)
  suggestion.children[1].props.onPress()
  const details = gui.footer().children[3].children
  expect(details[0]).toBe("My ski boots\nFit notes")
  expect(details[1].props.label).toBe("Show reference")
  details[1].props.onPress()
  expect(gui.footer().children[3].children[2]).toBe(`Library: notes\nSource: ${source}\nMessage: body`)
  gui.footer().children[0].props.onPress()
  gui.footer().children[0].props.onPress()
  expect(gui.footer().children).toHaveLength(3)
  expect(gui.requests).toEqual(["activity:s", "previews:s"])
})

test("a late or mismatched preview never replaces the selected chat", async () => {
  const input = { library: "chatgpt-2026", source: "thread", message: "m1" }
  const old = { ref: input, title: "Old", text: "Stale body", role: "user" }
  const fresh = { ...old, title: "Winter plans", text: "Take the night train." }
  const pending = Promise.withResolvers<any[]>()
  const gui = desktop([pending.promise, [{ ...old, ref: { ...input, message: "m2" } }, fresh]])
  gui.set([{ prompt: "u", suggested: [input], calls: [] }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const first = gui.next()
  gui.footer().children[0].props.onPress()
  gui.footer().children[0].props.onPress()
  await gui.flush()
  pending.resolve([old])
  await first
  const row = gui.footer().children[2].children[0].children[0]
  expect(row.props.label).toContain("ChatGPT 2026")
  expect(row.props.label).toContain("Winter plans")
  expect(JSON.stringify(gui.footer())).not.toContain("Stale body")
  row.props.onPress()
  expect(gui.footer().children[3].children[0]).toBe(fresh.text)
})

test("turn suggestions and saved reads label the user ID and show replies separately", async () => {
  const gui = desktop()
  const input = { library: "chat", source: "thread", turn: "m1" }
  const tool = "memory_read"
  const messages = [{ role: "user", text: "Which boots?" }, { role: "assistant", text: "Ski boots." }]
  gui.set([{ prompt: "u", suggested: [input], calls: [{ ...call, tool }] }])
  gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state, input,
    content: [{ type: "text", text: JSON.stringify({ messages }) }] } }] } })
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const suggestion = gui.footer().children[2].children[0].children[0]
  expect(suggestion.props.label).not.toContain("Turn: m1")
  suggestion.props.onPress()
  await gui.flush()
  const fallback = gui.footer().children[3].children
  expect(fallback[0]).toBe("Preview unavailable")
  expect(JSON.stringify(gui.footer())).not.toContain("thread")
  fallback[1].props.onPress()
  expect(gui.footer().children[3].children[2]).toBe("Library: chat\nSource: thread\nTurn: m1")
  await gui.footer().children[4].props.onPress()
  const details = gui.specs.dialog.render().children[2].children
  expect(details[0].children[0]).toBe("chat / thread / Turn: m1")
  expect(details.slice(1)).toEqual(["user", "Which boots?", "assistant", "Ski boots."])
})

test("the footer distinguishes a completed read of a suggested source and marks its follow-up", async () => {
  const gui = desktop()
  const input = { library: "chat", source: "thread", context: "m1" }
  const tool = "memory_read"
  const messages = [{ id: "m1", role: "assistant", text: "Try A." },
    { id: "m2", role: "user", text: "I picked B.", start: 0 }, { id: "m2", role: "user", text: "Done.", start: 11 }]
  gui.set([{ prompt: "u", suggested: [input, { ...input, library: "elsewhere" }], calls: [{ ...call, tool, opened: input }] }])
  gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state, input,
    content: [{ type: "text", text: JSON.stringify({ messages, followup: "m2" }) }] } }] } })
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const rows = gui.footer().children
  expect(rows).toHaveLength(4)
  const open = rows[2].children[0].children[1]
  expect(open.props.label).toBe("View result · chat")
  expect(JSON.stringify(rows[3])).not.toContain("View result")
  await open.props.onPress()
  const details = gui.specs.dialog.render().children[2].children
  expect(details[0].children[0]).toBe("chat / thread / Context: m1")
  expect(details.slice(1)).toEqual(["assistant", "Try A.", "Next exchange", "user", "I picked B.", "user", "Done."])
})

test("group repeated reads by source without hiding failed or unrelated calls", async () => {
  const gui = desktop()
  const opened = { library: "hermes-main", source: "local-" + "7".repeat(64) }
  const read = { ...call, tool: "memory_read", opened }
  for (const [messageID, id, text] of [["second", "call", "First result"], ["later", "two", "Next result"]]) {
    const messages = [{ role: "user", text }]
    gui.pages.push({ data: { id: messageID, content: [{ ...part, id, name: read.tool, state: {
      ...part.state, input: opened, content: [{ type: "text", text: JSON.stringify({ messages }) }],
    } }] } })
  }
  gui.set([{ prompt: "u", suggested: [opened], calls: [
    read, { ...read, id: "two", messageID: "later" }, { ...call, id: "three", tool: "memory_read", failed: true },
    { ...read, id: "four", opened: { ...opened, library: "other" } },
  ] }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  await gui.flush()
  const rows = gui.footer().children
  expect(rows).toHaveLength(5)
  expect(JSON.stringify(rows)).not.toContain("local-")
  expect(rows[3].props.label).toContain("Failed")
  expect(rows[4].props.label).toBe("Read 4 · other")
  const open = rows[2].children[0].children[1]
  expect(open.props.label).toBe("View 2 reads · Hermes")
  await open.props.onPress()
  const dialog = gui.specs.dialog.render().children
  expect(dialog[1].props.label).toBe("Read 1 · Hermes")
  expect(dialog[2].children).toContain("First result")
  expect(dialog[3].props.label).toBe("Read 2 · Hermes")
  await dialog[3].props.onPress()
  expect(gui.specs.dialog.render().children[3].children).toContain("Next result")
  expect(gui.requests.slice(-2)).toEqual(["GET:/api/session/s/message/second", "GET:/api/session/s/message/later"])
})

test("equal match counts show distinct queries without loading saved messages", async () => {
  const gui = desktop()
  const queries = ["ski boots", "chaussures de ski", "ski sizing"]
  gui.set([{ prompt: "u", suggested: [], calls: queries.map((query, i) => ({ ...call, id: String(i), count: 5, query })) }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const rows = gui.footer().children.slice(2)
  expect(rows).toHaveLength(3)
  for (const [i, query] of queries.entries()) {
    expect(rows[i].children).toContain(query)
    expect(rows[i].children).toContain("5 matches")
    expect(rows[i].props.label).toBe(`Search · ${query} · 5 matches`)
  }
  expect(gui.requests).toEqual(["activity:s"])
})

test("failed Explore calls keep a bounded preview without splitting emoji", () => {
  const log = activity()
  log.prompt(prompt as any)
  log.context(context() as any)
  const prefix = "a".repeat(158)
  log.after({ ...call, tool: "memory_explore", status: "error", input: { query: prefix + "🎿 more" } } as any)
  expect(log.list(sessionID)[0].calls[0].query).toBe(prefix + "…")
})

test("Explore shows context and additional matches without repeating adjacent passages", async () => {
  const gui = desktop()
  const passage = (ordinal: number, text: string) => ({ ordinal, text })
  const after = passage(3, "Correction")
  const hit = { ...ref, passage: passage(2, "Original"), before: [passage(1, "Earlier")],
    after: [after], second_match: { passage: after }, other_passage: passage(4, "Related") }
  const tool = "memory_explore"
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, tool, count: 1 }] }])
  gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state,
    content: [{ type: "text", text: JSON.stringify({ hits: [hit] }) }] } }] } })
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const row = gui.footer().children[2]
  expect(row.children).toContain("1 match")
  expect(row.children).toContain("View")
  await row.props.onPress()
  const details = gui.specs.dialog.render().children[2].children
  expect(details.slice(1)).toEqual(["notes / Gear.md", "Before", "Earlier", "Match", "Original",
    "After", "Correction", "Related passage", "Related"])
  gui.specs.dialog.render().children[1].props.onPress()
  expect(gui.specs.dialog.render().children).toHaveLength(2)
})

test("Explore labels the requested reserve separately and shows earlier user passages once", async () => {
  const gui = desktop()
  const tool = "memory_explore"
  const earlier = { ordinal: 1, text: "Original user account" }
  const hit = { ...ref, passage: { ordinal: 3, text: "Reply" }, earlier_user: earlier, before: [earlier] }
  const reserve = { library: "chat", source: "thread", passage: { ordinal: 2, text: "Another reply" },
    earlier_user: { ...earlier, text: "Other user account" } }
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, tool, count: 1 }] }])
  gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state,
    input: { query: "train", mode: "hybrid", includeReserve: true },
    content: [{ type: "text", text: JSON.stringify({ hits: [hit], reserve }) }] } }] } })
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  await gui.footer().children[2].props.onPress()
  expect(gui.specs.dialog.render().children[2].children.slice(1)).toEqual([
    "notes / Gear.md", "Earlier user passage", "Original user account", "Match", "Reply",
    "Additional source", "chat / thread", "Earlier user passage", "Other user account", "Match", "Another reply",
  ])
})

test("a failed read of the active conversation shows its saved error", async () => {
  const gui = desktop()
  const tool = "memory_read"
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, tool, current: true, failed: true }] }])
  gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: {
    status: "error", input: { library: "opencode", source: "s" }, error: { message: "Saved failure" },
  } }] } })
  gui.footer()
  await gui.flush()
  const toggle = gui.footer().children[0]
  expect(toggle.props.label).toBe("Memory · 1 failed")
  toggle.props.onPress()
  const row = gui.footer().children[2]
  expect(row.children).toContain("This conversation")
  await row.props.onPress()
  expect(gui.specs.dialog.render().children[2].children).toContain("Saved failure")
})

test("updates keep their query, UTC timestamps and truncation notice when reopened from history", async () => {
  const gui = desktop()
  const log = activity()
  log.prompt(prompt as any)
  log.context(context() as any)
  const input = { query: "sleeper refund", mode: "updates" }
  const metadata = { matches: 2, truncated: true }
  log.after({ ...call, input, result: { metadata } } as any)
  gui.set(log.list(sessionID))
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  expect(gui.footer().children[2].props.label).toBe("Updates · sleeper refund · Incomplete")
  const hit = { library: "chat", source: "thread", created_ms: 1000, passage: { ordinal: 4, text: "Refund approved." } }
  const output = { hits: [hit, { ...hit, source: "older", created_ms: undefined }], truncated: true }
  const message = { ...saved, content: [{ ...part, state: { ...part.state, input, metadata,
    content: [{ type: "text", text: JSON.stringify(output) }] } }] }
  gui.pages.push({ data: [message, { type: "user" }] }, { data: message })
  gui.specs.menu.run(saved.id, { sessionId: "s", role: "assistant" })
  await gui.flush()
  const row = gui.specs.dialog.render().children[1]
  expect(row.props.label).toBe("Updates · sleeper refund · Incomplete")
  await row.props.onPress()
  const details = gui.specs.dialog.render().children[2].children
  expect(details[0].children[0]).toBe(input.query)
  expect(details.slice(1)).toEqual(["chat / thread · 1970-01-01 00:00:01.000 UTC", "Refund approved.",
    "chat / older", "Refund approved.", "Incomplete search. A limit was reached or a source changed."])
  details[0].children[1].props.onPress()
  expect(gui.specs.dialog.render().children[2].children[1]).toContain('"mode": "updates"')
})

test("a truncated scan with no user hits cannot rule out a correction", async () => {
  const gui = desktop()
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, updates: true }] }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  gui.pages.push({ data: { ...saved, content: [{ ...part, state: { ...part.state,
    input: { query: "ferry", mode: "updates" },
    content: [{ type: "text", text: JSON.stringify({ hits: [], truncated: true }) }] } }] } })
  await gui.footer().children[2].props.onPress()
  const text = JSON.stringify(gui.specs.dialog.render())
  expect(text).toContain("Incomplete search")
  expect(text).not.toContain("No matches")
})

test("after reads label the anchor, dated fragments and empty results", async () => {
  const gui = desktop()
  const tool = "memory_read"
  const input = { library: "chat", source: "thread", after: "u1" }
  gui.set([{ prompt: "u", suggested: [], calls: [{ ...call, tool }] }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const inspect = async (messages: object[]) => {
    gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state, input,
      content: [{ type: "text", text: JSON.stringify({ messages }) }] } }] } })
    await gui.footer().children[2].props.onPress()
    return gui.specs.dialog.render().children[2].children
  }
  const details = await inspect([{ role: "user", text: "Second.", created_ms: 0 }, { role: "user", text: "Third." }])
  expect(details[0].children[0]).toBe("chat / thread / After: u1")
  expect(details.slice(1)).toEqual(["user · 1970-01-01 00:00:00.000 UTC", "Second.", "user", "Third."])
  expect((await inspect([])).slice(1)).toEqual(["No later user messages in this indexed source."])
})

test("live and saved rows show the same failure and literal retry labels", async () => {
  const gui = desktop()
  const log = activity()
  log.prompt(prompt as any)
  log.context(context() as any)
  const input = { query: "/train" }
  const error = { message: "Harkback: Queue timeout. The reader was busy. Retry later." }
  const metadata = { literal: true, matches: 2 }
  log.after({ ...call, status: "error", error, input } as any)
  log.after({ ...call, id: "second", result: { metadata }, input } as any)
  const entries = log.list(sessionID)
  expect(entries[0].calls[0].failure).toBe("Queue timeout")
  expect(JSON.stringify(entries)).not.toContain("reader was busy")
  gui.set(entries)
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const labels = ["Search · /train · Queue timeout", "Search · /train · Literal · 2 matches"]
  expect(gui.footer().children.slice(2).map((row: any) => row.props.label)).toEqual(labels)
  const message = { ...saved, content: [
    { ...part, state: { status: "error", error, input } },
    { ...part, id: "second", state: { ...part.state, input, metadata } },
    { ...part, id: "unknown", state: { status: "error", error: { message: "Harkback: Private diagnostic." }, input } },
  ] }
  gui.pages.push({ data: [message, { type: "user" }] })
  gui.specs.menu.run(saved.id, { sessionId: "s", role: "assistant" })
  await gui.flush()
  expect(gui.specs.dialog.render().children.slice(1).map((row: any) => row.props.label)).toEqual([...labels, "Search · /train · Failed"])
})

test("count only the first completed read of each suggested source in a turn", () => {
  const log = activity()
  log.prompt(prompt as any)
  log.context(context() as any)
  log.suggested(sessionID, "u", [note, { ...note, ref: { ...ref, source: "Second.md" } }], 8)
  log.reading(sessionID, "notes", ref.source) // failed read: never completed
  const one = log.reading(sessionID, "notes", ref.source)
  const concurrent = log.reading(sessionID, "notes", ref.source)
  expect(log.reading(sessionID, "chat", ref.source)()).toBe(false)
  expect(log.reading("other", "notes", ref.source)()).toBe(false)
  expect(log.reading(sessionID, "notes", "Second.md")()).toBe(true)
  log.context({ sessionID, messages: [] } as any)
  expect(one()).toBe(true)
  expect(concurrent()).toBe(false)
  expect(log.reading(sessionID, "notes", ref.source)()).toBe(false)
})
