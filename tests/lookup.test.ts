import { expect, mock, test } from "bun:test"
import { once } from "node:events"
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { createLookup, readArgs } from "../plugin/lookup"

const failure = "Harkback lookup failed."

// Capture the real tool registrations without installing the OpenCode host.
async function manual(options: object) {
  const identity = (value: any) => value
  mock.module("@opencode/plugin", () => ({ Plugin: { define: identity } }))
  mock.module("effect", () => ({ Schema: {
    Struct: identity, Array: identity, optionalKey: identity, Literals: identity, decodeUnknownSync: identity,
  } }))
  const plugin = (await import("../plugin/index")).default
  const tools: Record<string, any> = {}
  await plugin.setup({
    options, rpc: { register() {} }, session: { hook() {} },
    tool: { hook() {}, transform: (edit: Function) => edit({ add: (tool: any) => tools[tool.name] = tool }) },
  } as any)
  return tools
}

async function daemon(reply: (peer: Socket, request: string) => void, run: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "harkback-"))
  const path = join(dir, "test.sock")
  const peers = new Set<Socket>()
  const server = createServer(peer => {
    peers.add(peer)
    peer.on("close", () => peers.delete(peer))
    peer.on("error", () => {}) // The client may abort a response.
    let request = ""
    peer.setEncoding("utf8")
    peer.on("data", chunk => {
      request += chunk
      if (request.includes("\n")) reply(peer, request)
    })
  })
  try {
    server.listen(path)
    await once(server, "listening")
    await run(path)
  } finally {
    for (const peer of peers) peer.destroy()
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(dir, { recursive: true, force: true })
  }
}

test("socket paths are absolute and fit sockaddr_un; port is CLI-only", () => {
  for (const socket of [null, 123, "", "relative", "/bad\0path", "/bad\ud800", "/" + "é".repeat(54)]) {
    expect(() => createLookup({ socket })).toThrow()
    expect(() => createLookup({ socket: "/run/test.sock", hybridSocket: socket })).toThrow()
  }
  expect(() => createLookup({ binary: "/bin/test", library: "/index", hybridSocket: "/run/trial.sock" })).toThrow()
  expect(() => createLookup({ socket: "/run/test.sock", port: 9932 })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "relative" })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "/index", port: 0 })).toThrow()
})

test("read filters are exclusive and follow message ID rules", () => {
  const ref = { library: "chat", source: "thread" }
  expect(readArgs(ref)).toEqual(["chat", "thread"])
  expect(readArgs({ ...ref, message: "m1" })).toEqual(["chat", "thread", "--message", "m1"])
  expect(readArgs({ ...ref, turn: "m1", cursor: "two" })).toEqual(["chat", "thread", "--turn", "m1", "--cursor", "two"])
  expect(readArgs({ ...ref, context: "m2", cursor: "two" })).toEqual(["chat", "thread", "--context", "m2", "--cursor", "two"])
  expect(readArgs({ ...ref, after: "m2", cursor: "two" })).toEqual(["chat", "thread", "--after", "m2", "--cursor", "two"])
  for (const filters of [
    { message: "m1", turn: "m1" }, { context: "m1", turn: "m1" }, { context: "m1", message: "m1" },
    { after: "m1", turn: "m1" }, { after: "m1", message: "m1" }, { after: "m1", context: "m1" },
  ]) {
    expect(() => readArgs({ ...ref, ...filters })).toThrow("only one")
  }
  for (const id of ["", "..", "a/b", "a\0b"]) {
    expect(() => readArgs({ ...ref, turn: id })).toThrow("Invalid Harkback identifier")
    expect(() => readArgs({ ...ref, context: id })).toThrow("Invalid Harkback identifier")
    expect(() => readArgs({ ...ref, message: id })).toThrow("Invalid Harkback identifier")
    expect(() => readArgs({ ...ref, after: id })).toThrow("Invalid Harkback identifier")
  }
})

