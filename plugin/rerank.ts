import { Buffer } from "node:buffer"
import { request } from "node:http"

export type Reranker = (
  query: string, documents: readonly string[], signal: AbortSignal, abortAt: number,
) => Promise<number[] | undefined>

const maxRequest = 64 * 1024
const maxResponse = 16 * 1024
const fallbackMs = 15

function scores(body: Buffer, count: number) {
  const reply = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body))
  if (!Array.isArray(reply?.results) || "error" in reply || reply.results.length !== count) return

  // Servers sort by relevance. Require exactly one finite score per input;
  // some local models return logits, so preserve the original scale.
  const values: number[] = []
  for (const { index, relevance_score } of reply.results) {
    if (!Number.isInteger(index) || index < 0 || index >= count ||
        values[index] !== undefined || !Number.isFinite(relevance_score)) return
    values[index] = relevance_score
  }
  return values
}

async function post(port: number, path: string, body: Buffer, signal: AbortSignal, deadline: number) {
  // A one-shot HTTP agent bypasses the global proxy and never follows redirects.
  const client = request({
    hostname: "127.0.0.1", port, path, method: "POST", agent: false, maxHeaderSize: 8192,
    headers: { "Content-Type": "application/json", "Content-Length": body.length },
  })
  const { promise, resolve } = Promise.withResolvers<Buffer | undefined>()
  const cancel = () => resolve(undefined)
  // An idle timeout alone would let a trickle of bytes consume the fallback budget.
  const timer = setTimeout(cancel, deadline - performance.now())
  signal.addEventListener("abort", cancel, { once: true })
  try {
    client.on("error", cancel)
    client.on("close", cancel)
    client.on("response", response => {
      response.on("error", cancel)
      if (response.statusCode !== 200 || Number(response.headers["content-length"]) > maxResponse) return cancel()
      const buffer = Buffer.alloc(maxResponse)
      let size = 0
      response.on("data", (chunk: Buffer) => {
        if (size + chunk.length > maxResponse) return cancel()
        size += chunk.copy(buffer, size)
      })
      response.on("end", () => resolve(response.complete ? buffer.subarray(0, size) : undefined))
    })
    client.end(body)
    return await promise
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", cancel)
    client.destroy()
  }
}

// The offline replay can allow a longer request to measure model quality.
// Live settings never supply this parameter or extend the caller's deadline.
export function createReranker(option: unknown, maxWaitMs = 1000): Reranker | undefined {
  if (option === undefined) return
  const invalid = new Error("Invalid Harkback reranker. Use a local port and optional model and path.")
  if (!Number.isSafeInteger(maxWaitMs) || maxWaitMs < 1 || maxWaitMs > 15_000 ||
      !option || typeof option !== "object" || Array.isArray(option) ||
      Object.keys(option).some(key => !["port", "model", "path"].includes(key))) throw invalid
  const { port, model, path = "/v1/rerank" } = option as Record<string, unknown>
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof path !== "string" || path.length > 256 || !/^(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)+$/.test(path) ||
      (model !== undefined && (typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/.test(model)))) {
    throw invalid
  }

  return async (query, documents, signal, abortAt) => {
    try {
      const deadline = Math.min(abortAt - fallbackMs, performance.now() + maxWaitMs)
      const count = documents.length
      if (signal.aborted || !Number.isFinite(abortAt) || deadline - performance.now() < 1) return
      if (count < 1 || count > 32 || query.length > 8192 || !query.trim()) return
      let length = query.length
      for (const text of documents) {
        length += text.length
        if (length > maxRequest || !text.trim()) return
      }
      const body = Buffer.from(JSON.stringify({ query, documents, model, top_n: count, return_documents: false }))
      if (body.length > maxRequest || deadline - performance.now() < 1) return
      const reply = await post(port, path, body, signal, deadline)
      if (!reply || signal.aborted || performance.now() >= deadline) return
      const values = scores(reply, count)
      if (performance.now() < deadline) return values
    } catch {
      // Keep transport diagnostics and untrusted response data out of the session.
      return
    }
  }
}
