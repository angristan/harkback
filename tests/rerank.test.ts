import { expect, test } from "bun:test"
import { Buffer } from "node:buffer"
import { once } from "node:events"
import { createServer, type RequestListener } from "node:http"
import { createReranker } from "../plugin/rerank"

async function serve(reply: RequestListener, run: (port: number) => Promise<void>) {
  const server = createServer(reply)
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = server.address()
    if (!address || typeof address === "string") throw new Error()
    await run(address.port)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

const query = "café"
const documents = ["un", "deux"] as const
const signal = new AbortController().signal
const deadline = () => performance.now() + 1000
const result = { index: 0, relevance_score: 0 }
const valid = JSON.stringify({ results: [{ index: 1, relevance_score: 2.5 }, { index: 0, relevance_score: -3 }] })

test("reranking requires explicit local configuration", () => {
  expect(createReranker(undefined)).toBeUndefined()
  for (const ms of [0, NaN, Infinity, 15_001]) expect(() => createReranker({ port: 80 }, ms)).toThrow()
  expect(() => createReranker({ port: 80, maxWaitMs: 15_000 })).toThrow()
  for (const option of [null, true, [], {}, "http://localhost", { port: 80, host: "localhost" },
    { port: 80, headers: {} }, ...[0, 65536, 1.5, "80", NaN].map(port => ({ port })),
    ...[null, "", " ", "name\n", "a".repeat(129)].map(model => ({ port: 80, model })),
    ...["", null, "relative", "http://localhost", "//host", "/../x", "/x?token", "/x#fragment",
      "/x%2fy", "/x\\y", "/x\r\n"].map(path => ({ port: 80, path }))]) {
    expect(() => createReranker(option)).toThrow("Invalid Harkback reranker")
  }
})

test("posts only the rerank request and restores input order without rescaling", async () => {
  const requests: unknown[] = []
  await serve((req, res) => {
    let data = ""
    req.setEncoding("utf8")
    req.on("data", chunk => { data += chunk })
    req.on("end", () => {
      requests.push({
        method: req.method, path: req.url, body: JSON.parse(data), type: req.headers["content-type"],
        credentials: req.headers.authorization ?? req.headers.cookie ?? req.headers["proxy-authorization"],
      })
      res.setHeader("Content-Type", "application/json")
      res.write(valid.slice(0, 10))
      res.end(valid.slice(10))
    })
  }, async port => {
    for (const config of [{ port }, { port, path: "/reranking", model: "org/model-v1.2" }]) {
      expect(await createReranker(config)!(query, documents, signal, deadline())).toEqual([-3, 2.5])
    }
  })
  const common = { method: "POST", type: "application/json", credentials: undefined }
  const body = { query, documents, top_n: 2, return_documents: false }
  expect(requests).toEqual([
    { ...common, path: "/v1/rerank", body },
    { ...common, path: "/reranking", body: { ...body, model: "org/model-v1.2" } },
  ])
})

test("incomplete or malformed rankings fail as a whole", async () => {
  let body: string | Buffer = ""
  await serve((_, res) => res.end(body), async port => {
    const rank = createReranker({ port })!
    for (const malformed of [
      "{", "null", "[]", '{"error":"failed",' + valid.slice(1), valid.replace("2.5", "1e999"),
      Buffer.concat([Buffer.from('{"note":"'), Buffer.from([255]), Buffer.from('",' + valid.slice(1))]),
      ...[[], [result], [result, result], [result, null], [result, result, result],
        ...[-1, 2, 0.5, "1"].map(index => [result, { index, relevance_score: 1 }]),
        ...[null, undefined, "1", false].map(relevance_score => [result, { index: 1, relevance_score }]),
      ].map(results => JSON.stringify({ results })),
    ]) {
      body = malformed
      expect(await rank(query, documents, signal, deadline())).toBeUndefined()
    }
  })
})

test("does not follow redirects or accept errors or oversized streamed JSON", async () => {
  const paths: string[] = []
  await serve((req, res) => {
    paths.push(req.url!)
    if (req.url === "/redirect") res.writeHead(307, { Location: "/other" })
    if (req.url === "/error") res.writeHead(503)
    if (req.url === "/large") res.write(" ".repeat(16384))
    res.end(valid)
  }, async port => {
    for (const path of ["/redirect", "/error", "/large"]) {
      expect(await createReranker({ port, path })!(query, documents, signal, deadline())).toBeUndefined()
    }
  })
  expect(paths).toEqual(["/redirect", "/error", "/large"])
})

test("rejects oversized, aborted and out-of-budget requests before sending", async () => {
  let sent = 0
  await serve((_, res) => { sent++; res.end(valid) }, async port => {
    const rank = createReranker({ port })!
    for (const abortAt of [performance.now() + 10, Infinity, NaN]) {
      expect(await rank(query, documents, signal, abortAt)).toBeUndefined()
    }
    expect(await rank(query, documents, AbortSignal.abort(), deadline())).toBeUndefined()
    expect(await rank("q".repeat(8193), documents, signal, deadline())).toBeUndefined()
    for (const docs of [[], Array(33).fill("a"), ["é".repeat(32768)], ["x".repeat(65537)]]) {
      expect(await rank(query, docs, signal, deadline())).toBeUndefined()
    }
  })
  expect(sent).toBe(0)
})

test("the reranker caps its own wait even when the caller has time left", async () => {
  await serve((_, res) => {
    const timer = setTimeout(() => res.end(valid), 150)
    res.on("close", () => clearTimeout(timer))
  }, async port => {
    const short = createReranker({ port }, 50)!
    const long = createReranker({ port }, 15_000)!
    expect(await short(query, documents, signal, deadline())).toBeUndefined()
    expect(await long(query, documents, signal, deadline())).toEqual([-3, 2.5])
  })
})

test("abort and deadline both stop an unfinished response; an offline server is optional", async () => {
  const controller = new AbortController()
  let calls = 0
  let offline = 0
  await serve((_, res) => {
    res.write("{")
    if (++calls === 1) controller.abort()
  }, async port => {
    offline = port
    const rank = createReranker({ port })!
    const start = performance.now()
    expect(await rank(query, documents, controller.signal, deadline())).toBeUndefined()
    for (const rerank of [rank, createReranker({ port }, 15_000)!]) {
      expect(await rerank(query, documents, signal, performance.now() + 100)).toBeUndefined()
    }
    expect(performance.now() - start).toBeLessThan(500)
  })
  expect(calls).toBe(3)
  expect(await createReranker({ port: offline })!(query, documents, signal, deadline())).toBeUndefined()
})