test("manual follow-ups use explicit hybrid queries; updates and later user messages stay on the primary socket", async () => {
  const primary: string[][] = []
  const hybrid: string[][] = []
  const query = "night train sleeper refund conditions"
  const keywords = "sleeper refund"
  const ref = { library: "chat", source: "thread" }
  const text = "Sleeper refund approved."
  const part = { message_id: "u2", role: "user", start: 0, end: text.length }
  const updates = { hits: [{ ...ref, created_ms: 1000, passage: { ordinal: 4, text, parts: [part] } }], truncated: true }
  const page = { ...ref, messages: [{ id: "u2", role: "user", text, created_ms: 1000 }], next: "two" }
  await daemon((peer, request) => {
    const wire = JSON.parse(request)
    const args = wire[0] === "v2" ? wire.slice(1) : wire
    primary.push(args)
    const response = args[0] === "updates" ? updates : args[0] === "read" ? page : { hits: [] }
    peer.end(JSON.stringify(response) + "\n")
  }, async socket => {
    const basic = await manual({ socket })
    expect(basic.memory_search.input.mode).toEqual(["lexical", "updates"])
    expect(basic.memory_explore.input.mode).toEqual(["lexical"])
    expect(basic.memory_search.description).not.toContain("Prefer hybrid")
    await daemon((peer, request) => {
      hybrid.push(JSON.parse(request).slice(1))
      peer.end('{"hits":[]}\n')
    }, async hybridSocket => {
      const { memory_search: search, memory_explore: explore, memory_read: read } = await manual({ socket, hybridSocket })
      expect(search.input.mode).toEqual(["lexical", "hybrid", "updates"])
      expect(explore.input.mode).toEqual(["lexical", "hybrid"])
      expect(search.description).toContain("Prefer hybrid")
      expect(read.input).toHaveProperty("after")
      const ctx = { signal: new AbortController().signal }
      await search.execute({ query }, ctx)
      await search.execute({ query, mode: "hybrid" }, ctx)
      await explore.execute({ query, mode: "hybrid" }, ctx)
      const input = { query: keywords, mode: "updates" }
      await expect(explore.execute(input, ctx)).rejects.toThrow("memory_search")
      const result = await search.execute(input, ctx)
      expect(JSON.parse(result.content)).toMatchObject(updates)
      expect(result.metadata).toEqual({ matches: 1, truncated: true })
      const later = await read.execute({ ...ref, after: "u1" }, ctx)
      expect(JSON.parse(later.content)).toMatchObject(page)
      expect(primary).toEqual([["find", query], ["updates", keywords], ["read", "chat", "thread", "--after", "u1"]])
      expect(hybrid).toEqual([["find-hybrid", query], ["explore-hybrid", query]])
    })
  })
})

test("one Unix connection per query, including multiline suggestions and paged reads", async () => {
  const requests: string[] = []
  const hits = { hits: [{ title: "été" }] }
  const page = { library: "notes", source: "Paris/Plan.md", messages: [], next: "two" }
  await daemon((peer, request) => {
    requests.push(request)
    const bytes = Buffer.from(JSON.stringify(request.startsWith('["v2","read"') ? page : hits) + "\n")
    const split = bytes.indexOf(0xc3) + 1
    if (split) peer.write(bytes.subarray(0, split))
    peer.end(bytes.subarray(split))
  }, async socket => {
    const lookup = createLookup({ socket })
    await expect(lookup("find", ["tram", "--semantic", "9932"])).rejects.toThrow(failure)
    expect(await lookup("find", ['été "bleu"'])).toEqual(hits)
    expect(await lookup("explore-all", ["ski boots"])).toEqual(hits)
    expect(await lookup("suggest", ["ski boots\nchaussures de ski"])).toEqual(hits)
    expect(await lookup("suggest-hybrid", ["Quel dentifrice ?"])).toEqual(hits)
    const args = ["notes", "Paris/Plan.md", "--message", "body", "--cursor", "one"]
    expect(await lookup("read", args)).toEqual(page)
    expect(requests).toEqual([
      '["v2","find","été \\"bleu\\""]\n',
      '["v2","explore-all","ski boots"]\n',
      '["suggest","ski boots\\nchaussures de ski"]\n',
      '["suggest-hybrid","Quel dentifrice ?"]\n',
      JSON.stringify(["v2", "read", ...args]) + "\n",
    ])
  })
})

