import { join } from "node:path"
import { tmpdir } from "node:os"
import { privateOutput } from "./capture"
import { scorePairs } from "./msbench"
import { guidance, instructions, request, validate, type Action } from "./proactive"
import { manual } from "../tests/host"
import original from "./proactive.json"
import holdout from "./inspection.json"

const observed = "The following JSON is the action log so far. The document has already been inspected. Continue from its result. Only memory_search, memory_explore and answer remain available."

// Freeze the inspection and measure only the very next decision. Never
// expose either rubric or the other possible finding to the reader.
export function inspection(base: string, initial: boolean, decisions?: Record<string, Action>) {
  const requests = new Map<string, ReturnType<typeof request>>()
  const items = (initial ? original : holdout).map(({ task, finding, sufficient }) => {
    function choose(result: string, extra: string) {
      const item = request([base, extra, observed].filter(Boolean).join("\n"),
        [{ user: task }, { action: "inspect" }, { result }])
      if (requests.has(item.id)) throw Error("Duplicate inspection")
      requests.set(item.id, item)
      if (decisions === undefined) return false
      const next = decisions[item.id]
      validate(next, false)
      if (next.action === "inspect" || next.action === "memory_read") throw Error("No further inspection or reference available")
      return next.action !== "answer"
    }
    const compare = (text: string) => ({ plain: choose(text, ""), cue: choose(text, guidance) })
    return { a: compare(sufficient), b: compare(finding) }
  })
  if (decisions === undefined) return { requests: [...requests.values()].sort((a, b) => a.id.localeCompare(b.id)) }
  if (requests.size !== Object.keys(decisions).length) throw Error("Unexpected decision")
  return { ...scorePairs(items), items }
}

if (import.meta.main) {
  const args = Bun.argv.slice(2)
  const initial = args[0] === "--initial"
  if (initial) args.shift()
  if (args.length > 1) throw Error("Usage: bun bench/inspection.ts [--initial] [decisions.json]")
  if (!args.length) privateOutput()
  // Only collect descriptions. No daemon or index participates.
  const tools = await manual({ socket: join(tmpdir(), "q.sock"), hybridSocket: join(tmpdir(), "v.sock") })
  const base = instructions("current", tools as Parameters<typeof instructions>[1])
  console.log(JSON.stringify(inspection(base, initial, args.length ? await Bun.file(args[0]).json() : undefined)))
}
