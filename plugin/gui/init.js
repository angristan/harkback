// OpenCode Desktop's Psychoscript entry point. The host supplies both modules.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const names = ["memory_search", "memory_explore", "memory_read"]
// Saved calls can predate the server plugin. Keep the same label list as lookup.ts.
const failures = ["Transcript unavailable", "Transcript changed", "Stale reference", "Missing reference", "Index changed", "Invalid query",
  "Invalid request", "Unavailable", "Encoder unavailable", "Timed out", "Queue timeout",
  "Queue full", "Limit exceeded", "Disconnected", "Cancelled"]
const muted = Object.freeze({ size: 12, color: "text-muted" })
const line = Object.freeze({ size: 12, truncate: true, minW: 0, shrink: true })
const action = Object.freeze({
  role: "button", cursor: "pointer", focusable: true, align: "center",
  hover: "surface-hover", press: "surface-press", radius: 5, gap: 8, px: 8,
  minW: 0, w: "full", h: 30,
})

function header(item, open, onPress) {
  const stats = []
  if (item.suggested.length) stats.push(`${item.suggested.length} suggested`)
  const searches = item.calls.filter(c => !c.failed && c.tool !== "memory_read").length
  const reads = item.calls.filter(c => !c.failed && c.tool === "memory_read").length
  const failed = item.calls.length - searches - reads
  if (searches) stats.push(searches === 1 ? "1 search" : `${searches} searches`)
  if (reads) stats.push(reads === 1 ? "1 read" : `${reads} reads`)
  if (item.omitted) stats.push(`${item.omitted} earlier calls`)
  if (item.ms != null) stats.push(`${item.ms} ms recall`)
  const detail = stats.join(" · ")
  const error = failed ? `${failed} failed` : ""
  const label = ["Memory", detail, error].filter(Boolean).join(" · ")
  const cells = [
    ui.icon("brain", { size: 15, color: "icon-weak" }),
    ui.text("Memory", { size: 12, weight: "medium", color: "text-chrome" }),
    ui.text(detail, { ...line, grow: 1, color: "text-muted" }),
  ]
  if (error) cells.push(ui.text(error, { size: 12, color: "status-danger" }))
  cells.push(ui.icon(open ? "chevron-down" : "chevron-right", { size: 13, color: "icon-weak" }))
  return ui.row({ ...action, key: "toggle", label, help: label, onPress }, cells)
}

function sourceName(ref) {
  const leaf = ref.source.split("/").pop()
  if (ref.source.endsWith(".md")) return leaf
  return ref.source.length > 20 ? `${ref.source.slice(0, 10)}…${ref.source.slice(-6)}` : ref.source
}

function libraryName(name) {
  const family = name.split("-")[0]
  if (family === "opencode") return "OpenCode"
  if (family === "obsidian") return "Obsidian"
  if (family === "openclaw") return "OpenClaw"
  if (family === "hermes") return "Hermes"
  return name
}

function anchor(ref) {
  if (ref.after) return `After: ${ref.after}`
  if (ref.context) return `Context: ${ref.context}`
  return ref.turn ? `Turn: ${ref.turn}` : ref.message
}

function dated(label, ms) {
  if (!Number.isSafeInteger(ms)) return label
  const time = new Date(ms)
  if (!Number.isFinite(time.getTime())) return label
  const date = time.toISOString().replace("T", " ").replace("Z", " UTC")
  return label ? `${label} · ${date}` : date
}

function suggested(ref, index, open, opened, onPress) {
  const path = [`${ref.library} / ${ref.source}`, anchor(ref)].filter(Boolean).join(" · ")
  const label = opened ? "Suggested · source read" : "Suggested"
  return ui.row({ ...action, key: `source-${index}`, label: `${label} · ${path}`, help: path, onPress }, [
    ui.icon("link", { size: 14, color: "icon-weak" }),
    ui.text(label, muted),
    ui.text(sourceName(ref), { ...line, grow: 1, color: "text-muted" }),
    ui.text(libraryName(ref.library), { ...line, color: "text-muted" }),
    ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
  ])
}

