import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { privateOutput, withIndex } from "./capture"
import { maxCosine } from "../plugin/calibration"

type Turn = { dia_id: string; speaker: string; text: string }
type Question = { question: string; category: number; answer?: string | number; evidence: string[] }
type Conversation = { conversation: Record<string, Turn[] | string>; qa: Question[] }

// One addressable document per utterance. Keep IDs, dates, annotations,
// image captions and generated memories out of the retrieval text.
const adapter = `
assert(api_version == 1)
function discover(rows)
  local items = {}
  for _, row in ipairs(rows) do items[#items + 1] = {id = row.id} end
  return {complete = true, items = items}
end
function read(file)
  return {complete = true, items = {{id = "body", role = "note", text = file.text}}}
end
return {input = "files"}
`

const [binary, port, path] = Bun.argv.slice(2)
if (Bun.argv.length !== 5) throw Error("Usage: bun bench/locomo.ts /path/to/harkback PORT locomo10.json > private.jsonl")
privateOutput()
const bytes = await Bun.file(path).bytes()
const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
if (blob !== "d95b872480b413d935821fdc3c84f8a8f5f29e73") throw Error("Expected the pinned LoCoMo-10 dataset")
const data: Conversation[] = JSON.parse(new TextDecoder().decode(bytes))

// Reserve conversations 0 and 1 for calibration. Use a different conversation
// for testing absent evidence; never calibrate on the test negatives.
const questions = (group: number) => data[group].qa.filter(q => q.category !== 5)
const controls = [...questions(0), ...questions(1)]
for (let group = 2; group < data.length; group++) {
  const ids = new Set<string>()
  await withIndex(binary, port, dir => {
    const source = join(dir, "text")
    const script = join(dir, "turn.lua")
    mkdirSync(source)
    for (const turns of Object.values(data[group].conversation)) {
      if (!Array.isArray(turns)) continue
      for (const { dia_id, speaker, text } of turns) {
        if (!/^D\d+:\d+$/.test(dia_id) || ids.has(dia_id)) throw Error("Invalid dialog ID")
        ids.add(dia_id)
        writeFileSync(join(source, dia_id), `${speaker}: ${text}`)
      }
    }
    writeFileSync(script, adapter)
    return { name: "dialog", source, adapter: script, count: ids.size }
  }, async lookup => {
    async function candidates(query: string) {
      const result = await lookup("suggest-hybrid", [query], undefined, performance.now() + 1000)
      if (result.corpus?.documents !== ids.size) throw Error("Incomplete index")
      return result
    }
    const scores: number[] = []
    for (const { question } of controls) scores.push(maxCosine((await candidates(question)).hits))
    console.log(JSON.stringify({ group, calibration: { documents: ids.size, scores } }))
    for (const { question: query, category, answer, evidence } of questions(group)) {
      const gold = evidence.filter(id => ids.has(id))
      if (!gold.length || gold.length !== evidence.length) continue
      const result = await candidates(query)
      const lexical = await lookup("suggest", [query], undefined, performance.now() + 1000)
      console.log(JSON.stringify({ query, kind: String(category), group, gold, answer: String(answer ?? ""), result, lexical }))
    }
    for (const { question: query } of questions(group + 1 === data.length ? 2 : group + 1)) {
      const result = await candidates(query)
      const lexical = await lookup("suggest", [query], undefined, performance.now() + 1000)
      console.log(JSON.stringify({ query, kind: "swapped", group, gold: [], answer: "", result, lexical }))
    }
  })
}
