import { createHash } from "node:crypto"
import type { Session } from "./capture"
import { dialogs } from "./earlier"
import { locomo } from "./locomo-data"

export type Span = { id: string; start: number; end: number }
export type Probe = {
  index: number; question: string; translation?: string; answer: string; category: string
  sources: string[]; spans: Span[]
}
export type Snapshot = {
  history: number; sessions: Session[]; probes: Probe[]
  speakers?: { user: string; assistant: string }
}

const files = {
  ru: "60d5d3c8f16f61282e5e0c71eae96a013575376b49add4fc6ef888b25dfd3e9e",
  en: "75e3eb236c916af3c906cd872a97a24141fc94c8a853912a0821ba4ca812010b",
  friends: "a98f24d4b04ac9f8d9468088febf304bd90eada134537277c1a425e31c0372bc",
}

async function pinned(path: string, key: keyof typeof files) {
  const bytes = await Bun.file(path).bytes()
  if (createHash("sha256").update(bytes).digest("hex") !== files[key]) throw Error(`Expected pinned ${key} file`)
  return JSON.parse(new TextDecoder().decode(bytes))
}

type Rumba = {
  dialogue_id: string
  conversation: Record<string, string | { dia_id: string; speaker: string; text: string }[]>
  qa: { question: string; question_date: string; category: string; answer: string; evidence: string[] }[]
}

// RUMBA supplies session IDs. A verbatim answer in one labeled message
// gives a smaller extractive subset. Never match across a turn boundary.
export function occurrences(sessions: Session[], answer: string) {
  if (!answer) throw Error("Empty reference")
  const needle = Buffer.from(answer)
  const spans: Span[] = []
  for (const { messages } of sessions) {
    for (const { id, text } of messages) {
      const bytes = Buffer.from(text)
      for (let i = bytes.indexOf(needle); i >= 0; i = bytes.indexOf(needle, i + 1)) {
        spans.push({ id, start: i, end: i + needle.length })
      }
    }
  }
  return spans
}

export function asOf(data: Rumba[], parallel: Rumba[]) {
  const result: Snapshot[] = []
  for (const [history, { conversation, qa, dialogue_id }] of data.entries()) {
    const other = parallel[history]
    if (other.dialogue_id !== dialogue_id || qa.length !== other.qa.length) throw Error("Unaligned histories")
    const dates: number[] = []
    const sessions: Session[] = []
    for (let i = 1; Array.isArray(conversation[`session_${i}`]); i++) {
      const id = `session_${i}`, turns = conversation[id]
      const key = `${id}_date_time`, time = Date.parse(String(conversation[key]))
      if (!Array.isArray(turns) || !Number.isFinite(time) || (i > 1 && time <= dates[i - 2]) ||
          conversation[key] !== other.conversation[key]) throw Error("Invalid chronology")
      dates.push(time)
      sessions.push({ id, title: "", messages: turns.map(t => ({
        id: t.dia_id, user: t.speaker === "user", text: t.text,
      })) })
    }
    const cutoffs = new Map<number, Probe[]>()
    for (const [index, q] of qa.entries()) {
      const alt = other.qa[index]
      if (q.category !== alt.category || q.question_date !== alt.question_date) throw Error("Unaligned question")
      if (JSON.stringify(q.evidence) !== JSON.stringify(alt.evidence)) continue
      const time = Date.parse(q.question_date)
      const n = dates.filter(d => d <= time).length
      const sources = q.evidence.map(s => `session_${s.slice(1)}`)
      const labeled = sessions.slice(0, n).filter(s => sources.includes(s.id))
      if (!sources.length || sources.length !== labeled.length) throw Error("Missing or future session")
      const probes = cutoffs.get(n) ?? []
      probes.push({ index, question: q.question, translation: alt.question, answer: q.answer, category: q.category,
        sources, spans: occurrences(labeled, q.answer) })
      cutoffs.set(n, probes)
    }
    for (const [n, probes] of cutoffs) result.push({ history, sessions: sessions.slice(0, n), probes })
  }
  return result
}

