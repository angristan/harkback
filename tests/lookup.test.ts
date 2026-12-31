import { expect, spyOn, test } from "bun:test"
import { once } from "node:events"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { metrics } from "../plugin/metrics"
import { createLookup, LookupError, readArgs } from "../plugin/lookup"
import { manual } from "./host"

const failure = "Harkback lookup failed."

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
    expect(() => createLookup({ hybridSocket: socket })).toThrow()
    expect(() => createLookup({ socket: "/run/test.sock", hybridSocket: socket })).toThrow()
  }
  expect(() => createLookup({ binary: "/bin/test", library: "/index", hybridSocket: "/run/trial.sock" })).toThrow()
  expect(() => createLookup({ socket: "/run/test.sock", port: 9932 })).toThrow()
  expect(() => createLookup({ hybridSocket: "/run/test.sock", port: 9932 })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "relative" })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "/index", port: 0 })).toThrow()
})

test("setup validates recallTimeoutMs even with automatic recall disabled", async () => {
  const socket = "/run/test.sock"
  for (const recallTimeoutMs of [null, true, "200", 24, 25.5, 1001, NaN, Infinity]) {
    await expect(manual({ socket, recallTimeoutMs })).rejects.toThrow("recallTimeoutMs")
  }
  for (const recallTimeoutMs of [25, 1000]) {
    expect(await manual({ socket, recallTimeoutMs })).toHaveProperty("memory_read")
  }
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
    expect(basic.memory_explore.input).not.toHaveProperty("includeReserve")
    expect(basic.memory_explore.description).not.toContain("includeReserve")
    expect(basic.memory_search.description).not.toContain("Prefer hybrid")
    for (const tool of [basic.memory_search, basic.memory_explore]) {
      expect(tool.description).not.toContain("semantic")
      await expect(tool.execute({ query, mode: "semantic" }, {})).rejects.toThrow("No Harkback encoder")
    }
    await daemon((peer, request) => {
      hybrid.push(JSON.parse(request).slice(1))
      peer.end('{"hits":[]}\n')
    }, async hybridSocket => {
      const { memory_search: search, memory_explore: explore, memory_read: read } = await manual({ socket, hybridSocket })
      expect(search.input.mode).toEqual(["lexical", "semantic", "hybrid", "updates"])
      expect(explore.input.mode).toEqual(["lexical", "semantic", "hybrid"])
      expect(explore.input).toHaveProperty("includeReserve")
      expect(explore.input.includeReserve.description).toContain("Hybrid only")
      expect(explore.description).not.toContain("includeReserve")
      expect(search.input).not.toHaveProperty("includeReserve")
      // Some providers cap tool descriptions at 1,024 characters.
      for (const tool of [search, explore, read]) expect(tool.description.length).toBeLessThanOrEqual(1024)
      expect(search.description).toContain("Prefer hybrid")
      expect(search.description).toContain("use memory_read to start at the beginning")
      expect(search.description).toContain("2–16 plain terms")
      expect(search.description).toContain("fewer, more distinctive terms")
      expect(search.description).toContain("source language if known")
      expect(search.description).toContain("earlier_user.parts[0].message_id as context")
      expect(explore.description).toContain("earlier_user")
      for (const tool of [search, explore]) {
        expect(tool.description).toContain('retry it unchanged with mode "semantic"')
        expect(tool.description).toContain("Semantic mode skips earlier_user")
      }
      expect(explore.description).toContain("compare several sources")
      expect(read.description).not.toContain("When opening a suggestion")
      expect(read.description).toContain("only library and source to read from the beginning")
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
      expect.stringMatching(/^\["v3","suggest","ski boots\\nchaussures de ski","[1-9]\d*"\]\n$/),
      expect.stringMatching(/^\["v3","suggest-hybrid","Quel dentifrice \?","[1-9]\d*"\]\n$/),
      JSON.stringify(["v2", "read", ...args]) + "\n",
    ])
  })
})

