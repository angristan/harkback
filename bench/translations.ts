import { createHash } from "node:crypto"
import type { Question } from "./longmemeval"

// Keep the original histories, positions and labels. These three files use
// different row orders. The partial release includes unchanged controls.
type Translation = {
  id: string
  type: string
  question: string
  original?: string
  sessions?: string[]
}

export function alignTranslations(data: Question[], translations: Translation[], originalQuestions = false) {
  const source = new Map(data.map(row => [row.question_id, row]))
  if (source.size !== data.length) throw Error("Duplicate question ID")
  const selected = new Map<string, string>()
  for (const { id, type, question, original, sessions } of translations) {
    const row = source.get(id)
    if (!row || selected.has(id) || row.question_type !== type || !question.trim() ||
        (original !== undefined && original !== row.question) ||
        (sessions && JSON.stringify(sessions.toSorted()) !== JSON.stringify(row.answer_session_ids?.toSorted()))) {
      throw Error("Misaligned question translation")
    }
    selected.set(id, question)
  }
  return data.flatMap(row => {
    const question = selected.get(row.question_id)
    if (!question || question === row.question) return []
    return [originalQuestions ? row : { ...row, question }]
  })
}

export async function translatedQuestions(data: Question[], path: string, originalQuestions = false) {
  const bytes = await Bun.file(path).bytes()
  const hash = createHash("sha256").update(bytes).digest("hex")
  const chinese = hash === "1604a448eb3e58bf3d69009e710835d9822126ececa1c3052f6dc34ca0171fbe"
  const korean = hash === "8f9920653cf4d98961ba2ec436c8dca79648e0977844f5f54c653fcb3a15d0f3"
  const hebrew = hash === "316cdb7d880b3f7fd25ff2c072a832b8b39755e283b8ffbab85733c3f62118d4"
  if (!chinese && !korean && !hebrew) throw Error("Expected a pinned LongMemEval translation")
  const rows = new TextDecoder().decode(bytes).trimEnd().split("\n").map(line => {
    const row = JSON.parse(line)
    return chinese
      ? { id: row.questionId.replace(/_cn$/, ""), type: row.questionType, question: row.question }
      : { id: row.question_id, type: row.question_type, question: row.question,
        original: row.question_en, sessions: row.answer_session_ids }
  })
  const result = alignTranslations(data, rows, originalQuestions)
  if (result.length !== (hebrew ? 57 : 500)) throw Error("Incomplete question alignment")
  return result
}