export async function rumba(ru: string, en: string, language: "ru" | "en") {
  const russian: Rumba[] = await pinned(ru, "ru"), english: Rumba[] = await pinned(en, "en")
  const result = language === "ru" ? asOf(russian, english) : asOf(english, russian)
  if (result.reduce((n, r) => n + r.probes.length, 0) !== 1542) throw Error("Unexpected aligned sample")
  return result
}

type Utterance = { uid: number; speakers: string[]; utterance: string }
type Annotation = { utterance_id: number; answer_text: string; inner_start: number; inner_end: number; is_speaker: boolean }
type Scene = { title: string; paragraphs: {
  "utterances:": Utterance[]; qas: { id: string; question: string; answers: Annotation[] }[]
}[] }

const prefix = (t: Utterance) => t.speakers.join(", ") + ": "

// The end token is inclusive. Speaker annotations point into the prefix.
export function annotation(t: Utterance, a: Annotation) {
  const i = a.is_speaker ? t.speakers.indexOf(a.answer_text) : a.inner_start
  const tokens = t.utterance.split(" ")
  const text = a.is_speaker ? t.speakers[i] : tokens.slice(i, a.inner_end + 1).join(" ")
  if (i < 0 || !text || t.uid !== a.utterance_id || text !== a.answer_text) throw Error("Mismatched answer span")
  const before = a.is_speaker ? t.speakers.slice(0, i).map(s => s + ", ").join("")
    : prefix(t) + tokens.slice(0, i).map(s => s + " ").join("")
  const start = Buffer.byteLength(before)
  return { start, end: start + Buffer.byteLength(text) }
}

export async function friends(path: string) {
  const { data }: { data: Scene[] } = await pinned(path, "friends")
  const episodes = new Map<string, Snapshot>()
  for (const { title, paragraphs: [p] } of data) {
    const key = title.split("_").slice(0, 2).join("_")
    const group: Snapshot = episodes.get(key) ?? { history: episodes.size, sessions: [], probes: [] }
    const turns = p["utterances:"]
    const messages = turns.map(t => ({ id: `${title}-${t.uid}`, user: true, text: prefix(t) + t.utterance }))
    group.sessions.push({ id: title, title: "", messages })
    for (const { question, id, answers } of p.qas) {
      group.probes.push({ index: group.probes.length, question, answer: answers[0].answer_text,
        category: id.endsWith("_Paraphrased") ? "paraphrase" : "original", sources: [title],
        spans: answers.map(a => ({ id: messages[a.utterance_id].id, ...annotation(turns[a.utterance_id], a) })) })
    }
    episodes.set(key, group)
  }
  return [...episodes.values()]
}

export async function dialogues(path: string): Promise<Snapshot[]> {
  const input = await locomo(path)
  return (await dialogs(path)).map(({ sessions, questions }, i) => {
    const history = i + 2
    const { conversation, qa } = input[history]
    const ids = new Map(sessions.flatMap(s => s.messages.map(m => [m.id, { source: s.id, size: Buffer.byteLength(m.text) }] as const)))
    const probes = qa.flatMap(({ category, question, evidence, answer }, index) => {
      if (category === 5 || !evidence.length || evidence.some(id => !ids.has(id))) return []
      const sources = [...new Set(evidence.map(id => ids.get(id)!.source))]
      const spans = evidence.map(id => ({ id, start: 0, end: ids.get(id)!.size }))
      return [{ index, question, category: String(category), answer: String(answer ?? ""), sources, spans }]
    })
    if (probes.length !== questions.length || probes.some((p, j) => p.question !== questions[j].question)) {
      throw Error("Changed LoCoMo split")
    }
    return { history, sessions, probes,
      speakers: { user: String(conversation.speaker_a), assistant: String(conversation.speaker_b) } }
  })
}