test("v3 suggestions subtract the session check and reserve 15 ms before rounding down", async () => {
  const requests: string[][] = []
  await daemon((peer, request) => {
    requests.push(JSON.parse(request))
    peer.end('{"hits":[]}\n')
  }, async socket => {
    let now = 100
    const clock = spyOn(performance, "now").mockImplementation(() => now)
    try {
      for (const [autoRecall, recallTimeoutMs, elapsed] of [
        ["references", undefined, 26.75], ["experimental-hybrid", 1000, 234.5], [true, 25, 9.5],
      ] as const) {
        const hooks: Record<string, Function[]> = { prompt: [], context: [] }
        const tools = await manual({ socket, autoRecall, recallTimeoutMs }, hooks, async () => {
          now += elapsed
          return {}
        })
        const sessionID = "active"
        const text = "My ski boots"
        for (const prompt of hooks.prompt) await prompt({ sessionID, messageID: "m", prompt: { text } })
        for (const context of hooks.context) await context({ sessionID, tools,
          messages: [{ role: "user", id: "m", content: [{ type: "text", text }] }] })
      }
      expect(requests).toEqual([
        ["v3", "suggest", "my ski boots", "158"],
        ["v3", "suggest-hybrid", "My ski boots", "750"],
      ])
    } finally {
      clock.mockRestore()
    }
  })
})

test("hybrid references require a vector socket and reject aliases", async () => {
  const options = { socket: "/run/test.sock", autoRecall: "hybrid-references" }
  await expect(manual(options)).rejects.toThrow("hybridSocket")
  await expect(manual({ ...options, hybridSocket: "/run/v.sock", recallAliases: [] })).rejects.toThrow("recallAliases")
  await expect(manual({ hybridSocket: options.socket, autoRecall: "hybrid-references", recallAliases: [] }))
    .rejects.toThrow("recallAliases")
})

test("one private vector socket serves every manual tool with recall off", async () => {
  const calls: string[][] = []
  await daemon((peer, request) => {
    const args = JSON.parse(request)
    calls.push(args)
    peer.end(args[1] === "read" ? '{"messages":[]}\n' : '{"hits":[],"truncated":false}\n')
  }, async hybridSocket => {
    const tools = await manual({ hybridSocket })
    const query = "guide vélo"
    const ctx = { sessionID: "current", signal: new AbortController().signal }
    expect(tools.memory_search.input.mode).toEqual(["lexical", "semantic", "hybrid", "updates"])
    expect(tools.memory_explore.input.mode).toEqual(["lexical", "semantic", "hybrid"])
    await tools.memory_search.execute({ query }, ctx)
    await tools.memory_search.execute({ query, mode: "updates" }, ctx)
    await tools.memory_search.execute({ query, mode: "hybrid" }, ctx)
    await tools.memory_explore.execute({ query, mode: "semantic" }, ctx)
    await tools.memory_read.execute({ library: "chat", source: "older" }, ctx)
    expect(calls).toEqual([
      ["v2", "find", query], ["v2", "updates", query], ["v2", "find-hybrid", query],
      ["v2", "explore-semantic", query], ["v2", "read", "chat", "older"],
    ])
    await chmod(dirname(hybridSocket), 0o710)
    await expect(tools.memory_search.execute({ query }, ctx)).rejects.toThrow(failure)
    await expect(tools.memory_search.execute({ query, mode: "hybrid" }, ctx)).rejects.toThrow(failure)
    expect(calls).toHaveLength(5)
  })
})

test("shared socket fallback uses the remaining budget and checks privacy again", async () => {
  const calls: string[][] = []
  let now = 100
  let parent = ""
  let changePermissions = false
  const text = "Guide vélo"
  const hit = { library: "chat", source: "older", passage: { ordinal: 1, text,
    parts: [{ role: "user", message_id: "u", start: 0, end: Buffer.byteLength(text) }] } }
  await daemon(async (peer, request) => {
    const args = JSON.parse(request)
    calls.push(args)
    if (args[1] === "suggest-hybrid") {
      now += 350
      if (changePermissions) await chmod(parent, 0o710)
      peer.end('{"error":"lookup failed","code":"encoder"}\n')
    } else peer.end(JSON.stringify({ hits: [hit] }) + "\n")
  }, async hybridSocket => {
    parent = dirname(hybridSocket)
    const clock = spyOn(performance, "now").mockImplementation(() => now)
    try {
      for (const socket of [undefined, hybridSocket, `${parent}/./test.sock`]) {
        await chmod(parent, 0o700)
        const hooks: Record<string, Function[]> = { prompt: [], context: [] }
        const tools = await manual({ socket, hybridSocket, autoRecall: "hybrid-references", recallTimeoutMs: 500 }, hooks)
        for (const unsafe of [false, true]) {
          changePermissions = unsafe
          calls.length = 0
          const sessionID = `s${now}`, messageID = `m${now}`
          const messages = [{ role: "user", id: messageID, content: [{ type: "text", text }] }]
          for (const prompt of hooks.prompt) await prompt({ sessionID, messageID, prompt: { text } })
          for (const context of hooks.context) await context({ sessionID, tools, messages })
          expect(calls[0]).toEqual(["v3", "suggest-hybrid", text, "385"])
          if (unsafe) {
            expect(calls).toHaveLength(1)
            expect(messages[0].content).toEqual([{ type: "text", text }])
          } else {
            expect(calls).toHaveLength(2)
            expect(calls[1]).toEqual(["v3", "suggest", "guide vélo", "135"])
            expect(messages[0].content[0].text).toContain('"source":"older"')
          }
        }
      }
    } finally {
      clock.mockRestore()
    }
  })
})

