import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { activity } from "../plugin/activity"
import { recall } from "../plugin/recall"

const sessionID = "s"
const prompt = { sessionID, messageID: "u", prompt: { text: "Change my ski boots" } }
const context = () => ({
  sessionID, tools: { memory_read: {} },
  messages: [{ id: "u", role: "user", content: [{ type: "text", text: prompt.prompt.text }] }],
})
const call = { sessionID, id: "call", messageID: "second", tool: "memory_search", status: "completed" }
const ref = { library: "notes", source: "Gear.md" }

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

test("activity retains a bounded number of references and calls", () => {
  const log = activity()
  for (let i = 0; i < 128; i++) log.suggested("s", String(i), [ref], 0)
  log.prompt(prompt as any)
  log.context(context() as any)
  for (let i = 0; i < 35; i++) log.after({ ...call, id: String(i) } as any)
  expect(log.list("s")).toHaveLength(128)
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
function desktop() {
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
  expect(rows[2].children).toContain("Gear.md")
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

test("suggestions reveal the full reference locally and collapse with the footer", async () => {
  const gui = desktop()
  const source = "Notes/Winter/Gear.md"
  gui.set([{ prompt: "u", suggested: [{ ...ref, source, message: "body" }], calls: [] }])
  gui.footer()
  await gui.flush()
  gui.footer().children[0].props.onPress()
  const suggestion = gui.footer().children[2]
  expect(suggestion.children).toContain("Gear.md")
  expect(suggestion.children).not.toContain(source)
  suggestion.props.onPress()
  expect(gui.footer().children[3]).toBe(`notes\n${source}\nbody`)
  gui.footer().children[0].props.onPress()
  gui.footer().children[0].props.onPress()
  expect(gui.footer().children).toHaveLength(3)
  expect(gui.requests).toEqual(["activity:s"])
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
  const suggestion = gui.footer().children[2]
  expect(suggestion.props.label).toContain("Turn: m1")
  suggestion.props.onPress()
  expect(gui.footer().children[3]).toBe("chat\nthread\nTurn: m1")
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
  expect(rows[2].props.label).toContain("source read")
  expect(rows[3].props.label).not.toContain("source read")
  await rows[4].props.onPress()
  const details = gui.specs.dialog.render().children[2].children
  expect(details[0].children[0]).toBe("chat / thread / Context: m1")
  expect(details.slice(1)).toEqual(["assistant", "Try A.", "Next exchange", "user", "I picked B.", "user", "Done."])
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
  const inspect = async (messages: object[], direct = false) => {
    gui.pages.push({ data: { ...saved, content: [{ ...part, name: tool, state: { ...part.state, input,
      content: [{ type: "text", text: JSON.stringify({ messages, current_conversation: direct }) }] } }] } })
    await gui.footer().children[2].props.onPress()
    return gui.specs.dialog.render().children[2].children
  }
  const details = await inspect([{ role: "user", text: "Second.", created_ms: 0 }, { role: "user", text: "Third." }])
  expect(details[0].children[0]).toBe("chat / thread / After: u1")
  expect(details.slice(1)).toEqual(["user · 1970-01-01 00:00:00.000 UTC", "Second.", "user", "Third."])
  expect((await inspect([])).slice(1)).toEqual(["No later user messages in this indexed source."])
  expect((await inspect([], true)).slice(1)).toEqual(["Read directly from OpenCode", "No later user messages in this conversation."])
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

test("live and saved reads distinguish another library with the same source ID", async () => {
  const gui = desktop()
  const log = activity("opencode")
  log.prompt(prompt as any)
  log.context(context() as any)
  const content = [{ library: "notes", source: sessionID }, { library: "opencode", source: "current" }].map((input, i) => {
    const tool = "memory_read", id = "part" + i
    const metadata = i ? { current_conversation: true } : {}
    log.after({ ...call, tool, id, input, result: { metadata } } as any)
    return { ...part, id, name: tool, state: { ...part.state, input, metadata } }
  })
  const entries = log.list(sessionID)
  expect(entries[0].calls.map(c => !!c.current)).toEqual([false, true])
  gui.pages.push({ data: [{ ...saved, content }, { type: "user" }] })
  gui.specs.menu.run(saved.id, { sessionId: sessionID, role: "assistant" })
  await gui.flush()
  const rows = gui.specs.dialog.render().children.slice(1)
  expect(rows[0].children).not.toContain("This conversation")
  expect(rows[1].children).toContain("This conversation")
})
