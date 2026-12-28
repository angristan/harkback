import type { SessionContext, SessionPrompt } from "@opencode/plugin/promise/session"
import type { ToolHooks } from "@opencode/plugin/promise/tool"
import { failureLabel } from "./lookup"

export type Reference = { library: string; source: string; message?: string; turn?: string; context?: string; after?: string }
export type Suggestion = { ref: Reference; title: string; text: string; role: string }
type Call = {
  failure?: string; literal?: boolean
  id: string; messageID: string; tool: string; failed: boolean
  opened?: Reference; count?: number; current?: boolean; query?: string; updates?: boolean; truncated?: boolean
}
type Activity = { prompt: string; suggested: Reference[]; ms?: number; calls: Call[]; omitted: number }

// The session-wide summary only carries pointers. Keep excerpts separate
// and let them expire with their turn.
export function activity() {
  const prompts = new Map<string, string>()
  const active = new Map<string, string>()
  const turns = new Map<string, Activity>()
  const previews = new WeakMap<Activity, Suggestion[]>()
  function entry(session: string, prompt: string) {
    const key = `${session}\0${prompt}`
    const existing = turns.get(key)
    if (existing) return existing
    if (turns.size >= 128) turns.delete(turns.keys().next().value!)
    const item: Activity = { prompt, suggested: [], calls: [], omitted: 0 }
    turns.set(key, item)
    return item
  }
  // Bind to the turn when a read starts. A different prompt may be
  // active by the time the result arrives. Count each suggestion once.
  const opened = new WeakSet<Reference>()
  return {
    reading(session: string, library: string, source: string) {
      const prompt = active.get(session)
      const ref = prompt && turns.get(`${session}\0${prompt}`)?.suggested.find(
        r => r.library === library && r.source === source,
      )
      return () => {
        if (!ref || opened.has(ref)) return false
        opened.add(ref)
        return true
      }
    },
    prompt({ sessionID, messageID }: SessionPrompt) {
      if (prompts.size >= 256) prompts.delete(prompts.keys().next().value!)
      prompts.set(messageID, sessionID)
    },
    // Bind at request construction, not admission: the next prompt may
    // already be queued while tools are still running for the last one.
    context({ sessionID, messages }: SessionContext) {
      // Skill and background messages can also have the model role "user".
      const prompt = messages.findLast(m => m.role === "user" && m.id && prompts.get(m.id) === sessionID)?.id
      active.delete(sessionID)
      if (!prompt) return
      if (active.size >= 128) active.delete(active.keys().next().value!)
      active.set(sessionID, prompt)
    },
    suggested(session: string, prompt: string, suggestions: Suggestion[], ms: number) {
      const item = entry(session, prompt)
      item.suggested = suggestions.map(s => s.ref)
      previews.set(item, suggestions)
      item.ms = ms
    },
    previews(session: string, prompt: string) {
      if (session.includes("\0") || prompt.includes("\0")) return []
      const item = turns.get(`${session}\0${prompt}`)
      return item ? previews.get(item) ?? [] : []
    },
    after(event: ToolHooks["execute.after"]) {
      if (!["memory_search", "memory_explore", "memory_read"].includes(event.tool)) return
      const prompt = active.get(event.sessionID)
      if (!prompt) return
      const item = entry(event.sessionID, prompt)
      const { id, messageID, tool } = event
      if (item.calls.some(c => c.id === id && c.messageID === messageID)) return
      if (item.calls.length >= 32) {
        item.calls.shift()
        item.omitted++
      }
      const call: Call = { id, messageID, tool, failed: event.status === "error" }
      if (event.status === "error") {
        const label = failureLabel(event.error?.message)
        if (label) call.failure = label
      }
      if (tool === "memory_read" && event.input) {
        const { library, source } = event.input as Reference
        if (source === event.sessionID) call.current = true
        if (event.status === "completed" && typeof library === "string" && typeof source === "string" && library.length + source.length <= 512) {
          call.opened = { library, source }
        }
      } else if (tool !== "memory_read") {
        const { query, mode } = (event.input ?? {}) as { query?: unknown; mode?: unknown }
        if (mode === "updates") call.updates = true
        if (typeof query === "string") {
          const text = query.replace(/\s+/g, " ").trim()
          call.query = text.length <= 160 ? text : text.slice(0, 159).replace(/[\uD800-\uDBFF]$/, "") + "…"
        }
        if (event.status === "completed") {
          if (event.result?.metadata?.literal === true) call.literal = true
          const count = event.result?.metadata?.matches
          if (Number.isSafeInteger(count) && count >= 0) call.count = count
          if (call.updates && event.result?.metadata?.truncated === true) call.truncated = true
        }
      }
      item.calls.push(call)
    },
    list(session: string) {
      const items: Activity[] = []
      for (const [key, item] of turns) {
        if (key.startsWith(`${session}\0`)) items.push(item)
      }
      return items
    },
  }
}