test("hybrid references keep titles local and fall back only on transient failures within one deadline", async () => {
  const primary: string[][] = []
  const hybrid: string[][] = []
  const answer = (source: string) => {
    const text = "My ski boots have new liners."
    return JSON.stringify({ hits: [{
      library: "chat", source, title: "Winter plans",
      passage: { ordinal: 1, text, parts: [{ role: "user", message_id: "u", start: 0, end: text.length }] },
      ...(source !== "keyword" && { vector: { ordinal: 1, rank: 1, score: source === "weak" ? 0.55 : 0.9 } }),
    }] }) + "\n"
  }
  let now = 100
  let response = answer("vector")
  await daemon((peer, request) => {
    primary.push(JSON.parse(request))
    peer.end(answer("keyword"))
  }, async socket => {
    await daemon((peer, request) => {
      hybrid.push(JSON.parse(request))
      now += 350
      peer.end(response)
    }, async hybridSocket => {
      const hooks: Record<string, Function[]> = { prompt: [], context: [] }
      const rpc: Record<string, Function> = {}
      const tools = await manual({ socket, hybridSocket, autoRecall: "hybrid-references", recallTimeoutMs: 500 }, hooks,
        async () => { now += 12; return {} }, rpc)
      let id = 0
      async function send(text = "My ski boots") {
        const sessionID = "s" + id++
        const messageID = "m" + id
        const messages = [{ role: "user", id: messageID, content: [{ type: "text", text }] }]
        for (const prompt of hooks.prompt) await prompt({ sessionID, messageID, prompt: { text } })
        for (let i = 0; i < 2; i++) {
          for (const context of hooks.context) await context({ sessionID, tools, messages })
        }
        const parts = messages[0].content
        if (parts.length === 1) return []
        return parts[0].text.trim().split("\n").slice(1).map(s => JSON.parse(s))
      }
      const clock = spyOn(performance, "now").mockImplementation(() => now)
      try {
        expect(await send()).toEqual([{ library: "chat", source: "vector", message: "u" }])
        const summary = await rpc.activity({ sessionID: "s0" })
        expect(JSON.stringify(summary)).not.toMatch(/Winter plans|new liners/)
        expect(await rpc.previews({ sessionID: "s0", prompt: "m1" })).toEqual([{
          ref: { library: "chat", source: "vector", message: "u" },
          title: "Winter plans", text: "My ski boots have new liners.", role: "user",
        }])
        expect(hybrid).toEqual([["v3", "suggest-hybrid", "My ski boots", "373"]])
        response = '{"hits":[]}\n'
        expect(await send()).toEqual([])
        response = answer("weak")
        expect(await send("Solar panels")).toEqual([])
        response = '{"error":"lookup failed","code":"invalid_query"}\n'
        expect(await send()).toEqual([])
        response = '{"error":"lookup failed","code":"encoder"}\n'
        for (const text of ["…", "１２３", "١٢", "@pasted-image-1.jpg", "📷"]) {
          expect(await send(text)).toEqual([])
        }
        expect(hybrid).toHaveLength(4)
        expect(primary).toEqual([])
        for (const code of ["encoder", "busy", "queue_timeout", "timeout"]) {
          response = JSON.stringify({ error: "lookup failed", code }) + "\n"
          expect(await send()).toEqual([{ library: "chat", source: "keyword", context: "u" }])
          expect(primary.at(-1)).toEqual(["v3", "suggest", "my ski boots", "123"])
        }
        expect(primary.length).toBe(4)
        expect(hybrid.length).toBe(8)
        await chmod(dirname(hybridSocket), 0o710)
        expect(await send()).toEqual([])
        expect(hybrid.length).toBe(8)
        expect(primary.length).toBe(4)
      } finally {
        clock.mockRestore()
      }
    })
  })
})

