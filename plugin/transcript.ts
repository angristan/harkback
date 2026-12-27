import { Buffer } from "node:buffer"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { isAbsolute } from "node:path"
import { promisify } from "node:util"
import type { Reference } from "./activity"
import { LookupError } from "./lookup"

const exec = promisify(execFile)
const pageBytes = 8192
const messageID = /^msg_[A-Za-z0-9_-]{1,256}$/
type Input = Reference & { cursor?: string }
type Text = { id: string; role: "user" | "assistant"; text: string; created_ms: number }
type Fragment = Text & { start: number; end: number }
type Get = (suffix: string) => Promise<any>

// OpenCode 2.6.7 exposes full history over HTTP. ctx.session.context starts
// at the last compaction. Use the local CLI's existing connection and auth.
function api(cli: string, session: string, signal: AbortSignal): Get {
  const deadline = performance.now() + 30_000
  const { HOME, PATH, XDG_STATE_HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_CACHE_HOME } = process.env
  const env = { HOME, PATH, XDG_STATE_HOME, XDG_CONFIG_HOME, XDG_DATA_HOME, XDG_CACHE_HOME, LANG: "C.UTF-8" }
  return async suffix => {
    const timeout = Math.floor(deadline - performance.now())
    if (timeout <= 0) throw new LookupError("timeout")
    const path = `/api/session/${session}/message${suffix}`
    try {
      const { stdout } = await exec(cli, ["api", "get", path, "--header", "x-opencode-capabilities:experimental-media-uri"], {
        cwd: "/", env,
        encoding: "utf8", signal, timeout, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024,
      })
      return JSON.parse(stdout)
    } catch (error: any) {
      if (signal.aborted) throw new LookupError("cancelled")
      if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw new LookupError("limit")
      if (error?.killed || performance.now() >= deadline) throw new LookupError("timeout")
      if (error?.code === 1) {
        let tag
        try { tag = JSON.parse(error.stdout)._tag } catch {}
        if (tag === "MessageNotFoundError" || tag === "SessionNotFoundError") throw new LookupError("missing")
      }
      throw new LookupError("transcript")
    }
  }
}

function readable(row: any): Text | undefined {
  if (typeof row?.type !== "string" || typeof row.id !== "string" || !messageID.test(row.id)) throw new Error()
  if (row.type !== "user" && row.type !== "assistant") return
  const created_ms = row.time?.created
  if (!Number.isSafeInteger(created_ms) || created_ms < 0) throw new Error()
  const parts = row.type === "user" ? [row.text]
    : row.content.filter((part: any) => part.type === "text").map((part: any) => part.text)
  if (parts.some((part: unknown) => typeof part !== "string")) throw new Error()
  const text = parts.filter((part: string) => /\S/.test(part)).join("\n")
  // A file-only user prompt still starts an exchange. Return the boundary
  // with no text; never project files or their metadata into the tool result.
  if (text || row.type === "user") return { id: row.id, role: row.type, text, created_ms }
}

// The API has no public "after ID" parameter. Seek directly to a verified
// message with OpenCode 2.6.7's ascending cursor, then follow server cursors.
function position(id: string) {
  return Buffer.from(JSON.stringify({ id, order: "asc", direction: "next" })).toString("base64url")
}

async function* later(get: Get, anchor?: string, users = false) {
  let previous = anchor
  let cursor = anchor && position(anchor)
  const seen = new Set<string>()
  if (anchor) seen.add(anchor)
  let limit = users ? 32 : 64
  for (;;) {
    const query = cursor ? `cursor=${encodeURIComponent(cursor)}` : "order=asc"
    let page
    try {
      page = await get(`?${query}&limit=${limit}${users ? "&type=user" : ""}`)
    } catch (error) {
      if (!(error instanceof LookupError) || error.code !== "limit" || limit === 1) throw error
      limit /= 2
      continue
    }
    const rows = page.data
    if (!Array.isArray(rows) || rows.length > limit) throw new Error()
    if (!rows.length) {
      // OpenCode also returns [] for a deleted cursor anchor.
      if (previous && (await get("/" + previous)).data?.id !== previous) throw new LookupError("changed")
      return
    }
    const last = rows.at(-1)?.id
    cursor = page.cursor?.next
    if (typeof last !== "string" || cursor !== position(last)) throw new Error()
    previous = last
    for (const row of rows) {
      if (seen.has(row.id) || (users && row.type !== "user")) throw new Error()
      seen.add(row.id)
      const message = readable(row)
      if (message) yield message
    }
    if (rows.length < limit) return
  }
}

