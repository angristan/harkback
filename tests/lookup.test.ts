import { expect, test } from "bun:test"
import { once } from "node:events"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { createServer, type Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createLookup } from "../plugin/lookup"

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
  }
  expect(() => createLookup({ socket: "/run/test.sock", port: 9932 })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "relative" })).toThrow()
  expect(() => createLookup({ binary: "/bin/test", library: "/index", port: 0 })).toThrow()
})

test("one Unix connection per query, including multiline suggestions and paged reads", async () => {
  const requests: string[] = []
  const hits = { hits: [{ title: "été" }] }
  const page = { library: "notes", source: "Paris/Plan.md", messages: [], next: "two" }
  await daemon((peer, request) => {
    requests.push(request)
    const bytes = Buffer.from(JSON.stringify(request.startsWith('["read"') ? page : hits) + "\n")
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
      '["find","été \\"bleu\\""]\n',
      '["explore-all","ski boots"]\n',
      '["suggest","ski boots\\nchaussures de ski"]\n',
      '["suggest-hybrid","Quel dentifrice ?"]\n',
      JSON.stringify(["read", ...args]) + "\n",
    ])
  })
})

test("reject dropped, malformed, extra, and error responses without diagnostics", async () => {
  const replies = [
    "", "broken\n", '{"hits":[]}', '{"hits":[]}\n{}\n', '{"hits":[]}\n ',
    '{"error":"lookup failed"}\n', '{"error":"private","hits":[]}\n', '{"messages":[]}\n',
    Buffer.from('{"hits":["\xff"]}\n', "latin1"),
  ]
  await daemon(peer => peer.end(replies.shift()!), async socket => {
    const lookup = createLookup({ socket })
    for (const _ of [...replies]) await expect(lookup("find", ["private"])).rejects.toThrow(failure)
    expect(replies).toHaveLength(0)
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
    const query = "é".repeat((32768 - '["find",""]\n'.length) / 2)
    await expect(lookup("find", [query + "a"])).rejects.toThrow(failure)
    expect(await lookup("find", [query])).toEqual({ hits: [] })
    await expect(lookup("find", ["too much output"])).rejects.toThrow(failure)
    expect(sizes).toEqual([32768, '["find","too much output"]\n'.length])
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
      await expect(lookup("read", ["notes", "X"], controller.signal)).rejects.toThrow(failure)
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
  "find /index tram --semantic 9932"|"find /index tram") ;;
  *) exit 1 ;;
esac
echo '{"hits":[]}'
`, { mode: 0o700 })
    const options = { binary, library: "/index", port: 9932 }
    const lookup = createLookup(options)
    expect(await lookup("suggest", ["ski boots"])).toEqual({ hits: [] })
    expect(await lookup("find", ["tram", "--semantic", "9932"])).toEqual({ hits: [] })
    const offline = createLookup({ binary, library: "/index", socket: join(dir, "missing") })
    await expect(offline("find", ["tram"])).rejects.toThrow(failure)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