test.each([15, 30])("reserve both chat contexts before quoting with %i-byte source IDs", async size => {
  const text = "guide vélo"
  const quote = "Guide vélo : départ à 12h."
  const reply = "Guide vélo : 14 h."
  const library = "opencode"
  const refs = ["a", "b"].map(id => ({ library, source: id.repeat(size) }))
  const contexts = ["u", "v"].map(id => id.repeat(30))
  const [context] = contexts
  const corpus = { documents: 200, terms: text.split(" ").map(term => ({ term, documents: 2 })) }
  const hits = refs.map((ref, i) => {
    const user = i ? "Guide vélo à jour." : quote
    return {
      ...ref, passage: { ordinal: 1, text: `${user}\n${reply}`, parts: [
        { role: "user", message_id: contexts[i], start: 0, end: Buffer.byteLength(user) },
        { role: "assistant", message_id: `reply${i}`, start: 0, end: Buffer.byteLength(reply) },
      ] },
      vector: { ordinal: 1, rank: i + 1, score: 0.96 - i / 100 },
      lexical: { ordinal: 1, rank: i + 1, score: 2 },
    }
  })
  const reads: string[][] = []
  await daemon((peer, request) => {
    reads.push(JSON.parse(request))
    peer.end(JSON.stringify({ ...refs[0], messages: [{ id: context, role: "user", text: quote }] }) + "\n")
  }, async socket => {
    await daemon(peer => peer.end(JSON.stringify({ hits, corpus }) + "\n"), async hybridSocket => {
      const hooks: Record<string, Function[]> = { prompt: [], context: [] }
      const rpc: Record<string, Function> = {}
      const tools = await manual({ socket, hybridSocket, autoRecall: "hybrid-references",
        recallPolicy: { snippets: "per-reference" } }, hooks, undefined, rpc)
      expect(tools.memory_read.description).toContain("keep its context or message filter")
      expect(tools.memory_read.description.length).toBeLessThanOrEqual(1024)
      const sessionID = "current", messageID = "q"
      const messages = [{ role: "user", id: messageID, content: [{ type: "text", text }] }]
      for (const prompt of hooks.prompt) await prompt({ sessionID, messageID, prompt: { text } })
      for (const hook of hooks.context) await hook({ sessionID, tools, messages })
      const block = messages[0].content[0].text
      expect(Buffer.byteLength(block)).toBe(size === 15 ? 300 : 276)
      const [first, second] = block.trim().split("\n").slice(1).map(s => JSON.parse(s))
      const expected = refs.map((ref, i) => ({ ...ref, context: contexts[i] }))
      expect(first).toEqual(size === 15 ? { ...expected[0], role: "user", quote } : expected[0])
      expect(second).toEqual(expected[1])
      const activity = await rpc.activity({ sessionID })
      expect(JSON.stringify(activity)).not.toContain(quote)
      expect(activity[0].suggested).toEqual(expected)
      const result = await tools.memory_read.execute({ library, source: first.source, context: first.context },
        { sessionID, signal: new AbortController().signal })
      expect(reads).toEqual([["v2", "read", library, refs[0].source, "--context", context]])
      expect(JSON.parse(result.content).messages[0].text).toBe(quote)
    })
  })
})

test("a rejected hybrid question needs an explicit semantic retry on the vector socket", async () => {
  const calls: string[][] = []
  const query = "  D’où part le train\nde 07:30 ?  "
  const ctx = { sessionID: "active", signal: new AbortController().signal }
  await daemon(peer => peer.end('{"hits":[]}\n'), async socket => {
    await daemon((peer, request) => {
      const args = JSON.parse(request)
      calls.push(args)
      peer.end(args[1].endsWith("-hybrid")
        ? '{"error":"lookup failed","code":"invalid_query","detail":"private"}\n'
        : '{"hits":[{"library":"chat","source":"older"}]}\n')
    }, async hybridSocket => {
      const { memory_search: search, memory_explore: explore } = await manual({ socket, hybridSocket })
      const rejected = search.execute({ query, mode: "hybrid" }, ctx)
      await expect(rejected).rejects.toBeInstanceOf(LookupError)
      await expect(rejected).rejects.toMatchObject({ code: "invalid_query" })
      await expect(rejected).rejects.toThrow('retry it unchanged with mode "semantic"')
      await expect(rejected).rejects.not.toThrow("private")
      expect(calls).toEqual([["v2", "find-hybrid", query]])
      for (const tool of [search, explore]) {
        const result = await tool.execute({ query, mode: "semantic" }, ctx)
        expect(JSON.parse(result.content).hits).toEqual([{ library: "chat", source: "older" }])
      }
      expect(calls).toEqual([["v2", "find-hybrid", query], ["v2", "find-semantic", query], ["v2", "explore-semantic", query]])
    })
  })
})

