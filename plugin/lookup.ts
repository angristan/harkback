import { Buffer } from "node:buffer"
import { execFile } from "node:child_process"
import { lstat } from "node:fs/promises"
import { createConnection } from "node:net"
import { dirname, isAbsolute } from "node:path"
import { promisify } from "node:util"
import type { Reference } from "./activity"
import { validID } from "./recall"

const exec = promisify(execFile)
const maxRequest = 32768
const maxBuffer = 1024 * 1024
export type ManualCommand = "find" | "explore-all" | "find-hybrid" | "explore-hybrid" | "updates" | "read"
type Command = ManualCommand | "suggest" | "suggest-hybrid"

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

async function exchange(path: string, args: string[], timeout: number, signal?: AbortSignal) {
  const deadline = performance.now() + timeout
  if (args.some(arg => arg.length > maxRequest)) throw new Error()
  const request = JSON.stringify(args) + "\n"
  if (Buffer.byteLength(request) > maxRequest) throw new Error()

  const client = createConnection({ path })
  // A socket idle timeout would let a trickle of bytes stall every prompt.
  const cancel = () => client.destroy(new Error())
  const timer = setTimeout(cancel, deadline - performance.now())
  signal?.addEventListener("abort", cancel, { once: true })
  try {
    client.write(request)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of client) {
      size += chunk.length
      if (size > maxBuffer) throw new Error()
      chunks.push(chunk)
    }
    signal?.throwIfAborted()
    if (performance.now() >= deadline) throw new Error()
    const response = Buffer.concat(chunks, size)
    if (!client.readableEnded || !size || response.indexOf(10) !== size - 1) throw new Error()
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(response)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", cancel)
    client.destroy()
  }
}

function socketPath(path: unknown) {
  // Unix socket paths may be silently truncated by the runtime.
  const maxPath = process.platform === "linux" ? 107 : 103
  if (!absolute(path) || Buffer.byteLength(path) > maxPath || Buffer.from(path).toString() !== path) {
    throw new Error("Invalid Harkback socket path.")
  }
  return path
}

function configure({ socket, hybridSocket, binary, library, port }: Record<string, unknown>) {
  if (socket !== undefined) {
    if (port !== undefined) throw new Error("Harkback socket mode does not support an embedding port.")
    return {
      socket: socketPath(socket),
      hybridSocket: hybridSocket === undefined ? undefined : socketPath(hybridSocket),
    }
  }
  if (hybridSocket !== undefined) throw new Error("Harkback hybridSocket requires socket.")
  if (!absolute(binary) || !absolute(library)) {
    throw new Error("Harkback requires absolute binary and library paths.")
  }
  if (port !== undefined && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error("Invalid Harkback embedding port.")
  }
  return { binary, library, port }
}

export function createLookup(options: Record<string, unknown>) {
  const config = configure(options)
  return async (command: Command, args: string[], signal?: AbortSignal) => {
    let rejectedRead = false
    try {
      signal?.throwIfAborted()
      const suggest = command === "suggest" || command === "suggest-hybrid"
      const manualHybrid = command === "find-hybrid" || command === "explore-hybrid"
      const timeout = suggest ? 100 : 30_000
      let stdout: string
      if (manualHybrid) {
        const path = config.hybridSocket
        if (path === undefined || args.length !== 1) throw new Error()
        // Check at use time so an offline hybrid daemon never blocks lexical lookups.
        const [dir, socket] = await Promise.all([lstat(dirname(path)), lstat(path)])
        const uid = process.getuid?.()
        if (!dir.isDirectory() || dir.uid !== uid || (dir.mode & 0o077) !== 0) throw new Error()
        if (!socket.isSocket() || socket.uid !== uid) throw new Error()
        signal?.throwIfAborted()
        stdout = await exchange(path, [command, ...args], timeout, signal)
      } else if (config.socket !== undefined) {
        if (command !== "read" && args.length !== 1) throw new Error()
        stdout = await exchange(config.socket, [command, ...args], timeout, signal)
      } else {
        if (command === "suggest-hybrid") throw new Error()
        const { binary, library, port } = config
        const flags = suggest ? (port === undefined ? [] : ["--hybrid", String(port)]) : args
        const pending = exec(binary, [command, library, ...flags], {
          cwd: "/",
          env: { LANG: "C.UTF-8" },
          encoding: "utf8",
          signal,
          timeout,
          killSignal: "SIGKILL",
          maxBuffer,
        })
        // A missing executable or early exit can close this pipe before write.
        if (suggest) pending.child.stdin?.on("error", () => {}).end(args[0])
        stdout = (await pending).stdout
      }
      const result = JSON.parse(stdout)
      rejectedRead = command === "read" && result.error === "lookup failed"
      if ("error" in result || !Array.isArray(command === "read" ? result.messages : result.hits)) throw new Error()
      if (command === "updates" && typeof result.truncated !== "boolean") throw new Error()
      return result
    } catch {
      // Neither transport's diagnostics, arguments nor response belong in the session.
      if (rejectedRead) {
        throw new Error("Harkback could not verify this reference. The source may have changed since indexing. Skip this reference and use the current conversation or search for another source.")
      }
      throw new Error("Harkback lookup failed.")
    }
  }
}
