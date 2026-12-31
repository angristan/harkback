import { expect, test } from "bun:test"
import { chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { metrics, type Metric } from "../plugin/metrics"

const event: Metric = { kind: "search", outcome: "ok", ms: 3, count: 2, mode: "hybrid" }
const today = () => new Date().toISOString().slice(0, 10) + ".jsonl"

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "harkback-metrics-"))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

// Wait for earlier queued writes, including intentional drops.
async function drain(root: string) {
  await metrics(join(root, "done"))(event)
}

test("metrics require an explicit absolute directory", () => {
  expect(metrics(undefined)(event)).toBeUndefined()
  for (const dir of ["", "/", "relative", "/bad\0path", "/bad\ud800", null, 123]) {
    expect(() => metrics(dir)).toThrow("absolute directory")
  }
})

test("independent writers append complete private UTC records", () => fixture(async root => {
  const dir = join(root, "nested", "metrics")
  const writers = [metrics(dir), metrics(dir)]
  for (let ms = 0; ms < 32; ms++) {
    const input = { ...event, ms, query: "private", source: "/private", toJSON: () => "private" }
    writers[ms % 2](input)
    input.ms = 999
  }
  const read: Metric = { kind: "read", outcome: "ok", ms: 1, opened: true, self: false }
  metrics(dir)(read)
  await drain(root)
  expect(await readdir(dir)).toEqual([today()])
  const file = join(dir, today())
  expect((await stat(dir)).mode & 0o777).toBe(0o700)
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  const lines = (await readFile(file, "utf8")).split("\n")
  expect(lines.pop()).toBe("")
  const rows = lines.map(line => JSON.parse(line))
  expect(rows).toEqual([...Array.from({ length: 32 }, (_, ms) => ({ ...event, ms })), read])
}))

test("malformed fields never reach disk", () => fixture(async root => {
  const log = metrics(root)
  for (const invalid of [
    { outcome: "failed", reason: "private" }, { reason: "stale" }, { kind: "private" }, { outcome: "private" }, { mode: "private" }, { ms: NaN }, { ms: -1 },
    { count: 0.1 }, { count: -1 }, { opened: "private" }, { self: { toJSON: () => "private" } },
    { filter: "context" }, { kind: "read", filter: "private" }, { kind: "read", filter: { toJSON: () => "private" } },
  ]) log({ ...event, ...invalid } as Metric)
  log(event)
  await drain(root)
  expect(await readFile(join(root, today()), "utf8")).toBe(JSON.stringify(event) + "\n")
}))

test("only validated automatic timings and fixed fallback codes reach disk", () => fixture(async root => {
  const log = metrics(root)
  const timed: Metric = { kind: "auto", outcome: "failed", reason: "timeout", ms: 27,
    rootMs: 3, prepareMs: 1, lookupMs: 13, fallbackMs: 10, fallbackReason: "busy", timerMs: 25, timerLateMs: 2 }
  const privateValue = { toJSON: () => "private" }
  for (const invalid of [
    { kind: "search" }, { rootMs: privateValue }, { prepareMs: -1 }, { lookupMs: 1.5 },
    { selectMs: Infinity }, { fallbackMs: undefined }, { fallbackReason: undefined }, { fallbackReason: "private" },
    { fallbackReason: privateValue }, { timerMs: 28 }, { timerLateMs: 26 }, { reason: "busy" },
  ]) log({ ...timed, ...invalid } as Metric)
  const input = { ...timed, prompt: "private", toJSON: () => "private" }
  log(input)
  input.rootMs = 999
  await drain(root)
  expect((await readFile(join(root, today()), "utf8")).trim().split("\n").map(line => JSON.parse(line))).toEqual([timed])
}))

test("unsafe paths and I/O errors leave existing files alone and do not stop later writes", () => fixture(async root => {
  const target = join(root, "target")
  await mkdir(target, { mode: 0o700 })
  const alias = join(root, "alias")
  await symlink(target, alias)
  metrics(alias)(event)
  metrics(join(alias, "nested"))(event)
  const shared = join(root, "shared")
  await mkdir(shared)
  await chmod(shared, 0o750)
  metrics(shared)(event)

  const original = join(root, "original")
  await writeFile(original, "untouched", { mode: 0o600 })
  metrics(original)(event)
  for (const type of ["symlink", "hardlink", "public"]) {
    const dir = join(root, type)
    await mkdir(dir, { mode: 0o700 })
    const file = join(dir, today())
    if (type === "symlink") await symlink(original, file)
    if (type === "hardlink") {
      await writeFile(file, "untouched", { mode: 0o600 })
      await link(file, join(root, "linked"))
    }
    if (type === "public") {
      await writeFile(file, "untouched")
      await chmod(file, 0o640)
    }
    metrics(dir)(event)
  }
  await drain(root)
  expect(await readdir(target)).toEqual([])
  expect(await readdir(shared)).toEqual([])
  expect(await readFile(original, "utf8")).toBe("untouched")
  expect(await readFile(join(root, "linked"), "utf8")).toBe("untouched")
  expect(await readFile(join(root, "public", today()), "utf8")).toBe("untouched")
}))
