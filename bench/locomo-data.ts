import { createHash } from "node:crypto"

type Turn = { dia_id: string; speaker: string; text: string }
type Question = { question: string; category: number; answer?: string | number; evidence: string[] }
type Conversation = { conversation: Record<string, Turn[] | string>; qa: Question[] }

export function utterances({ conversation }: Conversation) {
  const turns = new Map<string, string>()
  for (const session of Object.values(conversation)) {
    if (!Array.isArray(session)) continue
    for (const { dia_id, speaker, text } of session) {
      if (!/^D\d+:\d+$/.test(dia_id) || turns.has(dia_id)) throw Error("Invalid dialog ID")
      turns.set(dia_id, `${speaker}: ${text}`)
    }
  }
  return turns
}

/** Exact question repeats within a conversation share one sensitivity vote. */
export function firstQuestion(seen: Set<string>, question: string) {
  if (seen.has(question)) return false
  seen.add(question)
  return true
}

type Captured = { group: number; calibration: { documents: number; scores: readonly number[] } } |
  { group: number; query: string; kind: string; gold: string[]; answer: string }

// Check the ordered questions and annotations from the pinned split before
// sampling or removing repeats. This excludes all model-dependent values.
// A partial last conversation can still have every calibration header.
export function verifyCapture(rows: Captured[]) {
  if (rows.some(r => "calibration" in r &&
      r.calibration.scores.some(v => !Number.isFinite(v) || v <= -1 || v > 1))) {
    throw Error("Missing or invalid calibration maximum")
  }
  const labels = rows.map(r => "calibration" in r
    ? [r.group, r.calibration.documents, r.calibration.scores.length]
    : [r.group, r.query, r.kind, r.gold, r.answer])
  if (createHash("sha256").update(JSON.stringify(labels)).digest("hex") !==
      "bf9a1c63138f2cc50c748064bf9cf5a480c57a1ef836f3bbe319de4714cf29db") {
    throw Error("Incomplete or mismatched LoCoMo-10 capture")
  }
}

export async function locomo(path: string): Promise<Conversation[]> {
  const bytes = await Bun.file(path).bytes()
  const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
  if (blob !== "d95b872480b413d935821fdc3c84f8a8f5f29e73") throw Error("Expected the pinned LoCoMo-10 dataset")
  return JSON.parse(new TextDecoder().decode(bytes))
}