function callRow(key, call, onPress, selected = false) {
  const read = call.tool === "memory_read"
  const title = read ? "Read" : call.tool === "memory_explore" ? "Explore" : call.updates ? "Updates" : "Search"
  const ref = call.opened
  const detail = call.current ? "This conversation" : ref ? sourceName(ref) : call.query || ""
  const matches = call.count == null ? "" : call.count === 1 ? "1 match" : `${call.count} matches`
  const status = call.failed ? call.failure || "Failed" : ref ? libraryName(ref.library)
    : call.truncated ? "Incomplete" : call.literal ? "Literal · " + matches : matches
  const label = [title, ref ? ref.source : detail, status].filter(Boolean).join(" · ")
  const cells = [
    ui.icon(read ? "file-document" : "magnifying-glass", { size: 14, color: "icon-weak" }),
  ]
  if (title !== "Search" || !detail) cells.push(ui.text(title, { size: 12, weight: "medium", color: "text-chrome", w: 48 }))
  cells.push(ui.text(detail, { ...line, grow: 1, color: "text-base" }))
  if (status) cells.push(ui.text(status, { size: 12, color: call.failed ? "status-danger" : "text-muted" }))
  cells.push(ui.text(selected ? "Hide" : "View", { size: 12, color: "text-interactive" }))
  cells.push(ui.icon(selected ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }))
  return ui.row({ ...action, key, label, onPress, help: `Inspect saved call · ${label}` }, cells)
}

function details(part, raw, toggle) {
  const state = part.state
  const text = (state.content || []).filter(p => p.type === "text").map(p => p.text).join("\n")
  let output
  try { output = JSON.parse(text) } catch {}
  const input = state.input || {}
  const rows = []
  const body = value => ui.text(value, {
    size: 13, lineHeight: 20, color: "text-base", wrap: true, selectable: true, w: "full",
  })
  const title = value => ui.text(value, {
    size: 12, color: "text-muted", wrap: true, selectable: true, w: "full",
  })
  const heading = input.query || [input.library, input.source, anchor(input)].filter(Boolean).join(" / ")
  rows.push(ui.row({ w: "full", minW: 0, align: "center", gap: 12 }, [
    ui.text(heading, { size: 13, weight: "medium", color: "text-strong", grow: 1, minW: 0,
      wrap: true, shrink: true, selectable: true }),
    ui.row({ ...action, w: 80, key: "raw", label: raw ? "Show summary" : "Show raw data", onPress: toggle }, [
      ui.text(raw ? "Summary" : "Raw data", { size: 12, color: "text-interactive" }),
    ]),
  ]))
  if (raw) {
    rows.push(ui.text(`Input\n${JSON.stringify(input, null, 2)}\n\n${state.error ? "Error" : "Result"}\n` +
      (output ? JSON.stringify(output, null, 2) : text || JSON.stringify(state.error || state.status, null, 2)),
      { mono: true, size: 12, lineHeight: 19, wrap: true, selectable: true, color: "text-base" }))
  } else if (state.status === "error") {
    rows.push(body(state.error && state.error.message || text || "Lookup failed."))
  } else if (output && Array.isArray(output.hits) &&
      output.hits.every(hit => hit && hit.passage && typeof hit.passage.text === "string")) {
    if (output.literal) rows.push(title("Query syntax rejected. Searched literal terms."))
    if (!output.hits.length && !output.truncated) rows.push(title("No matches"))
    for (const hit of output.hits) {
      rows.push(title(dated(hit.current_conversation ? "This conversation" : `${hit.library} / ${hit.source}`, hit.created_ms)))
      const seen = new Set()
      function passage(p, label) {
        if (!p || typeof p.text !== "string" || seen.has(p.ordinal)) return
        seen.add(p.ordinal)
        if (label) rows.push(title(label))
        rows.push(body(p.text))
      }
      if (Array.isArray(hit.before)) for (const p of hit.before) passage(p, "Before")
      passage(hit.passage, seen.size ? "Match" : "")
      if (Array.isArray(hit.after)) for (const p of hit.after) passage(p, "After")
      passage(hit.second_match && hit.second_match.passage, "Another match")
      passage(hit.other_passage, "Related passage")
    }
    if (output.truncated) rows.push(title("Incomplete search. A limit was reached or a source changed."))
  } else if (output && Array.isArray(output.messages) &&
      output.messages.every(m => m && typeof m.text === "string" && typeof m.role === "string")) {
    if (output.current_conversation) rows.push(title("Read directly from OpenCode"))
    if (input.after && !output.messages.length) rows.push(title(output.current_conversation
      ? "No later user messages in this conversation." : "No later user messages in this indexed source."))
    for (const m of output.messages) {
      if (output.followup && m.id === output.followup && !m.start) rows.push(title("Next exchange"))
      const label = dated(m.role === "note" ? "" : m.role, m.created_ms)
      if (label) rows.push(title(label))
      rows.push(m.text ? body(m.text) : title("No message text"))
    }
    if (output.next) rows.push(title("This call retrieved one page. More text was available."))
  } else {
    rows.push(body(text || "No saved text."))
  }
  return ui.col({ w: "full", gap: 10, px: 8, py: 6 }, rows)
}