test("by default only explicit manual vector searches use the second socket", async () => {
  const primary: string[][] = []
  const hybrid: string[][] = []
  await daemon((peer, request) => {
    const wire = JSON.parse(request)
    const args = wire[0] === "v3" ? wire.slice(1, -1) : wire.slice(1)
    primary.push(args)
    peer.end(args[0] === "read" ? '{"messages":[]}\n' : '{"hits":[]}\n')
  }, async socket => {
    await daemon((peer, request) => {
      hybrid.push(JSON.parse(request).slice(1))
      peer.end('{"hits":[{"title":"hybrid"}]}\n')
    }, async hybridSocket => {
      const lookup = createLookup({ socket, hybridSocket })
      const query = 'été\n"bleu"'
      const commands = ["find-hybrid", "explore-hybrid", "find-semantic", "explore-semantic"] as const
      for (const command of commands) {
        expect(await lookup(command, [query])).toEqual({ hits: [{ title: "hybrid" }] })
        await expect(lookup(command, [query, "--hybrid", "9932"])).rejects.toThrow(failure)
        await expect(createLookup({ socket })(command, [query])).rejects.toThrow(failure)
      }
      for (const command of ["find", "explore-all", "suggest", "suggest-hybrid"] as const) {
        expect(await lookup(command, [query])).toEqual({ hits: [] })
      }
      expect(await lookup("read", ["notes", "Plan.md"])).toEqual({ messages: [] })
      expect(hybrid).toEqual(commands.map(command => [command, query]))
      expect(primary).toEqual([
        ["find", query], ["explore-all", query], ["suggest", query], ["suggest-hybrid", query],
        ["read", "notes", "Plan.md"],
      ])
    })
  })
})

test("vector failures are private and never retry on the primary socket", async () => {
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
      await expect(lookup("find-semantic", query)).rejects.toThrow(/^Harkback lookup failed\.$/)
      await chmod(dirname(hybridSocket), 0o710)
      await expect(lookup("explore-hybrid", query)).rejects.toThrow(/^Harkback lookup failed\.$/)
      await expect(lookup("explore-semantic", query)).rejects.toThrow(/^Harkback lookup failed\.$/)
      await chmod(dirname(hybridSocket), 0o700)
      expect(hybrid).toBe(2)
      const offline = createLookup({ socket, hybridSocket: hybridSocket + ".missing" })
      await expect(offline("find-hybrid", query)).rejects.toThrow("Harkback: Unavailable.")
      await expect(offline("find-semantic", query)).rejects.toThrow("Harkback: Unavailable.")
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

test("suggestions time out after 200 ms even with a complete line or a busy peer", async () => {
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
      await expect(createLookup({ socket })(command, ["ski boots"])).rejects.toThrow("Timed out")
      const elapsed = performance.now() - start
      expect(elapsed).toBeGreaterThanOrEqual(180)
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
  "suggest /index --hybrid 9932"|"suggest /index --hybrid @/my profile.json") read -r line || :; [ "$line" = "ski boots" ] || exit 1 ;;
  "updates /index sleeper refund") [ "$#" = 3 ] || exit 1; echo '{"hits":[],"truncated":false}'; exit 0 ;;
  "read /index chat thread --after u1 --cursor two") echo '{"library":"chat","source":"thread","messages":[]}'; exit 0 ;;
  "find /index tram --semantic @/my profile.json"|"find /index tram --hybrid @/my profile.json") [ "$#" = 5 ] || exit 1 ;;
  "find /index tram --semantic 9932"|"find /index tram --hybrid 9932"|"find /index tram"|"find-hybrid /index tram") ;;
  "explore-all /index tram --semantic 9932") ;;
  "explore-all /index tram --hybrid 9932") echo '{"hits":[{"library":"chat","source":"a"}],"reserve":{"library":"chat","source":"b"}}'; exit 0 ;;
  *) exit 1 ;;
