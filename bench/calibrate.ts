import { createLookup } from "../plugin/lookup"
import { calibrate, maxCosine } from "../plugin/calibration"

// One unrelated, non-sensitive prompt per line. Only maxima and archive
// size go to stdout. Never bootstrap from successful or unlabeled searches.
const [socket, path, level] = Bun.argv.slice(2)
if (!socket || !path) throw Error("Usage: bun bench/calibrate.ts /absolute/hybrid.sock negatives.txt [risk]")
const lookup = createLookup({ socket })
const risk = level === undefined ? 0.05 : Number(level)
const prompts = (await Bun.file(path).text()).split(/\r?\n/).map(s => s.trim()).filter(Boolean)
if (new Set(prompts).size !== prompts.length || prompts.some(s => s.includes("\0") || Buffer.byteLength(s) > 1024)) {
  throw Error("Use unique, single-line prompts up to 1024 bytes each")
}
calibrate({ documents: 1, scores: prompts.map(() => 0), risk })
const scores: number[] = []
let documents: number | undefined
for (const prompt of prompts) {
  const result = await lookup("suggest-hybrid", [prompt], undefined, performance.now() + 1000)
  const size = result.corpus?.documents
  if (!size || (documents !== undefined && size !== documents) || maxCosine(result.hits) === -1) {
    throw Error("Expected a stable archive with counts and vector candidates")
  }
  documents = size
  scores.push(maxCosine(result.hits))
}
const calibration = { documents, risk, scores }
calibrate(calibration)
console.log(JSON.stringify(calibration))
