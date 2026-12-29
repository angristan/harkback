// OpenCode Desktop's Psychoscript entry point. The host supplies both modules.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const names = ["memory_search", "memory_explore", "memory_read"]
// Saved calls can predate the server plugin. Keep the same label list as lookup.ts.
const failures = ["Stale reference", "Missing reference", "Index changed", "Invalid query",
  "Invalid request", "Unavailable", "Encoder unavailable", "Timed out", "Queue timeout",
  "Queue full", "Limit exceeded", "Disconnected", "Cancelled"]
const muted = Object.freeze({ size: 12, color: "text-muted" })
const line = Object.freeze({ size: 12, truncate: true, minW: 0, shrink: true })
const button = Object.freeze({
  role: "button", cursor: "pointer", focusable: true, align: "center",
  hover: "surface-hover", press: "surface-press", radius: 5, gap: 8, px: 8,
  minW: 0,
})
const action = Object.freeze({ ...button, w: "full", h: 30 })

function header(item, open, onPress) {
  const stats = []
  if (item.suggested.length) stats.push(`${item.suggested.length} suggested`)
  const searches = item.calls.filter(c => !c.failed && c.tool !== "memory_read").length
  const reads = item.calls.filter(c => !c.failed && c.tool === "memory_read").length
  const failed = item.calls.length - searches - reads
  if (searches) stats.push(searches === 1 ? "1 search" : `${searches} searches`)
  if (reads) stats.push(reads === 1 ? "1 read" : `${reads} reads`)
  if (item.omitted) stats.push(`${item.omitted} earlier calls`)
  const detail = stats.join(" · ")
  const error = failed ? `${failed} failed` : ""
  const timing = item.ms != null ? `${item.ms} ms recall` : ""
  const label = ["Memory", detail, error, timing].filter(Boolean).join(" · ")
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
  if (ref.source.endsWith(".md")) return ref.source.split("/").pop()
  return ref.source.length > 20 ? libraryName(ref.library) : ref.source
}

