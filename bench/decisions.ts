import { createHash } from "node:crypto"
import { verifyCapture } from "./locomo-data"
import { privateOutput } from "./capture"
import { distinctQuestions, suggest } from "./compare"
import { calibrate, type Gate } from "../plugin/calibration"

// Ask whether to open the same citations with and without quotes. Sample
// single references as before. For pairs, use every distinct question with
// two references under the default policy, even if neither quote fits.
const args = Bun.argv.slice(2)
const pairs = args[0] === "--pairs"
if (pairs) args.shift()
const [file, predictions] = args
if (!file || args.length > 2) throw Error("Usage: bun bench/decisions.ts [--pairs] locomo.jsonl [decisions.json]")
const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16)
const gates = new Map<number, Gate>()
type Citation = { source: string; quote?: string; relevant: boolean }
const cases = new Map<number, { question: string; hits: Citation[] }[]>()
const entries = (await Bun.file(file).text()).trim().split("\n").map(line => JSON.parse(line))
verifyCapture(entries)
for (const row of pairs ? distinctQuestions(entries) : entries) {
  if ("calibration" in row) {
    gates.set(row.group, calibrate(row.calibration))
    cases.set(row.group, [])
    continue
  }
  const gate = gates.get(row.group)
  if (!gate) throw Error("Missing calibration")
  const hits = await suggest(row, pairs ? { snippets: "per-reference" } : { continuous: true, gate, snippets: true })
  if (pairs ? hits.length === 2 : !!hits[0]?.quote) cases.get(row.group)!.push({
    question: row.query,
    hits: hits.map(({ source, quote }) => ({ source, quote, relevant: row.gold.includes(source) })),
  })
}
if (cases.size !== 8) throw Error("Expected eight test conversations")
const decisions = predictions ? await Bun.file(predictions).json() : undefined
if (!predictions) privateOutput()
const expected = new Set<string>()
const counts = { ids: { useful: 0, other: 0 }, snippets: { useful: 0, other: 0 } }
let n = 0, relevant = 0
for (const [group, rows] of cases) {
  if (!pairs && rows.length < 8) throw Error("Incomplete sample")
  rows.sort((a, b) => hash(a.question).localeCompare(hash(b.question)))
  for (const { question, hits } of pairs ? rows : rows.slice(0, 8)) {
    n++
    relevant += hits.filter(h => h.relevant).length
    for (const arm of ["ids", "snippets"] as const) {
      const refs = hits.map(({ source, quote }) => ({
        library: "dialog", source, ...(arm === "snippets" && quote ? { role: "note", quote } : {}),
      }))
      const reference = pairs ? refs : refs[0]
      const id = hash(JSON.stringify([group, question, reference]))
      if (expected.has(id) && !(pairs && arm === "snippets" && !hits.some(h => h.quote))) throw Error("Duplicate sampled ID")
      if (!predictions && !expected.has(id)) console.log(JSON.stringify({ group, id, question, reference }))
      expected.add(id)
      if (predictions) {
        const choices = pairs ? decisions[id] : [decisions[id]]
        if (!Array.isArray(choices) || choices.length !== hits.length || choices.some(v => typeof v !== "boolean")) {
          throw Error("Missing or invalid decision")
        }
        for (const [i, hit] of hits.entries()) if (choices[i]) counts[arm][hit.relevant ? "useful" : "other"]++
      }
    }
  }
}
if (predictions) {
  if (Object.keys(decisions).length !== expected.size) throw Error("Wrong set of decisions")
  console.log({ n, relevant, ...counts })
}