module.exports = plugin.defineWindow(ctx => {
  const server = ctx.GetService("Server")
  const sessions = ctx.GetService("Sessions")
  const timeline = ctx.GetService("Timeline")
  const dialog = ctx.GetService("Dialog")
  const changed = ctx.CreateSignal()
  let current = null
  let reader = null

  // One batched summary request for a window of replies. The timeline groups
  // all assistant steps by the first step; recall is keyed by the user prompt.
  function refresh(state) {
    if (state.pending) return
    state.pending = true
    task.defer(async () => {
      if (state !== current) return
      const version = state.version
      try {
        const res = await server.RpcAsync("harkback", "activity", { sessionID: state.id }, state.options)
        if (!res.ok || !res.json || !Array.isArray(res.json.output) || state !== current) return
        const byPrompt = new Map()
        for (const item of res.json.output) byPrompt.set(item.prompt, item)
        const turns = byPrompt.size ? timeline.Turns(state.id) : []
        const items = new Map()
        for (let i = 1; i < turns.length; i++) {
          const user = turns[i - 1]
          if (user.role !== "user" || turns[i].role !== "assistant") continue
          const item = byPrompt.get(user.messageId)
          if (item) items.set(turns[i].messageId, item)
        }
        const redraw = state.items.size || items.size
        state.items = items
        if (redraw) changed.Fire()
      } catch {
        // A server without Harkback has no activity to show.
      } finally {
        state.pending = false
        if (current === state && version !== state.version) refresh(state)
      }
    })
  }

  server.Connected.Connect(connected => {
    if (connected && current) {
      current.version++
      refresh(current)
    }
  })

  function show(session, calls, status) {
    reader = { session, calls, status, selected: null, text: "" }
    dialog.Open("calls")
    return reader
  }

  async function inspect(view, call) {
    view.selected = call
    view.part = null
    view.raw = false
    view.text = "Loading saved result…"
    changed.Fire()
    try {
      const path = `/api/session/${server.EncodeUri(view.session.id)}/message/${server.EncodeUri(call.messageID)}`
      const res = await server.RequestAsync("GET", path, null, { server: view.session.serverId })
      if (reader !== view || view.selected !== call) return
      const msg = res.ok && res.json && res.json.data
      const part = msg && msg.id === call.messageID && msg.content.find(p =>
        p.type === "tool" && p.id === call.id && p.name === call.tool)
      if (!part) throw new Error("Missing call")
      view.part = part
    } catch {
      if (reader !== view || view.selected !== call) return
      view.text = "This result is no longer available in the saved conversation."
    }
    changed.Fire()
  }

  ctx.AddDialog({
    id: "calls", title: "Memory calls", size: "large",
    onDismiss: () => { reader = null },
    render() {
      const view = reader
      if (!view) return null
      const rows = [ui.text("Memory calls", { size: 16, weight: "medium", color: "text-strong" })]
      if (view.status) rows.push(ui.text(view.status, { ...muted, wrap: true }))
      for (let i = 0; i < view.calls.length; i++) {
        const call = view.calls[i]
        const selected = view.selected === call
        rows.push(callRow(`call-${i}`, call, () => {
          if (!selected) return inspect(view, call)
          view.selected = null
          changed.Fire()
        }, selected))
        if (selected) {
          rows.push(view.part ? details(view.part, view.raw, () => {
            view.raw = !view.raw
            changed.Fire()
          }) : ui.text(view.text, { ...muted, wrap: true }))
        }
      }
      return ui.col({ w: "full", h: "full", pad: 20, gap: 8, scrollY: true }, rows)
    },
  })

  // Even older conversations have saved tools. Only page through history
  // on explicit request. Stop at this reply's user message, or at the cap.
  async function history(session, id) {
    const view = show(session, [], "Looking for saved calls…")
    const base = `/api/session/${server.EncodeUri(session.id)}/message?limit=32`
    let path = base + "&order=desc"
    let found = false
    const calls = []
    try {
      for (let page = 0; page < 8; page++) {
        const res = await server.RequestAsync("GET", path, null, { server: session.serverId })
        if (reader !== view) return
        if (!res.ok || !res.json) throw new Error("Missing history")
        for (const msg of res.json.data) {
          // A background job may resume the same visible reply after idle.
          if (msg.type === "user" || msg.type === "shell") {
            if (found) {
              view.calls = calls.reverse()
              view.status = calls.length ? "" : "No saved memory calls in this reply."
              changed.Fire()
              return
            }
            calls.length = 0
          }
          if (msg.type !== "assistant") continue
          if (msg.id === id) found = true
          for (let i = msg.content.length - 1; i >= 0; i--) {
            const p = msg.content[i]
            if (p.type === "tool" && names.includes(p.name)) {
              const input = p.state.input
              const failed = p.state.status === "error"
              const call = { messageID: msg.id, tool: p.name, id: p.id, failed }
              if (failed && p.state.error && typeof p.state.error.message === "string") {
                const reason = /^Harkback: ([A-Za-z ]{1,32})\./.exec(p.state.error.message)
                if (reason && failures.includes(reason[1])) call.failure = reason[1]
              }
              if (p.state.metadata && p.state.metadata.literal === true) call.literal = true
              if (p.name === "memory_read" && input && typeof input.source === "string" && typeof input.library === "string") {
                if (!failed) call.opened = { source: input.source, library: input.library }
                call.current = !!(p.state.metadata && p.state.metadata.current_conversation === true)
              } else if (p.name !== "memory_read") {
                if (input && typeof input.query === "string") call.query = input.query.replace(/\s+/g, " ").trim()
                if (input && input.mode === "updates") call.updates = true
                if (call.updates && p.state.metadata && p.state.metadata.truncated === true) call.truncated = true
                if (p.state.metadata && typeof p.state.metadata.matches === "number") call.count = p.state.metadata.matches
              }
              calls.push(call)
            }
          }
        }
        if (!res.json.cursor || !res.json.cursor.next || !res.json.data.length) break
        path = base + "&cursor=" + server.EncodeUri(res.json.cursor.next)
      }
      view.status = "Couldn’t locate this whole turn in the latest 256 messages."
    } catch {
      view.status = "Unable to load saved calls."
    }
    if (reader === view) changed.Fire()
  }

  ctx.AddMenuItem({
    id: "inspect-memory", menu: "session.message", title: "Inspect memory calls",
    when: (_, info) => !!info && info.role === "assistant",
    run: (id, info) => {
      const session = info && sessions.Get(info.sessionId)
      if (session) task.spawn(() => history(session, id))
    },
  })

  ctx.AddSlot({
    id: "memory", at: "session.message.footer",
    render(_, props) {
      const session = sessions.Get(props.sessionId)
      if (!session) return null
      if (!current || current.id !== session.id || current.options.server !== session.serverId ||
          current.options.directory !== session.directory) {
        current = { id: session.id, options: { directory: session.directory, server: session.serverId },
          version: 0, pending: false, seen: new Map(), items: new Map(), expanded: null }
      }
      const state = current
      const id = props.messageId
      if (state.seen.get(id) !== props.completed) {
        state.seen.set(id, props.completed)
        state.version++
        refresh(state)
      }
      const item = state.items.get(id)
      if (!item) return null
      const open = state.expanded === id
      const rows = [header(item, open, () => {
        state.expanded = state.expanded === id ? null : id
        state.source = null
        changed.Fire()
      })]
      if (open) {
        rows.push(ui.box({ w: "full", h: 1, fill: "border-weak" }))
        for (const [index, ref] of item.suggested.entries()) {
          const visible = state.source === index
          const opened = item.calls.some(c => c.opened && c.opened.library === ref.library && c.opened.source === ref.source)
          rows.push(suggested(ref, index, visible, opened, () => {
            state.source = visible ? null : index
            changed.Fire()
          }))
          if (visible) rows.push(ui.text([ref.library, ref.source, anchor(ref)].filter(Boolean).join("\n"),
            { ...muted, wrap: true, selectable: true, w: "full", px: 8, py: 4 }))
        }
        for (let i = 0; i < item.calls.length; i++) {
          const call = item.calls[i]
          rows.push(callRow(`inspect-${i}`, call, () => {
            const view = show(session, [call], "")
            return inspect(view, call)
          }))
        }
      }
      return ui.col({ w: "full", maxW: 460, minW: 0, pad: 3, radius: 8,
        border: open ? "border-weak" : undefined }, rows)
    },
  })
})
