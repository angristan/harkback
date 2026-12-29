import { Database } from "bun:sqlite"
import { fstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { createLookup, LookupError } from "../plugin/lookup"

export function privateOutput() {
  const out = fstatSync(1)
  if (!out.isFile() || out.uid !== process.getuid?.() || (out.mode & 0o077) !== 0) {
    throw new Error("Redirect stdout to a private scratch file (umask 077)")
  }
}

type Collection = { name: string; source: string; adapter: string; count: number }
type Fixture = (Collection | { collections: Collection[] }) & { weights?: string }
export type Lookup = ReturnType<typeof createLookup>

// Selection replays score successful lookups, separately from live latency.
// Retry a timeout once on the same reader. Never score a failure as silence.
export async function candidates(lookup: Lookup, query: string, command: "suggest-hybrid" | "suggest" = "suggest-hybrid") {
  const search = () => lookup(command, [query], undefined, performance.now() + 1000)
  try {
    return await search()
  } catch (error) {
    if (!(error instanceof LookupError) || (error.code !== "timeout" && error.code !== "queue_timeout")) throw error
    console.warn(`Retrying benchmark lookup after ${error.code}`)
    return search()
  }
}

// The daemon runs in a private directory. Interpret relative profile
// paths in the caller's directory before changing the child's cwd.
export function replayEncoder(value: string) {
  if (value.startsWith("@") && value.length > 1 && !value.includes("\0")) return "@" + resolve(value.slice(1))
  if (/^[1-9]\d{0,4}$/.test(value) && Number(value) <= 65535) return value
  throw Error("Expected an encoder port or @profile.json")
}

// Keep interruption handling active while preparing a private directory,
// between checkpoints and until the last child has been reaped.
export async function withScratch<T>(name: string, run: (root: string, signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  const cancel = () => controller.abort(new Error("Replay interrupted"))
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const
  for (const signal of signals) process.on(signal, cancel)
  try {
    const root = mkdtempSync(join(tmpdir(), `harkback-${name}-`))
    try {
      const result = await run(root, controller.signal)
      controller.signal.throwIfAborted()
      return result
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  } finally {
    for (const signal of signals) process.off(signal, cancel)
  }
}

// Reopen the same cache for each growing prefix. Stop the previous reader
// before adding files so a watcher can never publish a future checkpoint.
export async function withIndex(binary: string | ((step: number) => string), encoder: string | undefined,
  prepare: (root: string, step: number) => Fixture,
  run: (lookup: Lookup, step: number, socket: string, library: string) => Promise<void>, steps = 1) {
  const flags = encoder === undefined ? [] : ["--embed", replayEncoder(encoder)]
  return withScratch("replay", async (root, signal) => {
    const library = join(root, "library.json")
    const previous = new Map<string, { count: number; generation: number }>()
    for (let i = 0; i < steps; i++) {
      signal.throwIfAborted()
      const executable = typeof binary === "string" ? binary : binary(i)
      if (!isAbsolute(executable)) throw Error("Expected an absolute CLI path")
      const fixture = prepare(root, i)
      const collections = "collections" in fixture ? fixture.collections : [fixture]
      const expected = new Map(collections.map(c => [c.name, c.count]))
      if (!expected.size || expected.size !== collections.length ||
          (i && (previous.size !== expected.size || collections.some(c => !previous.has(c.name))))) {
        throw Error("Inconsistent replay collections")
      }
      signal.throwIfAborted()
      writeFileSync(library, JSON.stringify({
        weights: fixture.weights ?? "1:8",
        sources: collections.map(({ name, source, adapter }, j) =>
          ({ name, source, adapter, cache: join(root, j ? `cache-${j}` : "cache") })),
      }))
      const socket = join(root, `${i}.sock`)
      const daemon = Bun.spawn([executable, "serve", library, socket, "21600", ...flags], {
        cwd: root, env: { LANG: "C.UTF-8" }, stdin: "ignore", stdout: "pipe", stderr: "inherit",
      })
      const stop = () => daemon.kill("SIGKILL")
      const timeout = setTimeout(stop, 180_000)
      signal.addEventListener("abort", stop, { once: true })
      try {
        // The socket can be ready before the initial sync. Wait for
        // every collection and check its generation independently.
        const reader = daemon.stdout.getReader()
        let text = ""
        while (expected.size) {
          const { done, value } = await reader.read()
          if (done) throw Error("Harkback stopped before indexing")
          text += Buffer.from(value).toString()
          const lines = text.split("\n")
          text = lines.pop()!
          for (const line of lines) {
            const { library: name, report } = JSON.parse(line)
            const count = expected.get(name)
            const prior = previous.get(name)
            if (count === undefined || report.discovered !== count ||
                report.extracted !== count - (prior?.count ?? 0) || report.removed !== 0) throw Error("Incomplete index")
            const generation = report.index?.generation
            if (!Number.isSafeInteger(generation) || generation < 0) throw Error("Invalid index generation")
            if (prior?.count === count && prior.generation !== generation) throw Error("Index changed between releases")
            expected.delete(name)
            previous.set(name, { count, generation })
          }
        }
        reader.releaseLock()
        clearTimeout(timeout)
        await run(createLookup({ socket, hybridSocket: socket }), i, socket, library)
      } finally {
        clearTimeout(timeout)
        stop()
        await daemon.exited
        signal.removeEventListener("abort", stop)
      }
    }
  })
}

export type Session = { id: string; title: string; messages: { id: string; user: boolean; text: string; created?: number }[] }

// Same inline OpenCode envelopes as replay's seed(), retaining the chat titles.
export function opencode(root: string, sessions: Session[]) {
  const source = join(root, "source.db")
  const db = new Database(source)
  try {
    db.exec(`
      CREATE TABLE session_v2(id TEXT PRIMARY KEY, parent_id TEXT, title TEXT);
      CREATE TABLE session_message(
        id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INT, time_updated INT, data TEXT, time_created INT);
      CREATE TABLE session_part(
        message_id TEXT, session_id TEXT, ordinal INT, type TEXT, time_updated INT, data TEXT);
    `)
    const chat = db.prepare("INSERT INTO session_v2 VALUES (?, NULL, ?)")
    const message = db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)")
    db.transaction(() => {
      for (const { id, title, messages } of sessions) {
        chat.run(id, title)
        for (const [i, m] of messages.entries()) {
          const data = m.user ? { text: m.text } : { content: [{ type: "text", text: m.text }] }
          message.run(m.id, id, m.user ? "user" : "assistant", i, m.created ?? 1, JSON.stringify(data), m.created ?? null)
        }
      }
    })()
  } finally {
    db.close()
  }
  return { name: "opencode", source, adapter: join(import.meta.dir, "../adapters/opencode.lua"), count: sessions.length }
}

// One addressable document per utterance. Keep IDs, dates, annotations,
// image captions and generated memories out of the retrieval text.
const adapter = `
assert(api_version == 1)
function discover(rows)
  local items = {}
  for _, row in ipairs(rows) do items[#items + 1] = {id = row.id} end
  return {complete = true, items = items}
end
function read(file)
  return {complete = true, items = {{id = "body", role = "note", text = file.text}}}
end
return {input = "files"}
`

export function notes(dir: string, messages: [string, string][], existing = 0) {
  const source = join(dir, "text")
  const script = join(dir, "turn.lua")
  if (!existing) mkdirSync(source)
  for (const [id, text] of messages) {
    if (!/^[\w:-]+$/.test(id)) throw Error("Invalid message ID")
    writeFileSync(join(source, id), text, { flag: "wx" })
  }
  if (!existing) writeFileSync(script, adapter)
  return { name: "dialog", source, adapter: script, count: existing + messages.length }
}