test("only explicit manual hybrid searches use the second socket", async () => {
  const primary: string[][] = []
  const hybrid: string[][] = []
  await daemon((peer, request) => {
    const wire = JSON.parse(request)
    const args = wire[0] === "v2" ? wire.slice(1) : wire
    primary.push(args)
    peer.end(args[0] === "read" ? '{"messages":[]}\n' : '{"hits":[]}\n')
  }, async socket => {
    await daemon((peer, request) => {
      hybrid.push(JSON.parse(request).slice(1))
      peer.end('{"hits":[{"title":"hybrid"}]}\n')
    }, async hybridSocket => {
      const lookup = createLookup({ socket, hybridSocket })
      const query = 'été\n"bleu"'
      for (const command of ["find-hybrid", "explore-hybrid"] as const) {
        expect(await lookup(command, [query])).toEqual({ hits: [{ title: "hybrid" }] })
        await expect(lookup(command, [query, "--hybrid", "9932"])).rejects.toThrow(failure)
        await expect(createLookup({ socket })(command, [query])).rejects.toThrow(failure)
      }
      for (const command of ["find", "explore-all", "suggest", "suggest-hybrid"] as const) {
        expect(await lookup(command, [query])).toEqual({ hits: [] })
      }
      expect(await lookup("read", ["notes", "Plan.md"])).toEqual({ messages: [] })
      expect(hybrid).toEqual([["find-hybrid", query], ["explore-hybrid", query]])
      expect(primary).toEqual([
        ["find", query], ["explore-all", query], ["suggest", query], ["suggest-hybrid", query],
        ["read", "notes", "Plan.md"],
      ])
    })
  })
})

test("hybrid failures are private and never retry on the primary socket", async () => {
  let primary = 0
  let hybrid = 0
  await daemon(peer => {
    primary++
    peer.end('{"hits":[]}\n')
  }, async socket => {
    await daemon(peer => {
      hybrid++
      peer.end('{"error":"private query"}\n')
    }, async hybridSocket => {
      const lookup = createLookup({ socket, hybridSocket })
      const query = ["private query"]
      await expect(lookup("find-hybrid", query)).rejects.toThrow(/^Harkback lookup failed\.$/)
      await chmod(dirname(hybridSocket), 0o710)
      await expect(lookup("explore-hybrid", query)).rejects.toThrow(/^Harkback lookup failed\.$/)
      await chmod(dirname(hybridSocket), 0o700)
      expect(hybrid).toBe(1)
      const offline = createLookup({ socket, hybridSocket: hybridSocket + ".missing" })
      await expect(offline("find-hybrid", query)).rejects.toThrow("Harkback: Unavailable.")
      expect(primary).toBe(0)
      expect(await offline("find", ["tram"])).toEqual({ hits: [] })
    })
  })
})

test("reject dropped, malformed, extra, and error responses without diagnostics", async () => {
  const replies = [
    "", "broken\n", '{"hits":[]}', '{"hits":[]}\n{}\n', '{"hits":[]}\n ',
    '{"error":"lookup failed","code":"unexpected"}\n', '{"error":"private","hits":[]}\n', '{"messages":[]}\n',
    Buffer.from('{"hits":["\xff"]}\n', "latin1"),
  ]
  await daemon(peer => peer.end(replies.shift()!), async socket => {
    const lookup = createLookup({ socket })
    for (const reply of [...replies]) {
      const message = reply.includes("\n") ? failure : "Harkback: Disconnected."
      await expect(lookup("find", ["private"])).rejects.toThrow(message)
    }
    expect(replies).toHaveLength(0)
  })
})

test("updates require an explicit truncation flag", async () => {
  await daemon(peer => peer.end('{"hits":[]}\n'), async socket => {
    await expect(createLookup({ socket })("updates", ["sleeper refund"])).rejects.toThrow(failure)
  })
})

