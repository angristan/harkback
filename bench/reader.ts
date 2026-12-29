import { createHash } from "node:crypto"
import { verifyCapture } from "./locomo-data"
import { privateOutput } from "./capture"
import { suggest } from "./compare"
import { calibrate, type Calibration } from "../plugin/calibration"
import { words } from "../plugin/terms"
import type { Row } from "./selector"

type Case = Omit<Row, "source"> & { group: number; gold: string[]; lexical: Row["result"] }
type Entry = Case | { group: number; calibration: Calibration }
type Request = { id: string; group: number; question: string; passages: string[] }

const hash = (value: string) => createHash("sha256").update(value).digest("hex")

// Each item is graded against one short reference. Keep multiplicity and
// Unicode word boundaries. No stopwords, alias tables or LLM judging.
export function grade(prediction: string, answer: string) {
  const given = words(prediction)
  const target = words(answer)
  if (!target.length) throw Error("Empty label")
  const remaining = [...target]
  for (const token of given) {
    const i = remaining.indexOf(token)
    if (i !== -1) remaining.splice(i, 1)
  }
  return {
    exact: Number(given.join(" ") === target.join(" ")),
    f1: 2 * (target.length - remaining.length) / (given.length + target.length),
  }
}

async function sample(entries: Entry[]) {
  const requests = new Map<string, Request>()
  const labels: { name: string; id: string; answer: string }[] = []
  for (let group = 2; group < 10; group++) {
    const header = entries.find(e => e.group === group && "calibration" in e)
    if (!header || !("calibration" in header)) throw Error("Missing controls")
    const gate = calibrate(header.calibration)
    const cases = entries.filter((e): e is Case => e.group === group && "gold" in e &&
      e.kind === "4" && e.gold.length === 1).sort((a, b) => hash(a.query).localeCompare(hash(b.query)))
    if (cases.length < 8) throw Error("Incomplete sample")
    for (const row of cases.slice(0, 8)) {
      const combined = await suggest(row, { continuous: true, gate, snippets: true })
      const options = {
        baseline: (await suggest(row, {})).map(d => d.text),
        combined: combined.map(d => d.text),
        snippet: combined.flatMap(d => d.quote ? [d.quote] : []),
        bm25_2: row.lexical.hits.slice(0, 2).map(h => h.passage.text),
        hybrid_2: row.result.hits.slice(0, 2).map(h => h.passage.text),
      }
      for (const [name, passages] of Object.entries(options)) {
        const id = hash(JSON.stringify([group, row.query, passages])).slice(0, 16)
        if (passages.length) requests.set(id, { id, group, question: row.query, passages })
        labels.push({ name, id, answer: row.answer })
      }
    }
  }
  return { requests, labels }
}

if (import.meta.main) {
  const [file, predictions] = Bun.argv.slice(2)
  if (!file) throw Error("Usage: bun bench/reader.ts locomo.jsonl [answers.json]")
  const entries = (await Bun.file(file).text()).trim().split("\n").map(line => JSON.parse(line))
  verifyCapture(entries)
  const { requests, labels } = await sample(entries)
  if (!predictions) {
    privateOutput()
    for (const item of requests.values()) console.log(JSON.stringify(item))
  } else {
    const results = await Bun.file(predictions).json()
    if (Object.keys(results).length !== requests.size ||
        [...requests.keys()].some(id => typeof results[id] !== "string")) throw Error("Wrong set of answers")
    const totals = new Map<string, { n: number; exact: number; f1: number; supplied: number }>()
    for (const { name, id, answer } of labels) {
      const row = totals.get(name) ?? { n: 0, exact: 0, f1: 0, supplied: 0 }
      const { exact, f1 } = grade(results[id] ?? "", answer)
      row.n++
      row.supplied += Number(requests.has(id))
      row.exact += exact
      row.f1 += f1
      totals.set(name, row)
    }
    for (const [name, row] of totals) console.log(name, { ...row, f1: row.f1 / row.n })
  }
}