function libraryName(name) {
  const family = name.split("-")[0]
  if (family === "chatgpt") return name.replace(/^chatgpt-?/, "ChatGPT ").trim()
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

function suggested(ref, preview, index, open, reads, onPress, onRead) {
  const library = libraryName(ref.library)
  const title = preview?.title || (ref.source.endsWith(".md") ? sourceName(ref) : "")
  const role = preview?.role === "user" ? "User" : preview?.role === "assistant" ? "Assistant" : ""
  const meta = [library, role, title].filter(Boolean).join(" · ")
  const label = `${open ? "Collapse" : "Expand"} suggestion · ${meta}`
  const key = `source-${index}`
  const toggle = ui.row({ ...button, key: "toggle", label, onPress,
    grow: 1, shrink: true, gap: 5, py: 6 }, [
    ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
    ui.text(meta, { ...muted, grow: 1, minW: 0, shrink: true, wrap: open, truncate: !open }),
  ])
  const heading = [toggle]
  if (reads.length) {
    const caption = reads.length === 1 ? "View result" : `View ${reads.length} reads`
    heading.push(ui.row({ ...action, key: "read", w: reads.length === 1 ? 84 : 106,
      label: `${caption} · ${library}`, onPress: onRead }, [
      ui.text(caption, { size: 12, color: "text-interactive" }),
    ]))
  }
  const rows = []
  if (index) rows.push(ui.box({ w: "full", h: 1, fill: "border-weak" }))
  rows.push(ui.row({ w: "full", minW: 0, align: "center" }, heading))
  if (!open) {
    const text = preview?.text ? preview.text.replace(/\s+/g, " ")
      : preview === undefined ? "Loading preview…" : "Preview unavailable"
    const snippet = text.length > 150 ? text.slice(0, 149).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…" : text
    rows.push(ui.row({ key: "excerpt", w: "full", minW: 0, pl: 25, pr: 8, pb: 8, onPress, cursor: "pointer" }, [
      ui.text(snippet, { size: 13, color: preview?.text ? "text-base" : "text-muted",
        grow: 1, shrink: true, minW: 0, lineHeight: 19, wrap: true, maxLines: 3 }),
    ]))
  }
  return ui.col({ key, w: "full", minW: 0 }, rows)
}

function passage(ref, preview, showIDs, toggle) {
  const rows = []
  if (preview && preview.text) {
    rows.push(ui.text(preview.text, {
      w: "full", wrap: true, selectable: true, size: 13, lineHeight: 20, color: "text-base",
    }))
  } else {
    rows.push(ui.text(preview === undefined ? "Loading preview…" : "Preview unavailable", muted))
  }
  const label = showIDs ? "Hide reference" : "Show reference"
  rows.push(ui.row({ ...action, key: "reference", label, onPress: toggle, px: 0, h: 24 }, [
    ui.text(label, { size: 12, color: "text-interactive" }),
  ]))
  if (showIDs) {
    const fields = [`Library: ${ref.library}`, `Source: ${ref.source}`, ref.message ? `Message: ${ref.message}` : anchor(ref)]
    rows.push(ui.text(fields.filter(Boolean).join("\n"), { ...muted, wrap: true, selectable: true, w: "full" }))
  }
  return ui.col({ w: "full", minW: 0, gap: 4, pl: 25, pr: 8, pb: 6 }, rows)
}

function callRow(key, call, onPress, selected = false, number = 0) {
  const read = call.tool === "memory_read"
  const title = read ? (number ? `Read ${number}` : "Read")
    : call.tool === "memory_explore" ? "Explore" : call.updates ? "Updates" : "Search"
  const ref = call.opened
  const detail = call.current ? "This conversation" : ref ? sourceName(ref) : call.query || ""
  const library = ref && libraryName(ref.library)
  const matches = call.count == null ? "" : call.count === 1 ? "1 match" : `${call.count} matches`
  const status = call.failed ? call.failure || "Failed" : ref ? (detail === library ? "" : library)
    : call.truncated ? "Incomplete" : call.literal ? "Literal · " + matches : matches
  const label = [title, detail, status].filter(Boolean).join(" · ")
  const cells = [
    ui.icon(read ? "file-document" : "magnifying-glass", { size: 14, color: "icon-weak" }),
  ]
  if (title !== "Search" || !detail) cells.push(ui.text(title, { size: 12, weight: "medium", color: "text-chrome", w: 56 }))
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
  const longID = typeof input.source === "string" && typeof input.library === "string" && input.source.length > 20
  const heading = input.query || (longID ? sourceName(input)
    : [input.library, input.source, anchor(input)].filter(Boolean).join(" / "))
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
    const reserve = part.name === "memory_explore" && input.mode === "hybrid" && input.includeReserve === true &&
      typeof output.reserve?.passage?.text === "string" ? output.reserve : null
    for (const hit of reserve ? [...output.hits, reserve] : output.hits) {
      if (hit === reserve) rows.push(title("Additional source"))
      rows.push(title(dated(hit.current_conversation ? "This conversation" : `${hit.library} / ${hit.source}`, hit.created_ms)))
      const seen = new Set()
      function passage(p, label) {
        if (!p || typeof p.text !== "string" || seen.has(p.ordinal)) return
        seen.add(p.ordinal)
        if (label) rows.push(title(label))
        rows.push(body(p.text))
      }
      passage(hit.earlier_user, "Earlier user passage")
      if (Array.isArray(hit.before)) for (const p of hit.before) passage(p, "Before")
      passage(hit.passage, seen.size ? "Match" : "")
      if (Array.isArray(hit.after)) for (const p of hit.after) passage(p, "After")
      passage(hit.second_match && hit.second_match.passage, "Another match")
      passage(hit.other_passage, "Related passage")
    }
    if (output.truncated) rows.push(title("Incomplete search. A limit was reached or a source changed."))
  } else if (output && Array.isArray(output.messages) &&
      output.messages.every(m => m && typeof m.text === "string" && typeof m.role === "string")) {
    if (input.after && !output.messages.length) rows.push(title("No later user messages in this indexed source."))
    for (const m of output.messages) {
      if (output.followup && m.id === output.followup && !m.start) rows.push(title("Next exchange"))
      const label = dated(m.role === "note" ? "" : m.role, m.created_ms)
      if (label) rows.push(title(label))
      rows.push(body(m.text))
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

  function expand(state, id, item) {
    if (state.expanded && state.expanded.id === id) {
      state.expanded = null
      changed.Fire()
      return
    }
    const view = { id, source: null, showIDs: false }
    state.expanded = view
    changed.Fire()
    if (!item.suggested.length) return
    task.spawn(async () => {
      let previews = []
      try {
        const res = await server.RpcAsync("harkback", "previews", { sessionID: state.id, prompt: item.prompt }, state.options)
        if (res.ok && res.json && Array.isArray(res.json.output)) previews = res.json.output
      } catch {
        // Older servers only expose the reference.
      }
      if (current !== state || state.expanded !== view) return
      view.previews = previews
      changed.Fire()
    })
  }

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
        }, selected, view.calls.length > 1 ? i + 1 : 0))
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
                call.current = input.source === session.id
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
      const view = state.expanded
      const open = view && view.id === id
      const rows = [header(item, open, () => expand(state, id, item))]
      if (open) {
        rows.push(ui.box({ w: "full", h: 1, fill: "border-weak" }))
        const grouped = new Set()
        for (const [index, ref] of item.suggested.entries()) {
          const visible = view.source === index
          const preview = view.previews && (view.previews.find(p => p && p.ref && p.ref.library === ref.library &&
            p.ref.source === ref.source && anchor(p.ref) === anchor(ref)) || null)
          const reads = item.calls.filter(c => c.opened && c.opened.library === ref.library && c.opened.source === ref.source)
          for (const call of reads) grouped.add(call)
          rows.push(suggested(ref, preview, index, visible, reads, () => {
            view.source = visible ? null : index
            view.showIDs = false
            changed.Fire()
          }, () => {
            const dialog = show(session, reads, "")
            return inspect(dialog, reads[0])
          }))
          if (visible) rows.push(passage(ref, preview, view.showIDs, () => {
            view.showIDs = !view.showIDs
            changed.Fire()
          }))
        }
        for (let i = 0; i < item.calls.length; i++) {
          const call = item.calls[i]
          if (grouped.has(call)) continue
          rows.push(callRow(`inspect-${i}`, call, () => {
            const view = show(session, [call], "")
            return inspect(view, call)
          }, false, item.calls.length > 1 ? i + 1 : 0))
        }
      }
      return ui.col({ w: "full", maxW: 460, minW: 0, pad: 3, radius: 8,
        border: open ? "border-weak" : undefined }, rows)
    },
  })
})
