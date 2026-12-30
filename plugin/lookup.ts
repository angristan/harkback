import { Buffer } from "node:buffer"
import { execFile } from "node:child_process"
import { lstat } from "node:fs/promises"
import { createConnection } from "node:net"
import { dirname, isAbsolute, resolve } from "node:path"
import { promisify } from "node:util"
import type { Reference } from "./activity"

const exec = promisify(execFile)
const maxRequest = 32768
const maxBuffer = 1024 * 1024
const manualTimeoutMs = 30_000
export const recallBudgetMs = 200
export type ManualCommand = "find" | "explore-all" | "find-hybrid" | "explore-hybrid"
  | "find-semantic" | "explore-semantic" | "updates" | "read"
type Command = ManualCommand | "suggest" | "suggest-hybrid"

const failures = {
  stale: "Stale reference. The source or cursor changed. Search again after sync.",
  missing: "Missing reference. Check the source, message and filter or search again.",
  sync: "Index changed. Retry after sync.",
  invalid_query: "Invalid query. Use fewer keywords or check the search syntax.",
  invalid_request: "Invalid request. Check the arguments and cursor.",
  unavailable: "Unavailable. Check the local reader and index.",
  encoder: "Encoder unavailable. Retry later or request lexical search.",
  timeout: "Timed out. Try a narrower query or an exact message.",
  queue_timeout: "Queue timeout. The reader was busy. Retry later.",
  busy: "Queue full. Retry later.",
  limit: "Limit exceeded. Shorten the request or narrow the lookup.",
  disconnected: "Disconnected. The reader closed without a complete reply.",
  cancelled: "Cancelled. The lookup was interrupted.",
} as const

export function isFailureCode(value: unknown): value is keyof typeof failures {
  return typeof value === "string" && Object.hasOwn(failures, value)
}

export class LookupError extends Error {
  constructor(readonly code: keyof typeof failures, command?: Command) {
    const advice = code === "invalid_query" && isManualHybrid(command)
      ? 'Invalid query. If a plain question failed to parse, retry it unchanged with mode "semantic". Otherwise check the syntax or shorten the query.'
      : failures[code]
    super("Harkback: " + advice)
  }
}

// Only retain known categories in activity summaries, never a transport error.
export function failureLabel(message?: string) {
  for (const reason of Object.values(failures)) {
    const label = reason.split(".")[0]
    if (message?.startsWith(`Harkback: ${label}.`)) return label
  }
}

export function validID(id: string) {
  return id !== "" && id !== "." && id !== ".." && !/[/\\\0]/.test(id)
}

export function readArgs({ library, source, message, turn, context, after, cursor }: Reference & { cursor?: string }) {
  if ([message, turn, context, after].filter(value => value !== undefined).length > 1) {
    throw new Error("Use only one of message, turn, context or after.")
  }
  const id = message ?? turn ?? context ?? after
  // A note's source ID can include subdirectories, e.g. Paris/Plan.md.
  if (!validID(library) || !source.split("/").every(validID) || (id !== undefined && !validID(id))) {
    throw new Error("Invalid Harkback identifier.")
  }
  const args = [library, source]
  if (message !== undefined) args.push("--message", message)
  if (turn !== undefined) args.push("--turn", turn)
  if (context !== undefined) args.push("--context", context)
  if (after !== undefined) args.push("--after", after)
  if (cursor !== undefined) args.push("--cursor", cursor)
  return args
}

function absolute(path: unknown): path is string {
  return typeof path === "string" && isAbsolute(path) && !path.includes("\0")
}

async function exchange(path: string, args: string[], deadline: number, signal?: AbortSignal) {
  if (args.some(arg => arg.length > maxRequest)) throw new LookupError("limit")
  const request = JSON.stringify(args) + "\n"
  if (Buffer.byteLength(request) > maxRequest) throw new LookupError("limit")

  const client = createConnection({ path })
  // A socket idle timeout would let a trickle of bytes stall every prompt.
  const cancel = () => client.destroy(new Error())
  const timer = setTimeout(() => client.destroy(new LookupError("timeout")), deadline - performance.now())
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    client.write(request)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of client) {
      size += chunk.length
      if (size > maxBuffer) throw new LookupError("limit")
      chunks.push(chunk)
    }
    signal?.throwIfAborted()
    if (performance.now() >= deadline) throw new LookupError("timeout")
    const response = Buffer.concat(chunks, size)
    if (!client.readableEnded || !size || !response.includes(10)) throw new LookupError("disconnected")
    if (response.indexOf(10) !== size - 1) throw new Error()
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(response)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", cancel)
    client.destroy()
  }
}

function isManualHybrid(command?: Command) {
  return command === "find-hybrid" || command === "explore-hybrid"
}

function isSemantic(command: string) {
  return command === "find-semantic" || command === "explore-semantic"
}

function isSuggestion(command: string) {
  return command === "suggest" || command === "suggest-hybrid"
}

function remainingMs(deadline: number) {
  const ms = Math.floor(deadline - performance.now())
  if (ms < 1) throw new LookupError("timeout")
  return ms
}

