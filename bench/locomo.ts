import { locomo, utterances } from "./locomo-data"
import { candidates, notes, privateOutput, withIndex } from "./capture"
import { maxCosine } from "../plugin/calibration"

const [binary, encoder, path, weights] = Bun.argv.slice(2)
if (Bun.argv.length < 5 || Bun.argv.length > 6) throw Error("Usage: bun bench/locomo.ts /path/to/harkback ENCODER locomo10.json [L:V] > private.jsonl")
privateOutput()
const data = await locomo(path)

// Reserve conversations 0 and 1 for calibration. Use a different conversation
// for testing absent evidence; never calibrate on the test negatives.
const questions = (group: number) => data[group].qa.filter(q => q.category !== 5)
const controls = [...questions(0), ...questions(1)]
for (let group = 2; group < data.length; group++) {
  const ids = utterances(data[group])
  await withIndex(binary, encoder, dir => ({ ...notes(dir, [...ids]), weights }), async lookup => {
    async function search(query: string) {
      const result = await candidates(lookup, query)
      if (result.corpus?.documents !== ids.size) throw Error("Incomplete index")
      return result
    }
    const scores: number[] = []
    for (const { question } of controls) {
      const score = maxCosine((await search(question)).hits)
      if (score === -1) throw Error("Calibration requires a returned vector candidate")
      scores.push(score)
    }
    console.log(JSON.stringify({ group, calibration: { documents: ids.size, scores } }))
    for (const { question: query, category, answer, evidence } of questions(group)) {
      const gold = evidence.filter(id => ids.has(id))
      if (!gold.length || gold.length !== evidence.length) continue
      const result = await search(query)
      const lexical = await candidates(lookup, query, "suggest")
      console.log(JSON.stringify({ query, kind: String(category), group, gold, answer: String(answer ?? ""), result, lexical }))
    }
    for (const { question: query } of questions(group + 1 === data.length ? 2 : group + 1)) {
      const result = await search(query)
      const lexical = await candidates(lookup, query, "suggest")
      console.log(JSON.stringify({ query, kind: "swapped", group, gold: [], answer: "", result, lexical }))
    }
  })
}
