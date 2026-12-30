import { isAbsolute, join } from "node:path"
import { withScratch } from "./capture"

export const methods = ["keyword", "vector", "balanced", "hybrid"] as const
export const feedbackMethods = ["passage_terms", "whole_terms", "related", "expanded", "whole_coverage", "supported"] as const
export const turnMethods = ["chunk_mix", "joint_coverage", "joint_supported"] as const
export type Ranking = Record<(typeof methods)[number], number[]> &
  Partial<Record<"whole" | (typeof feedbackMethods)[number] | (typeof turnMethods)[number], number[]>>
type Step = { documents: string[]; queries: string[]; whole?: boolean; feedback?: boolean; turns?: string[][] }

// Send one question at a time. Never expose a second question or a future
// document to the ranker before it has committed to the current answer.
export async function rank(binary: string, encoder: string, steps: Step[], depth: 50 | 100 = 50) {
  if (!isAbsolute(binary) || !encoder) throw Error("Expected an absolute capture path and encoder")
  return withScratch("rank", async (root, signal) => {
    const child = Bun.spawn([binary, "rank", encoder, join(root, "run")], {
      env: { LANG: "C.UTF-8" }, stdin: "pipe", stdout: "pipe", stderr: "inherit",
    })
    const stop = () => child.kill("SIGKILL")
    signal.addEventListener("abort", stop, { once: true })
    try {
      const reader = child.stdout.getReader()
      const lines: string[] = []
      for (const { documents, queries, whole, feedback, turns } of steps) {
        if (!queries.length) throw Error("Empty checkpoint")
        if (turns && (!feedback || !turns.length || turns.length !== documents.length ||
            turns.some((session, i) => session.join(" ") !== documents[i]))) {
          throw Error("Turn feedback requires the same session text")
        }
        if (feedback && !whole) throw Error("Session feedback requires whole-session vectors")
        if (whole && (steps.length !== 1 || queries.length !== 1 || documents.length > depth)) {
          throw Error("Whole-session comparison requires one complete checkpoint")
        }
        for (const [i, query] of queries.entries()) {
          child.stdin.write(JSON.stringify({ documents: i === 0 && !turns ? documents : [], query,
            depth: depth === 50 ? undefined : depth, whole, feedback, turns }) + "\n")
          await child.stdin.flush()
          let line = ""
          while (!line.includes("\n")) {
            const { done, value } = await reader.read()
            if (done) throw Error("Ranking ended before a complete reply")
            line += Buffer.from(value).toString()
            if (line.length > 16_384) throw Error("Oversized ranking")
          }
          if (line.indexOf("\n") !== line.length - 1) throw Error("Unexpected ranking")
          lines.push(line)
        }
      }
      await child.stdin.end()
      if (!(await reader.read()).done || await child.exited !== 0) throw Error("Ranking failed")
      return rankings(steps, lines.join(""), depth)
    } finally {
      stop()
      await child.exited
      signal.removeEventListener("abort", stop)
    }
  })
}

export function rankings(steps: Step[], output: string, depth: 50 | 100 = 50) {
  const limits: { end: number; count: number }[] = []
  const indexed: boolean[] = []
  let count = 0
  for (const step of steps) {
    for (const document of step.documents) {
      const valid = !!document.trim()
      indexed.push(valid)
      if (valid) count++
    }
    for (const _ of step.queries) limits.push({ end: indexed.length, count: Math.min(count, depth) })
  }
  const lines = output.trim().split("\n")
  if (lines.length !== limits.length) throw Error("Missing or unexpected ranking")
  return lines.map((line, i) => {
    const raw = JSON.parse(line)
    const { end, count } = limits[i]
    const result = {} as Ranking
    const expected = [
      ...methods,
      ...(steps[0]?.whole ? ["whole" as const] : []),
      ...(steps[0]?.feedback ? feedbackMethods : []),
      ...(steps[0]?.turns ? turnMethods : []),
    ]
    for (const method of expected) {
      const row = raw[method]
      if (!Array.isArray(row) || row.length > count || (method !== "keyword" && row.length !== count) ||
          new Set(row).size !== row.length ||
          row.some(id => typeof id !== "string" || !/^(?:0|[1-9]\d*)$/.test(id) || Number(id) >= end || !indexed[Number(id)])) {
        throw Error("Invalid ranked position")
      }
      result[method] = row.map(Number)
    }
    return result
  })
}
