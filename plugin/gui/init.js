// OpenCode Desktop's Psychoscript entry point. The host supplies both modules.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const names = ["memory_search", "memory_explore", "memory_read"]
const muted = Object.freeze({ size: 12, color: "text-muted" })

function button(key, label, onPress) {
  return ui.row({
    key, label, role: "button", cursor: "pointer", onPress, align: "center",
    hover: "surface-hover", radius: 5, px: 6, py: 4, minW: 0,
  }, [ui.text(label, { ...muted, truncate: true, shrink: true })])
}

function summary(item) {
  const labels = ["Memory"]
  if (item.suggested.length) labels.push(`${item.suggested.length} suggested`)
  const searches = item.calls.filter(c => !c.failed && c.tool !== "memory_read").length
  const reads = item.calls.filter(c => !c.failed && c.tool === "memory_read").length
  const failed = item.calls.length - searches - reads
  if (searches) labels.push(searches === 1 ? "1 search" : `${searches} searches`)
  if (reads) labels.push(reads === 1 ? "1 read" : `${reads} reads`)
  if (failed) labels.push(`${failed} failed`)
  if (item.omitted) labels.push(`${item.omitted} earlier calls`)
  if (item.ms != null) labels.push(`${item.ms} ms recall`)
  return labels.join("  ·  ")
}

function payload(part) {
  const state = part.state
  const text = (state.content || []).filter(p => p.type === "text").map(p => p.text).join("\n")
  let output = text
  try { output = JSON.stringify(JSON.parse(text), null, 2) } catch {}
  return `Input\n${JSON.stringify(state.input, null, 2)}\n\n${state.status === "error" ? "Error" : "Result"}\n` +
    (output || JSON.stringify(state.error || state.status, null, 2))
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
      view.text = payload(part)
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
        rows.push(button(`call-${i}`, `${view.selected === call ? "▾" : "›"}  ${call.tool}${call.failed ? " · failed" : ""}`,
          () => inspect(view, call)))
        if (view.selected === call) {
          rows.push(ui.text(view.text, { mono: true, size: 12, lineHeight: 19, wrap: true, selectable: true, color: "text-base" }))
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
              calls.push({ messageID: msg.id, tool: p.name, id: p.id, failed: p.state.status === "error" })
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
      const rows = [button("toggle", (open ? "▾  " : "›  ") + summary(item), () => {
        state.expanded = state.expanded === id ? null : id
        changed.Fire()
      })]
      if (open) {
        for (const ref of item.suggested) {
          rows.push(ui.text(`Suggested  ·  ${ref.library}  /  ${ref.source}${ref.message ? "  ·  " + ref.message : ""}`,
            { ...muted, wrap: true, selectable: true }))
        }
        for (let i = 0; i < item.calls.length; i++) {
          const call = item.calls[i]
          const label = call.opened ? `Opened  ·  ${call.opened.library}  /  ${call.opened.source}`
            : call.failed ? "Failed" : "View saved result"
          rows.push(button(`inspect-${i}`, `›  ${call.tool}  ·  ${label}`, () => {
            const view = show(session, [call], "")
            return inspect(view, call)
          }))
        }
      }
      return ui.col({ w: "full", gap: 3 }, rows)
    },
  })
})
