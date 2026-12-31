import { constants, lstat, mkdir, open } from "node:fs/promises"
import { isAbsolute, join, parse, resolve, sep } from "node:path"
import { isFailureCode, type LookupError } from "./lookup"

const filters = ["source", "message", "turn", "context", "after"] as const

export function readFilter(flag?: string) {
  return filters.find(filter => `--${filter}` === flag) ?? "source"
}

export type RecallStage = "rootMs" | "prepareMs" | "lookupMs" | "fallbackMs" | "selectMs"

export type RecallTiming = Partial<Record<RecallStage, number>> & {
  fallbackReason?: LookupError["code"]
  timerMs?: number
  timerLateMs?: number
}

export type Metric = RecallTiming & {
  kind: "auto" | "search" | "explore" | "updates" | "read"
  outcome: "ok" | "failed" | "empty"
  reason?: LookupError["code"]
  ms: number
  count?: number
  opened?: boolean
  self?: boolean
  filter?: typeof filters[number]
  mode?: "lexical" | "hybrid" | "semantic"
}

// Snapshot only validated primitives. Never serialize the caller's object.
function encode({ kind, outcome, ms, count, opened, self, filter, mode, reason,
  rootMs, prepareMs, lookupMs, fallbackMs, selectMs, fallbackReason, timerMs, timerLateMs }: Metric) {
  if (!["auto", "search", "explore", "updates", "read"].includes(kind)) return
  if (!["ok", "failed", "empty"].includes(outcome) || !Number.isFinite(ms) || ms < 0) return
  if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) return
  if (opened !== undefined && typeof opened !== "boolean") return
  if (self !== undefined && typeof self !== "boolean") return
  if (filter !== undefined && (kind !== "read" || !filters.includes(filter))) return
  if (mode !== undefined && !["lexical", "hybrid", "semantic"].includes(mode)) return
  if (reason !== undefined && (outcome !== "failed" || !isFailureCode(reason))) return
  for (const duration of [rootMs, prepareMs, lookupMs, fallbackMs, selectMs, timerMs, timerLateMs]) {
    if (duration !== undefined && (kind !== "auto" || !Number.isSafeInteger(duration) || duration < 0 || duration > ms)) return
  }
  if ((fallbackReason === undefined) !== (fallbackMs === undefined)) return
  if (fallbackReason !== undefined && !isFailureCode(fallbackReason)) return
  if (timerMs !== undefined || timerLateMs !== undefined) {
    if (reason !== "timeout" || timerMs === undefined || timerLateMs === undefined || timerLateMs > timerMs) return
  }
  return JSON.stringify({ kind, outcome, ms, count, opened, self, filter, mode, reason,
    rootMs, prepareMs, lookupMs, fallbackMs, selectMs, fallbackReason, timerMs, timerLateMs }) + "\n"
}

async function append(dir: string, day: string, line: string) {
  const uid = process.getuid?.()
  const { O_WRONLY, O_CREAT, O_APPEND, O_NOFOLLOW, O_NONBLOCK } = constants
  if (uid === undefined || !O_NOFOLLOW) return

  // Check each component before descending. Ancestors must be trusted against renames.
  let path = parse(dir).root
  for (const name of dir.slice(path.length).split(sep)) {
    path = join(path, name)
    await mkdir(path, { recursive: true, mode: 0o700 })
    const info = await lstat(path)
    if (!info.isDirectory()) return
    if (path === dir && (info.uid !== uid || (info.mode & 0o7777) !== 0o700)) return
  }

  const file = await open(join(dir, day + ".jsonl"), O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW | O_NONBLOCK, 0o600)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || (info.mode & 0o7777) !== 0o600) return
    await file.write(line) // One append per event, including across plugin reloads.
  } finally {
    await file.close()
  }
}

let tail = Promise.resolve()
let pending = 0

export function metrics(directory: unknown) {
  if (directory === undefined) return () => {}
  if (typeof directory !== "string" || !isAbsolute(directory) || /[\0\uD800-\uDFFF]/u.test(directory) ||
      resolve(directory) === parse(directory).root) {
    throw new Error("Harkback metrics require an absolute directory path.")
  }
  const dir = resolve(directory)
  return (event: Metric) => {
    if (!event || pending >= 128) return
    const line = encode(event)
    if (!line) return
    const day = new Date().toISOString().slice(0, 10)
    pending++
    tail = tail.then(() => append(dir, day, line)).catch(() => {}).finally(() => { pending-- })
    return tail
  }
}
