import { createHash } from "node:crypto"
import { privateOutput } from "./capture"
import { suggest } from "./compare"
import { calibrate, type Gate } from "../plugin/calibration"

// Paired decision probe: would a reader open the suggested source? Keep
// labels separate and compare the same citation with and without the quote.
const [file, predictions] = Bun.argv.slice(2)
if (!file) throw Error("Usage: bun bench/decisions.ts locomo.jsonl [decisions.json]")
const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16)
const gates = new Map<number, Gate>()
const cases = new Map<number, { question: string; source: string; quote: string; relevant: boolean }[]>()
for (const line of (await Bun.file(file).text()).trim().split("\n")) {
  const row = JSON.parse(line)
  if (row.calibration) {
    gates.set(row.group, calibrate(row.calibration))
    cases.set(row.group, [])
    continue
  }
  const gate = gates.get(row.group)
  if (!gate) throw Error("Missing calibration")
  const [hit] = await suggest(row, { continuous: true, gate, snippets: true })
  if (hit?.quote) cases.get(row.group)!.push({
    question: row.query, source: hit.source, quote: hit.quote, relevant: row.gold.includes(hit.source),
  })
}
if (cases.size !== 8) throw Error("Expected eight test conversations")
const decisions = predictions ? await Bun.file(predictions).json() : undefined
if (!predictions) privateOutput()
const expected = new Set<string>()
const counts = { ids: { useful: 0, other: 0 }, snippets: { useful: 0, other: 0 } }
let relevant = 0
for (const [group, rows] of cases) {
  if (rows.length < 8) throw Error("Incomplete sample")
  rows.sort((a, b) => hash(a.question).localeCompare(hash(b.question)))
  for (const row of rows.slice(0, 8)) {
    relevant += Number(row.relevant)
    for (const arm of ["ids", "snippets"] as const) {
      const { question, source, quote } = row
      const reference = { library: "dialog", source, ...(arm === "snippets" ? { role: "note", quote } : {}) }
      const id = hash(JSON.stringify([group, question, reference]))
      if (expected.has(id)) throw Error("Duplicate sampled ID")
      expected.add(id)
      if (!predictions) console.log(JSON.stringify({ group, id, question, reference }))
      else {
        if (typeof decisions[id] !== "boolean") throw Error("Missing decision")
        if (decisions[id]) counts[arm][row.relevant ? "useful" : "other"]++
      }
    }
  }
}
if (predictions) {
  if (Object.keys(decisions).length !== expected.size) throw Error("Wrong set of decisions")
  console.log({ n: expected.size / 2, relevant, ...counts })
}
