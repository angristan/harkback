import { fstatSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { isAbsolute, join } from "node:path"
import { createLookup } from "../plugin/lookup"

export function privateOutput() {
  const out = fstatSync(1)
  if (!out.isFile() || out.uid !== process.getuid?.() || (out.mode & 0o077) !== 0) {
    throw new Error("Redirect stdout to a private scratch file (umask 077)")
  }
}

type Collection = { name: string; source: string; adapter: string; count: number }
type Lookup = ReturnType<typeof createLookup>

export async function withIndex(binary: string, port: string,
  prepare: (root: string) => Collection, run: (lookup: Lookup) => Promise<void>) {
  if (!isAbsolute(binary) || !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error("Invalid binary or port")
  const root = mkdtempSync(join(tmpdir(), "harkback-replay-"))
  try {
    const { count, ...collection } = prepare(root)
    const library = join(root, "library.json")
    const socket = join(root, "query.sock")
    writeFileSync(library, JSON.stringify({
      weights: "1:8", sources: [{ ...collection, cache: join(root, "cache") }],
    }))
    const daemon = Bun.spawn([binary, "serve", library, socket, "21600", "--embed", port], {
      cwd: root, env: { LANG: "C.UTF-8" }, stdin: "ignore", stdout: "pipe", stderr: "inherit",
    })
    const stop = () => daemon.kill("SIGKILL")
    const timeout = setTimeout(stop, 180_000)
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const
    for (const signal of signals) process.on(signal, stop)
    try {
      // The socket can be ready before the initial sync. Wait for its report.
      const reader = daemon.stdout.getReader()
      let text = ""
      while (!text.includes("\n")) {
        const { done, value } = await reader.read()
        if (done) throw Error("Harkback stopped before indexing")
        text += Buffer.from(value).toString()
      }
      reader.releaseLock()
      clearTimeout(timeout)
      const report = JSON.parse(text.split("\n", 1)[0])
      if (report.library !== collection.name || report.report.discovered !== count) throw Error("Incomplete index")
      await run(createLookup({ socket }))
    } finally {
      clearTimeout(timeout)
      stop()
      await daemon.exited
      for (const signal of signals) process.off(signal, stop)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