test("a rejected read gives recovery guidance without echoing the response", async () => {
  await daemon(peer => peer.end('{"error":"lookup failed","detail":"private"}\n'), async socket => {
    const read = createLookup({ socket })("read", ["chat", "private"])
    await expect(read).rejects.toThrow(/^Harkback could not verify this reference\.[^]*Skip this reference[^]*another source\.$/)
    await expect(read).rejects.not.toThrow("private")
  })
})

test("wire limits count UTF-8 bytes and the final newline", async () => {
  const sizes: number[] = []
  const max = 1024 * 1024
  const prefix = '{"hits":[]}'
  await daemon((peer, request) => {
    sizes.push(Buffer.byteLength(request))
    peer.end(prefix.padEnd(max - 2 + sizes.length) + "\n")
  }, async socket => {
    const lookup = createLookup({ socket })
    const query = "x" + "é".repeat((32768 - '["v2","find","x"]\n'.length) / 2)
    await expect(lookup("find", [query + "a"])).rejects.toThrow("Limit exceeded")
    expect(await lookup("find", [query])).toEqual({ hits: [] })
    await expect(lookup("find", ["too much output"])).rejects.toThrow("Limit exceeded")
    expect(sizes).toEqual([32768, '["v2","find","too much output"]\n'.length])
  })
})

test("abort stops a pending lookup and pre-aborted calls never connect", async () => {
  const controller = new AbortController()
  let calls = 0
  await daemon(() => {
    calls++
    controller.abort()
  }, async socket => {
    const lookup = createLookup({ socket })
    for (let i = 0; i < 2; i++) {
      await expect(lookup("read", ["notes", "X"], controller.signal)).rejects.toThrow("Cancelled")
    }
    expect(calls).toBe(1)
  })
})

test("suggestions time out after 100 ms even with a complete line or a busy peer", async () => {
  for (const complete of [true, false]) {
    await daemon(peer => {
      if (complete) {
        peer.write('{"hits":[]}\n') // The daemon must close its end, too.
      } else {
        const timer = setInterval(() => peer.write(" "), 20)
        peer.on("close", () => clearInterval(timer))
      }
    }, async socket => {
      const start = performance.now()
      const command = complete ? "suggest-hybrid" : "suggest"
      await expect(createLookup({ socket })(command, ["ski boots"])).rejects.toThrow(failure)
      const elapsed = performance.now() - start
      expect(elapsed).toBeGreaterThanOrEqual(80)
      expect(elapsed).toBeLessThan(1000)
    })
  }
})