async function* select(get: Get, input: Input, anchor?: Text) {
  if (anchor && !input.after) yield anchor
  if (input.message) return
  let followup = false
  for await (const message of later(get, anchor?.id, !!input.after)) {
    if (message.role === "user" && (input.context || input.turn)) {
      if (input.turn || followup) return
      followup = true
    }
    yield message
  }
}

async function page(input: Input, source: string, get: Get) {
  const { library, message, turn, context, after, cursor } = input
  const id = message ?? turn ?? context ?? after
  const resume = cursor?.match(/^oc:(\d{1,8}):([a-f0-9]{64})$/)
  if (cursor !== undefined && !resume) throw new LookupError("changed")
  let anchor
  if (id) {
    if (!messageID.test(id)) throw new LookupError("invalid_request")
    anchor = readable((await get("/" + id)).data)
    if (!anchor || anchor.id !== id || (turn && anchor.role !== "user")) throw new LookupError("missing")
  }

  // Recheck the selected prefix through the first unread message. Appends
  // can extend the tail without invalidating earlier pages. Keep no transcript.
  const hash = createHash("sha256").update(JSON.stringify([library, source, message, turn, context, after, anchor]))
  const revision = (index: number) => hash.copy().update(String(index)).digest("hex")
  const skip = resume ? Number(resume[1]) : 0
  const messages: Fragment[] = []
  let offset = 0, bytes = 0
  let followup: string | undefined, next: string | undefined
  outer: for await (const item of select(get, input, anchor)) {
    if (context && !followup && item.role === "user" && item.id !== id) followup = item.id
    hash.update(JSON.stringify(item))
    const data = Buffer.from(item.text)
    let start = 0
    do {
      let end = Math.min(start + pageBytes, data.length)
      while ((data[end] & 0xc0) === 0x80) end--
      if (offset >= skip) {
        if (resume && offset === skip && revision(offset) !== resume[2]) throw new LookupError("changed")
        if (messages.length === 16 || bytes + end - start > pageBytes) {
          next = `oc:${offset}:${revision(offset)}`
          break outer
        }
        messages.push({ ...item, text: data.toString("utf8", start, end), start, end })
        bytes += end - start
      }
      offset++
      start = end
    } while (start < data.length)
  }
  if (!messages.length && resume) throw new LookupError("changed")
  if (!messages.length && !after) throw new LookupError("missing")
  if (context && next && !followup) {
    for await (const user of later(get, context, true)) { followup = user.id; break }
  }
  return { library, source, current_conversation: true, messages, followup, next }
}

export function currentSession(option: unknown) {
  if (option === undefined) return
  const { library, cli } = (option ?? {}) as Record<string, unknown>
  if (typeof library !== "string" || !/^[\w-]{1,64}$/.test(library) ||
      typeof cli !== "string" || !isAbsolute(cli) || cli.includes("\0")) {
    throw new Error("Harkback currentSession requires a library name and absolute OpenCode CLI path.")
  }
  return {
    library,
    async read(input: Input, session: string, signal: AbortSignal) {
      if (library !== input.library || (input.source !== session && input.source !== "current") ||
          !/^ses_[A-Za-z0-9_-]{1,256}$/.test(session)) throw new LookupError("invalid_request")
      try {
        signal.throwIfAborted()
        const result = await page(input, session, api(cli, session, signal))
        signal.throwIfAborted()
        return result
      } catch (error) {
        if (signal.aborted) throw new LookupError("cancelled")
        if (error instanceof LookupError) throw error
        throw new LookupError("transcript")
      }
    },
  }
}