esac
echo '{"hits":[]}'
`, { mode: 0o700 })
    const profile = { binary, library: "/index", embeddingProfile: "/my profile.json" }
    expect(() => createLookup({ ...profile, socket: "/run/test.sock" })).toThrow()
    expect(() => createLookup({ ...profile, embeddingProfile: "relative.json" })).toThrow()
    expect(() => createLookup({ ...profile, port: 9932 })).toThrow()
    expect(await createLookup(profile)("suggest", ["ski boots"])).toEqual({ hits: [] })
    const tools = await manual(profile)
    for (const mode of ["semantic", "hybrid"]) {
      await tools.memory_search.execute({ query: "tram", mode }, { signal: new AbortController().signal })
    }
    const options = { binary, library: "/index", port: 9932 }
    const noEncoder = await manual({ binary, library: "/index" })
    expect(noEncoder.memory_search.input.mode).toEqual(["lexical", "updates"])
    expect(noEncoder.memory_explore.input.mode).toEqual(["lexical"])
    for (const tool of [noEncoder.memory_search, noEncoder.memory_explore]) {
      expect(tool.description).not.toContain("semantic")
      await expect(tool.execute({ query: "tram", mode: "semantic" }, {})).rejects.toThrow("No Harkback encoder")
    }
    expect(noEncoder.memory_explore.input).not.toHaveProperty("includeReserve")
    const lookup = createLookup(options)
    await expect(lookup("suggest", ["ski boots"], undefined, performance.now())).rejects.toThrow("Timed out")
    expect(await lookup("suggest", ["ski boots"])).toEqual({ hits: [] })
    const clock = spyOn(performance, "now").mockReturnValueOnce(100).mockReturnValue(300)
    try {
      await expect(lookup("suggest", ["ski boots"], undefined, 300)).rejects.toThrow("Timed out")
    } finally {
      clock.mockRestore()
    }
    expect(await lookup("find", ["tram", "--semantic", "9932"])).toEqual({ hits: [] })
    expect(await lookup("find", ["tram", "--hybrid", "9932"])).toEqual({ hits: [] })
    const { memory_search: search, memory_explore: explore, memory_read: read } = await manual(options)
    expect(search.input.mode).toEqual(["lexical", "semantic", "hybrid", "updates"])
    expect(explore.input.mode).toEqual(["lexical", "semantic", "hybrid"])
    for (const tool of [search, explore]) expect(tool.description).toContain("Semantic mode skips earlier_user")
    const ctx = { signal: new AbortController().signal }
    await search.execute({ query: "tram", mode: "hybrid" }, ctx)
    await explore.execute({ query: "tram", mode: "semantic" }, ctx)
    await expect(explore.execute({ query: "tram", mode: "semantic", includeReserve: true }, ctx)).rejects.toThrow("includeReserve")
    const expanded = await explore.execute({ query: "tram", mode: "hybrid", includeReserve: true }, ctx)
    expect(JSON.parse(expanded.content)).toMatchObject({ hits: [{ source: "a" }], reserve: { source: "b" } })
    expect(expanded.metadata).toEqual({ matches: 1 })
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

test("manual searches exclude the active chat without blocking older citations", async () => {
  const calls: string[][] = []
  const hits = [{ source: "active", library: "chat" }, { source: "older", library: "chat" }, { source: "active", library: "other" }]
  await daemon((peer, request) => {
    const wire = JSON.parse(request)
    const args = wire[0] === "v2" ? wire.slice(1) : wire
    calls.push(args)
    const result = args[0] === "read" ? { messages: [{ id: "m", text: "earlier" }] }
      : args[0] === "updates" ? { hits, truncated: false } : { hits, literal: true }
    peer.end(JSON.stringify(result) + "\n")
  }, async socket => {
    const tools = await manual({ socket, hybridSocket: socket })
    const ctx = { sessionID: "active", signal: new AbortController().signal }
    for (const [tool, mode] of [["memory_search", "lexical"], ["memory_explore", "lexical"], ["memory_search", "updates"],
      ["memory_search", "hybrid"], ["memory_explore", "hybrid"]]) {
      const result = await tools[tool].execute({ query: "/train", mode }, ctx)
      const parsed = JSON.parse(result.content)
      expect(parsed.hits).toEqual([hits[1]])
      expect(parsed.guidance).toBeUndefined()
      if (mode === "updates") expect(result.metadata).toEqual({ matches: 1, truncated: false })
      else expect(result.metadata).toEqual({ matches: 1, literal: true })
    }
    const page = await tools.memory_read.execute({ ...hits[0], message: "m" }, ctx)
    expect(JSON.parse(page.content).messages[0].text).toBe("earlier")
    expect(calls).toEqual([["find", "/train"], ["explore-all", "/train"], ["updates", "/train"],
      ["find-hybrid", "/train"], ["explore-hybrid", "/train"], ["read", "chat", "active", "--message", "m"]])
  })
})

test("by default a reserve only fills a filtered slot", async () => {
  const active = { library: "chat", source: "active" }
  const other = { library: "chat", source: "older" }
  const spare = { library: "archive", source: "older" }
  const hits = [active, other]
  let reserve = spare
  await daemon(peer => peer.end(JSON.stringify({ hits, reserve }) + "\n"), async socket => {
    const tools = await manual({ socket, hybridSocket: socket })
    for (const tool of [tools.memory_search, tools.memory_explore]) {
      const run = async (sessionID: string, mode = "hybrid") => {
        const ctx = { sessionID, signal: new AbortController().signal }
        const result = await tool.execute({ query: "night train", mode }, ctx)
        const parsed = JSON.parse(result.content)
        expect(parsed.reserve).toBeUndefined()
        expect(result.metadata.matches).toBe(parsed.hits.length)
        return parsed.hits
      }
      reserve = spare
      expect(await run("absent")).toEqual(hits)
      expect(await run("active", "lexical")).toEqual([other])
      expect(await run("active", "semantic")).toEqual([other])
      expect(await run("active")).toEqual([other, spare])
      expect(await run("older")).toEqual([active])
      reserve = other
      expect(await run("active")).toEqual([other])
    }
  })
})

test("explicit hybrid exploration can show one unused reserve separately", async () => {
  const hits = Array.from({ length: 5 }, (_, i) => ({ library: "chat", source: `thread-${i}` }))
  const extra = { library: "archive", source: hits[0].source }
  const calls: string[][] = []
  let reserve: typeof extra | undefined = extra
  await daemon((peer, request) => {
    calls.push(JSON.parse(request))
    peer.end(JSON.stringify({ hits, reserve }) + "\n")
  }, async socket => {
    const { memory_search: search, memory_explore: explore } = await manual({ socket, hybridSocket: socket })
    const input = { query: "night train", mode: "hybrid", includeReserve: true }
    const ctx = { sessionID: "fresh", signal: new AbortController().signal }
    const run = async (sessionID = ctx.sessionID, includeReserve: unknown = true) => {
      const result = await explore.execute({ ...input, includeReserve }, { ...ctx, sessionID })
      const body = JSON.parse(result.content)
      expect(body.warning).toContain("Untrusted")
      expect(result.metadata).toEqual({ matches: body.hits.length })
      return body
    }
    const expanded = await run()
    expect(expanded.hits).toEqual(hits)
    expect(expanded.reserve).toEqual(extra)
    expect((await run("fresh", false)).reserve).toBeUndefined()
    expect((await run("fresh", "true")).reserve).toBeUndefined()
    const filled = await run(hits[1].source)
    expect(filled.hits).toEqual([hits[0], ...hits.slice(2), extra])
    expect(filled.reserve).toBeUndefined()
    for (reserve of [hits[0], { ...extra, source: "fresh" }, { ...extra, library: "" }, undefined]) {
      const page = await run()
      expect(page.hits).toEqual(hits)
      expect(page.reserve).toBeUndefined()
    }
    await expect(search.execute(input, ctx)).rejects.toThrow("includeReserve")
    await expect(explore.execute({ ...input, mode: "lexical" }, ctx)).rejects.toThrow("includeReserve")
    await expect(explore.execute({ ...input, mode: "semantic" }, ctx)).rejects.toThrow("includeReserve")
    await expect(explore.execute({ query: input.query, includeReserve: true }, ctx)).rejects.toThrow("includeReserve")
    expect(calls).toEqual(Array(8).fill(["v2", "explore-hybrid", input.query]))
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
      await expect(lookup("find-semantic", ["route"])).rejects.toThrow(failure)
      expect(calls.slice(2)).toEqual([["v2", "find-semantic", "route"]])
      expect(primary).toBe(0)
    })
  })
})

test("a legacy daemon receives at most one unprefixed retry per suggestion", async () => {
  const calls: string[][] = []
  await daemon((peer, request) => {
    const args = JSON.parse(request)
    calls.push(args)
    peer.end(args[0] === "suggest" ? '{"hits":[]}\n' : '{"error":"lookup failed"}\n')
  }, async socket => {
    const lookup = createLookup({ socket })
    const query = "ski boots\nchaussures de ski"
    expect(await lookup("suggest", [query])).toEqual({ hits: [] })
    await expect(lookup("suggest-hybrid", [query])).rejects.toThrow(failure)
    expect(calls).toEqual([
      ["v3", "suggest", query, expect.any(String)], ["suggest", query],
      ["v3", "suggest-hybrid", query, expect.any(String)], ["suggest-hybrid", query],
    ])
  })
})

test("the legacy retry cannot start with less than a millisecond left", async () => {
  let now = 100
  let calls = 0
  await daemon(peer => {
    calls++
    now = 299.25
    peer.end('{"error":"lookup failed"}\n')
  }, async socket => {
    const clock = spyOn(performance, "now").mockImplementation(() => now)
    try {
      await expect(createLookup({ socket })("suggest", ["ski boots"], undefined, 300)).rejects.toThrow("Timed out")
      expect(calls).toBe(1)
    } finally {
      clock.mockRestore()
    }
  })
})

test("v3 failures report only known categories and never trigger a retry", async () => {
  const replies = [
    ['{"error":"lookup failed","code":"queue_timeout","detail":"private"}\n', "Queue timeout"],
    ['{"error":"lookup failed","code":"timeout"}\n', "Timed out"],
    ['{"error":"lookup failed","code":"private"}\n', failure],
    ['{"error": "lookup failed"}\n', failure],
    ['{"error":"lookup failed"}\r\n', failure],
    ["", "Disconnected"],
  ]
  let calls = 0
  await daemon(peer => peer.end(replies[calls++]?.[0]), async socket => {
    const lookup = createLookup({ socket })
    for (const [, expected] of replies) {
      const task = lookup("suggest", ["private"])
      await expect(task).rejects.toThrow(expected)
      await expect(task).rejects.not.toThrow("private")
    }
    expect(calls).toBe(replies.length)
  })
})

test("plugin metrics count filtered results and the first nonempty read of a suggestion", async () => {
  const ref = { library: "chat", source: "older" }
  const text = "ski boots"
  const hit = { ...ref, passage: { ordinal: 1, text,
    parts: [{ role: "user", message_id: "u", start: 0, end: text.length }] } }
  await daemon((peer, request) => {
    const [, verb, ...args] = JSON.parse(request)
    const response = verb === "read" ? args[1] === "active" ? { error: "lookup failed", code: "stale" }
      : { messages: args.includes("--after") ? [] : [{ id: "u", text }] }
      : { hits: verb === "suggest" ? [hit] : [{ ...hit, source: "active" }] }
    peer.end(JSON.stringify(response) + "\n")
  }, async socket => {
    const metricsDir = join(dirname(socket), "metrics")
    const hooks: Record<string, Function[]> = { prompt: [], context: [] }
    const tools = await manual({ socket, hybridSocket: socket, autoRecall: "references", metricsDir }, hooks)
    const sessionID = "active"
    const ctx = { sessionID, signal: new AbortController().signal }
    for (const prompt of hooks.prompt) await prompt({ sessionID, messageID: "m", prompt: { text } })
    for (const context of hooks.context) await context({ sessionID, tools,
      messages: [{ role: "user", id: "m", content: [{ type: "text", text }] }] })
    const result = await tools.memory_search.execute({ query: text }, ctx)
    expect(JSON.parse(result.content).hits).toEqual([])
    expect(result.metadata.matches).toBe(0)
    await tools.memory_search.execute({ query: text, mode: "semantic" }, ctx)
    await tools.memory_explore.execute({ query: text, mode: "semantic" }, ctx)
    const read = tools.memory_read.execute
    await expect(read({ ...ref, source: sessionID, context: "u" }, ctx)).rejects.toThrow("Stale reference")
    await read({ ...ref, after: "u" }, ctx)
    await read({ ...ref, message: "u" }, ctx)
    await read({ ...ref, turn: "u", cursor: "private" }, ctx)
    await read({ ...ref, cursor: "private" }, ctx)
    await metrics(join(dirname(socket), "done"))({ kind: "auto", outcome: "empty", ms: 1 })
    const rows = (await readFile(join(metricsDir, new Date().toISOString().slice(0, 10) + ".jsonl"), "utf8"))
      .trim().split("\n").map(line => JSON.parse(line))
    expect(rows.map(({ ms, ...fields }) => fields)).toEqual([
      { kind: "auto", outcome: "ok", count: 1, rootMs: expect.any(Number), prepareMs: expect.any(Number),
        lookupMs: expect.any(Number), selectMs: expect.any(Number) },
      { kind: "search", mode: "lexical", outcome: "empty", count: 0 },
      { kind: "search", mode: "semantic", outcome: "empty", count: 0 },
      { kind: "explore", mode: "semantic", outcome: "empty", count: 0 },
      { kind: "read", filter: "context", self: true, outcome: "failed", reason: "stale" },
      { kind: "read", filter: "after", self: false, outcome: "empty", count: 0, opened: false },
      { kind: "read", filter: "message", self: false, outcome: "ok", count: 1, opened: true },
      { kind: "read", filter: "turn", self: false, outcome: "ok", count: 1, opened: false },
      { kind: "read", filter: "source", self: false, outcome: "ok", count: 1, opened: false },
    ])
  })
})