// A legacy daemon rejects an unknown version before executing anything.
// Retry only that exact reply, on the same socket, within the original timeout.
async function socketExchange(path: string, args: string[], deadline: number, signal?: AbortSignal, privateSocket = false) {
  for (const versioned of [true, false]) {
    if (privateSocket) {
      const [dir, socket] = await Promise.all([lstat(dirname(path)), lstat(path)])
      const uid = process.getuid?.()
      if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) !== 0) throw new Error()
      if (!socket.isSocket() || socket.uid !== uid) throw new Error()
    }
    signal?.throwIfAborted()
    const remaining = remainingMs(deadline)
    const request = !versioned ? args
      : isSuggestion(args[0]) ? ["v3", ...args, String(remaining)] : ["v2", ...args]
    const reply = await exchange(path, request, deadline, signal)
    // Daemons older than v2 predate semantic search over sockets.
    if (!versioned || isSemantic(args[0]) || reply !== '{"error":"lookup failed"}\n') return reply
  }
  throw new Error()
}

function socketPath(path: unknown) {
  // Unix socket paths may be silently truncated by the runtime.
  const maxPath = process.platform === "linux" ? 107 : 103
  if (!absolute(path) || Buffer.byteLength(path) > maxPath || Buffer.from(path).toString() !== path) {
    throw new Error("Invalid Harkback socket path.")
  }
  return path
}

export function encoderArgument({ port, embeddingProfile }: Record<string, unknown>): string | undefined {
  if (embeddingProfile !== undefined) {
    if (port !== undefined || !absolute(embeddingProfile)) throw new Error("Use an absolute Harkback embeddingProfile path or a port.")
    return "@" + embeddingProfile
  }
  if (port === undefined) return
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Invalid Harkback embedding port.")
  }
  return String(port)
}

function configure(options: Record<string, unknown>) {
  const { socket, hybridSocket, binary, library } = options
  const encoder = encoderArgument(options)
  if (socket !== undefined || hybridSocket !== undefined) {
    if (encoder !== undefined) throw new Error("Configure the encoder on the Harkback daemon.")
    if (socket === undefined && (binary !== undefined || library !== undefined)) {
      throw new Error("Use hybridSocket without CLI paths.")
    }
    return {
      socket: socketPath(socket === undefined ? hybridSocket : socket),
      hybridSocket: hybridSocket === undefined ? undefined : socketPath(hybridSocket),
    }
  }
  if (!absolute(binary) || !absolute(library)) {
    throw new Error("Harkback requires absolute binary and library paths.")
  }
  return { binary, library, encoder }
}

export function createLookup(options: Record<string, unknown>) {
  const config = configure(options)
  const hybridRecall = options.autoRecall === "hybrid-references"
  if (hybridRecall && !config.hybridSocket) throw new Error("Harkback hybrid-references requires hybridSocket.")
  // Recheck the vector socket's ownership and directory permissions on every
  // connection, including a keyword retry after a transient encoder failure.
  const shared = config.hybridSocket !== undefined && resolve(config.socket) === resolve(config.hybridSocket)
  return async (command: Command, args: string[], signal?: AbortSignal, abortAt?: number) => {
    const suggest = isSuggestion(command)
    let rejectedRead = false
    try {
      signal?.throwIfAborted()
      const deadline = suggest ? abortAt ?? performance.now() + recallBudgetMs : performance.now() + manualTimeoutMs
      let stdout: string
      if (isManualHybrid(command) || isSemantic(command) || (hybridRecall && command === "suggest-hybrid")) {
        const path = config.hybridSocket
        if (path === undefined || args.length !== 1) throw new Error()
        stdout = await socketExchange(path, [command, ...args], deadline, signal, true)
      } else if (config.socket !== undefined) {
        if (command !== "read" && args.length !== 1) throw new Error()
        stdout = await socketExchange(config.socket, [command, ...args], deadline, signal, shared)
      } else {
        if (command === "suggest-hybrid") throw new Error()
        const { binary, library, encoder } = config
        const flags = suggest ? (encoder === undefined ? [] : ["--hybrid", encoder]) : args
        const pending = exec(binary, [command, library, ...flags], {
          cwd: "/",
          env: { LANG: "C.UTF-8" },
          encoding: "utf8",
          signal,
          timeout: suggest ? remainingMs(deadline) : manualTimeoutMs,
          killSignal: "SIGKILL",
          maxBuffer,
        })
        // A missing executable or early exit can close this pipe before write.
        if (suggest) pending.child.stdin?.on("error", () => {}).end(args[0])
        stdout = (await pending).stdout
        if (suggest && performance.now() >= deadline) throw new LookupError("timeout")
      }
      const result = JSON.parse(stdout)
      if (result?.error === "lookup failed" && isFailureCode(result.code)) {
        throw new LookupError(result.code, command)
      }
      rejectedRead = command === "read" && result.error === "lookup failed"
      if ("error" in result || !Array.isArray(command === "read" ? result.messages : result.hits)) throw new Error()
      if (command === "updates" && typeof result.truncated !== "boolean") throw new Error()
      return result
    } catch (error) {
      // Neither transport's diagnostics, arguments nor response belong in the session.
      if (signal?.aborted) throw new LookupError("cancelled")
      if (error instanceof LookupError) throw error
      const code = (error as NodeJS.ErrnoException)?.code
      if (code && ["ENOENT", "ECONNREFUSED", "EACCES", "ENOTDIR"].includes(code)) throw new LookupError("unavailable")
      if (code === "ECONNRESET" || code === "EPIPE") throw new LookupError("disconnected")
      if (rejectedRead) {
        throw new Error("Harkback could not verify this reference. The source may have changed since indexing. Skip this reference and use the current conversation or search for another source.")
      }
      throw new Error("Harkback lookup failed.")
    }
  }
}