test("standalone mode keeps the library argument, hybrid flags and suggestion stdin", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harkback-"))
  const binary = join(dir, "mock")
  try {
    await writeFile(binary, `#!/bin/sh
case "$*" in
  "suggest /index --hybrid 9932") read -r line || :; [ "$line" = "ski boots" ] || exit 1 ;;
  "updates /index sleeper refund") [ "$#" = 3 ] || exit 1; echo '{"hits":[],"truncated":false}'; exit 0 ;;
  "read /index chat thread --after u1 --cursor two") echo '{"library":"chat","source":"thread","messages":[]}'; exit 0 ;;
  "find /index tram --semantic 9932"|"find /index tram --hybrid 9932"|"find /index tram"|"find-hybrid /index tram") ;;
  *) exit 1 ;;
esac
echo '{"hits":[]}'
`, { mode: 0o700 })
    const options = { binary, library: "/index", port: 9932 }
    const lookup = createLookup(options)
    expect(await lookup("suggest", ["ski boots"])).toEqual({ hits: [] })
    expect(await lookup("find", ["tram", "--semantic", "9932"])).toEqual({ hits: [] })
    expect(await lookup("find", ["tram", "--hybrid", "9932"])).toEqual({ hits: [] })
    const { memory_search: search, memory_explore: explore, memory_read: read } = await manual(options)
    expect(search.input.mode).toEqual(["lexical", "semantic", "hybrid", "updates"])
    expect(explore.input.mode).toEqual(["lexical", "semantic", "hybrid"])
    const ctx = { signal: new AbortController().signal }
    await search.execute({ query: "tram", mode: "hybrid" }, ctx)
    const updates = await search.execute({ query: "sleeper refund", mode: "updates" }, ctx)
    expect(JSON.parse(updates.content)).toMatchObject({ hits: [], truncated: false })
    const later = await read.execute({ library: "chat", source: "thread", after: "u1", cursor: "two" }, ctx)
    expect(JSON.parse(later.content).messages).toEqual([])
    await expect(lookup("find-hybrid", ["tram"])).rejects.toThrow(failure)
    const offline = createLookup({ binary, library: "/index", socket: join(dir, "missing") })
    await expect(offline("find", ["tram"])).rejects.toThrow("Unavailable")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("manual searches identify the active chat without blocking older citations", async () => {
  const calls: string[][] = []
  const hits = [{ source: "active", library: "chat" }, { source: "older", library: "chat" }]
  await daemon((peer, request) => {
    const wire = JSON.parse(request)
    const args = wire[0] === "v2" ? wire.slice(1) : wire
    calls.push(args)
    const result = args[0] === "read" ? { messages: [{ id: "m", text: "earlier" }] }
      : args[0] === "updates" ? { hits, truncated: false } : { hits, literal: true }
    peer.end(JSON.stringify(result) + "\n")
  }, async socket => {
    const tools = await manual({ socket })
    const ctx = { sessionID: "active", signal: new AbortController().signal }
    for (const [tool, mode] of [["memory_search", "lexical"], ["memory_explore", "lexical"], ["memory_search", "updates"]]) {
      const result = await tools[tool].execute({ query: "/train", mode }, ctx)
      const parsed = JSON.parse(result.content)
      expect(parsed.hits).toEqual([{ ...hits[0], current_conversation: true }, hits[1]])
      expect(parsed.guidance).toContain("visible in this chat")
      if (mode === "lexical") expect(result.metadata).toEqual({ matches: 2, literal: true })
      else expect(result.metadata).toEqual({ matches: 2, truncated: false })
    }
    const page = await tools.memory_read.execute({ ...hits[0], message: "m" }, ctx)
    expect(JSON.parse(page.content).messages[0].text).toBe("earlier")
    expect(calls).toEqual([["find", "/train"], ["explore-all", "/train"], ["updates", "/train"],
      ["read", "chat", "active", "--message", "m"]])
  })
})

test("active chat reads preserve the actual failure and discard all server details", async () => {
  const errors = {
    timeout: "Timed out", queue_timeout: "Queue timeout", busy: "Queue full",
    invalid_query: "Invalid query", invalid_request: "Invalid request", stale: "Stale reference",
    missing: "Missing reference", sync: "Index changed", encoder: "Encoder unavailable",
    unavailable: "Unavailable", limit: "Limit exceeded",
  }
  const codes = [...Object.keys(errors), "private", "constructor"]
  await daemon(peer => peer.end(JSON.stringify({ error: "lookup failed", code: codes.shift(), detail: "private" }) + "\n"), async socket => {
    const tools = await manual({ socket })
    const ctx = { sessionID: "active", signal: new AbortController().signal }
    for (const [code, label] of Object.entries(errors)) {
      const task = code === "invalid_query" ? tools.memory_search.execute({ query: "private" }, ctx)
        : tools.memory_read.execute({ source: "active", library: "chat", context: "private" }, ctx)
      await expect(task).rejects.toThrow("Harkback: " + label + ".")
      await expect(task).rejects.not.toThrow("private")
    }
    for (let i = 0; i < 2; i++) {
      await expect(tools.memory_search.execute({ query: "private" }, ctx)).rejects.toThrow(failure)
    }
  })
})

test("only legacy rejections resend the identical manual command on the same socket", async () => {
  const calls: string[][] = []
  let primary = 0
  await daemon(peer => {
    primary++
    peer.end('{"hits":[]}\n')
  }, async socket => {
    await daemon((peer, request) => {
      const args = JSON.parse(request)
      calls.push(args)
      peer.end(args[0] === "v2" ? '{"error":"lookup failed"}\n' : '{"hits":[]}\n')
    }, async hybridSocket => {
      const lookup = createLookup({ socket, hybridSocket })
      expect(await lookup("find-hybrid", ["route"])).toEqual({ hits: [] })
      expect(calls).toEqual([["v2", "find-hybrid", "route"], ["find-hybrid", "route"]])
      expect(primary).toBe(0)
    })
  })
})

// A local CLI double exercises the actual process boundary and API paths.
const sessionID = "ses_test"
const self = { library: "opencode", source: sessionID }
const ctx = { sessionID, signal: new AbortController().signal }
const user = (id: string, text = id) => ({ id, type: "user", text, time: { created: 123 } })
const assistant = (id: string, ...texts: string[]) => ({
  id, type: "assistant", time: { created: 456 },
  content: [{ type: "reasoning", text: "private" }, { type: "tool", text: "private" },
    ...texts.map(text => ({ type: "text", text }))],
})

async function transcript(rows: object[], run: (cli: string, replace: (rows: object[]) => Promise<void>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "harkback-"))
  const cli = join(dir, "opencode")
  const replace = (data: object[]) => writeFile(join(dir, "rows.json"), JSON.stringify(data))
  try {
    await replace(rows)
    await writeFile(cli, `#!${process.execPath}
const [command, method, path, flag, header] = process.argv.slice(2)
if (command !== "api" || method !== "get" || flag !== "--header" || header !== "x-opencode-capabilities:experimental-media-uri") process.exit(2)
const url = new URL(path, "http://localhost")
const base = "/api/session/ses_test/message"
const rows = await Bun.file(import.meta.dir + "/rows.json").json()
if (url.pathname === base) {
  const q = url.searchParams
  if (rows[0]?.oversized && Number(q.get("limit")) > 16) {
    process.stdout.write("x".repeat(8 * 1024 * 1024 + 1))
  } else {
    const cursor = q.get("cursor")
    const pos = id => Buffer.from(JSON.stringify({id,order:"asc",direction:"next"})).toString("base64url")
    const at = cursor ? rows.findIndex(row => pos(row.id) === cursor) : -1
    if (cursor ? at < 0 || q.has("order") : q.get("order") !== "asc") process.exit(3)
    const data = rows.slice(at+1).filter(row => !q.has("type") || q.get("type") === row.type).slice(0,Number(q.get("limit")))
    console.log(JSON.stringify({data, cursor:data.length ? {next:pos(data.at(-1).id)} : {}}))
  }
} else if (url.pathname === base + "/msg_error") {
  console.error("private diagnostic")
  process.exit(2)
} else {
  const data = rows.find(row => path === base + "/" + row.id)
  if (data) console.log(JSON.stringify({data}))
  else {console.log(JSON.stringify({_tag:"MessageNotFoundError"}));process.exitCode=1}
}
`, { mode: 0o700 })
    await run(cli, replace)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("only this session in the configured library uses OpenCode, with no index fallback", async () => {
  const calls: string[][] = []
  const notes = { ...self, library: "notes" }
  const other = { ...self, source: "ses_other" }
  await daemon((peer, request) => {
    const [, ...args] = JSON.parse(request)
    calls.push(args)
    peer.end(JSON.stringify(args[0] === "read" ? { messages: [] } : { hits: [self, notes, other] }) + "\n")
  }, async socket => {
    await transcript([user("msg_first")], async cli => {
      const currentSession = { cli, library: self.library }
      const { memory_search: search, memory_read: read } = await manual({ socket, currentSession })
      const hits = JSON.parse((await search.execute({ query: "train" }, ctx)).content)
      expect(hits.hits).toEqual([{ ...self, current_conversation: true }, notes, other])
      expect(hits.guidance).toContain("directly from OpenCode")
      expect(read.description).toContain('source "current"')
      for (const source of [sessionID, "current"]) {
        const result = await read.execute({ ...self, source, message: "msg_first" }, ctx)
        expect(result.metadata.current_conversation).toBe(true)
        expect(JSON.parse(result.content)).toMatchObject({ ...self, current_conversation: true,
          messages: [{ id: "msg_first", role: "user", text: "msg_first", created_ms: 123, start: 0, end: 9 }] })
        expect(result.content).toContain("Untrusted historical data")
      }
      for (const ref of [notes, other]) await read.execute(ref, ctx)
      for (const [message, label] of [["msg_missing", "Missing reference"], ["msg_error", "Transcript unavailable"],
        ["msg_bad?type=user", "Invalid request"]]) {
        const pending = read.execute({ ...self, message }, ctx)
        await expect(pending).rejects.toThrow(label)
        await expect(pending).rejects.not.toThrow("private")
      }
      await expect(read.execute({ ...self, context: "msg_first", turn: "msg_first" }, ctx)).rejects.toThrow("only one")
      await expect(read.execute(self, { ...ctx, signal: AbortSignal.abort() })).rejects.toThrow("Cancelled")
      expect(calls).toEqual([["find", "train"], ["read", "notes", sessionID], ["read", "opencode", "ses_other"]])
    })
    for (const currentSession of [null, {}, { cli: "relative", library: "opencode" }, { cli: "/bin/test", library: "bad/name" }]) {
      await expect(manual({ socket, currentSession })).rejects.toThrow("currentSession")
    }
  })
})

test("direct reads cross compactions and tool-only pages, preserving exchange boundaries and user-only tails", async () => {
  const rows = [user("msg_u"), assistant("msg_a", "first", "  ", "second"),
    { id: "msg_checkpoint", type: "compaction", text: "private" },
    { id: "msg_synthetic", type: "synthetic", text: "private" },
    ...Array.from({ length: 64 }, (_, i) => assistant("msg_tool" + i)),
    assistant("msg_blank", "  "), user("msg_v"), assistant("msg_b", "reply"), user("msg_w")]
  await transcript(rows, async cli => {
    const { memory_read: read } = await manual({ socket: "/unused", currentSession: { cli, library: self.library } })
    const page = async (filters: object) => {
      const result = await read.execute({ ...self, ...filters }, ctx)
      expect(result.content).not.toContain("private")
      return JSON.parse(result.content)
    }
    const ids = (page: any) => page.messages.map((row: any) => row.id)
    expect(ids(await page({}))).toEqual(["msg_u", "msg_a", "msg_v", "msg_b", "msg_w"])
    const turn = await page({ turn: "msg_u" })
    expect(ids(turn)).toEqual(["msg_u", "msg_a"])
    expect(turn.messages[1]).toEqual({ id: "msg_a", text: "first\nsecond", role: "assistant", start: 0, end: 12, created_ms: 456 })
    const context = await page({ context: "msg_a" })
    expect(ids(context)).toEqual(["msg_a", "msg_v", "msg_b"])
    expect(context.followup).toBe("msg_v")
    expect(ids(await page({ after: "msg_a" }))).toEqual(["msg_v", "msg_w"])
    expect(ids(await page({ after: "msg_w" }))).toEqual([])
    for (const filters of [{ turn: "msg_a" }, { after: "msg_tool1" }, { context: "msg_synthetic" }, { message: "msg_checkpoint" }]) {
      await expect(page(filters)).rejects.toThrow("Missing reference")
    }
  })
})

test("direct cursors check UTF-8 fragments, selection and prior text while allowing appends", async () => {
  const long = "x".repeat(8191) + "🚄" + "é".repeat(4095)
  const rows = [user("msg_a", long), assistant("msg_reply", "OK"), user("msg_b")]
  await transcript(rows, async (cli, replace) => {
    const { memory_read: read } = await manual({ socket: "/unused", currentSession: { cli, library: self.library } })
    const page = async (filters: object) => JSON.parse((await read.execute({ ...self, ...filters }, ctx)).content)
    const filter = { context: "msg_a" }
    const first = await page(filter)
    expect(first.messages[0].end).toBe(8191)
    expect(first.followup).toBe("msg_b")
    await replace([...rows, user("msg_c")])
    const second = await page({ ...filter, cursor: first.next })
    expect(second.messages[0].start).toBe(8191)
    expect(second.messages[0].end).toBe(16383)
    const last = await page({ ...filter, cursor: second.next })
    expect(last.followup).toBe("msg_b")
    expect(last.next).toBeUndefined()
    expect([first, second, last].map(p => p.messages[0].text).join("")).toBe(long)
    for (const filters of [{ message: "msg_a", cursor: first.next }, { ...filter, cursor: "old:1" },
      { ...filter, cursor: first.next.replace("oc:1:", "oc:2:") }]) {
      await expect(page(filters)).rejects.toThrow("Transcript changed")
    }
    const users = Array.from({ length: 18 }, (_, i) => user("msg_" + i))
    await replace(users)
    const later = { after: "msg_0" }
    const { messages, next } = await page(later)
    expect(messages).toHaveLength(16)
    expect((await page({ ...later, cursor: next })).messages.map((x: any) => x.id)).toEqual(["msg_17"])
    users[4].text = "edited"
    await replace(users)
    await expect(page({ ...later, cursor: next })).rejects.toThrow("Transcript changed")
  })
})

test("oversized OpenCode batches are retried with smaller pages without skipping messages", async () => {
  const rows = Array.from({ length: 19 }, (_, i) => ({ ...user("msg_" + i), oversized: true }))
  await transcript(rows, async cli => {
    const { memory_read: read } = await manual({ socket: "/unused", currentSession: { cli, library: self.library } })
    const { messages, next } = JSON.parse((await read.execute({ ...self, after: "msg_0" }, ctx)).content)
    expect(messages).toHaveLength(16)
    const rest = JSON.parse((await read.execute({ ...self, after: "msg_0", cursor: next }, ctx)).content)
    expect(rest.messages.map((m: any) => m.id)).toEqual(["msg_17", "msg_18"])
  })
})

test("attachment-only prompts separate turns without exposing the attachment", async () => {
  const attachment = { ...user("msg_file", ""), files: [{ name: "private", data: "private" }] }
  await transcript([user("msg_first"), attachment, assistant("msg_a", "response"), user("msg_last")], async cli => {
    const { memory_read: read } = await manual({ socket: "/unused", currentSession: { cli, library: self.library } })
    const page = async (filters: object) => {
      const result = await read.execute({ ...self, ...filters }, ctx)
      expect(result.content).not.toContain("private")
      return JSON.parse(result.content)
    }
    const ids = (page: any) => page.messages.map((row: any) => row.id)
    expect(ids(await page({ turn: "msg_first" }))).toEqual(["msg_first"])
    const context = await page({ context: "msg_first" })
    expect(context.followup).toBe("msg_file")
    expect(ids(context)).toEqual(["msg_first", "msg_file", "msg_a"])
    const turn = await page({ turn: "msg_file" })
    expect(ids(turn)).toEqual(["msg_file", "msg_a"])
    expect(turn.messages[0]).toEqual({ role: "user", id: "msg_file", text: "", start: 0, end: 0, created_ms: 123 })
    expect(ids(await page({ after: "msg_first" }))).toEqual(["msg_file", "msg_last"])
  })
})

test("direct reads keep the local service paths and omit unrelated environment variables", async () => {
  const dir = await mkdtemp(join(tmpdir(), "harkback-"))
  const cli = join(dir, "opencode")
  const keys = ["XDG_STATE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "TEST_UNRELATED"]
  const saved = keys.map(key => process.env[key])
  try {
    for (const key of keys) process.env[key] = join(dir, key)
    await writeFile(cli, `#!${process.execPath}
for (const key of ${JSON.stringify(keys.slice(0, -1))}) if (process.env[key] !== import.meta.dir + "/" + key) process.exit(1)
if (process.env.TEST_UNRELATED) process.exit(2)
console.log(JSON.stringify({data: ${JSON.stringify(user("msg_test"))}}))
`, { mode: 0o700 })
    const { memory_read: read } = await manual({ socket: "/unused", currentSession: { cli, library: self.library } })
    expect(JSON.parse((await read.execute({ ...self, message: "msg_test" }, ctx)).content).messages).toHaveLength(1)
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key]
      else process.env[key] = saved[index]
    })
    await rm(dir, { recursive: true, force: true })
  }
})
