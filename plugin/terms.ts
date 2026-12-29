import { Buffer } from "node:buffer"

/** Query evidence shared by the keyword and hybrid selectors. */
export type Corpus = {
  documents: number
  terms: readonly { term: string; documents: number }[]
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" })
const runs = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu

// Keep marks attached to their base letters. Segment inside uninterrupted
// runs too, so word boundaries need not be represented by whitespace.
export function words(text: string) {
  const tokens: string[] = []
  const normalized = text.normalize("NFC").toLowerCase()
  // Keep each numbered run intact even if ICU would split a code at
  // a script boundary. Segment the intervening prose in batches.
  function prose(value: string) {
    for (const { segment, isWordLike } of segmenter.segment(value)) {
      if (isWordLike) tokens.push(...segment.match(runs) ?? [])
    }
  }
  let start = 0
  for (const match of normalized.matchAll(runs)) {
    if (!numbered(match[0])) continue
    prose(normalized.slice(start, match.index))
    tokens.push(match[0])
    start = match.index + match[0].length
  }
  prose(normalized.slice(start))
  return tokens
}

export const numbered = (w: string) => /\p{N}/u.test(w)
export const letters = (w: string) => /\p{L}/u.test(w)
export const identifier = (w: string) => numbered(w) && letters(w)

export function topic(text: string) {
  const terms = [...new Set(words(text))]
  if (terms.length <= 32 && terms.some(letters)) return terms
}

// Tallyho indexes contiguous runs. Inserting ICU word boundaries here
// would make even an exact match impossible in some writing systems.
export function keywords(text: string) {
  const raw = text.toLowerCase()
  const normalized = raw.normalize("NFC")
  const variants = raw === normalized ? raw : raw + " " + normalized
  return [...new Set(variants.match(runs) ?? [])].join(" ")
}

export type Alias = { from: string[]; to: string[]; query: string }

export function aliases(option: unknown) {
  if (!Array.isArray(option) || option.length > 64) throw new Error("Invalid Harkback recallAliases.")
  const pairs = option.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error("Expected a pair of phrases.")
    return pair.map(phrase => {
      if (typeof phrase !== "string" || Buffer.byteLength(phrase) > 96 || !letters(phrase)) {
        throw new Error("Expected a nonempty phrase with letters.")
      }
      return { tokens: words(phrase), query: keywords(phrase) }
    })
  })
  return (query: string) => {
    const text = ` ${words(query).join(" ")} `
    const extra = new Map<string, Alias>()
    for (const [left, right] of pairs) {
      const first = text.includes(` ${left.tokens.join(" ")} `)
      const second = text.includes(` ${right.tokens.join(" ")} `)
      if (first === second) continue
      const [source, target] = first ? [left, right] : [right, left]
      const from = source.tokens, to = target.tokens
      if (from.length === 1 && text.trim() !== from[0]) continue
      extra.set(to.join(" "), { from, to, query: target.query })
      if (extra.size === 3) break
    }
    return [...extra.values()]
  }
}

export type Subject = {
  focus: string[]
  distinct: boolean
  numeric?: boolean
  covers?: (matched: string[]) => boolean
  coverage?: (matched: string[]) => number
}

function frequencies(corpus: Corpus) {
  // Statistics describe the runs actually indexed by Tallyho. Apply a
  // run's frequency to its ICU segments too. When a segment occurs in
  // several runs, keep the strongest evidence that it is common.
  const counts = new Map<string, number>()
  for (const { term, documents } of corpus.terms) {
    for (const w of words(term)) counts.set(w, Math.max(documents, counts.get(w) ?? 0))
  }
  return counts
}

// Smoothed IDF on live passage documents. The midpoint between a ubiquitous
// term and one seen once is the geometric mean of their document counts.
// A missing statistic (e.g. different tokenizer boundaries) is not evidence
// that a word is rare. Retain it as a constraint, never as a rarity boost.
export function subject(terms: string[], extra: Alias[], corpus?: Corpus): Subject {
  if (!corpus?.documents) return { focus: terms, distinct: false }
  const counts = frequencies(corpus)
  const n = corpus.documents
  const idf = (count: number) => Math.log((n + 1) / (count + 1))
  const midpoint = idf(1) / 2
  const weights = new Map<string, number>()
  let distinct = false
  // A distinctive number still needs a subject. If all surrounding words
  // are common, keep the least frequent ones as constraints.
  const subjects = terms.filter(w => letters(w) && !numbered(w))
  const least = Math.min(...subjects.map(w => counts.get(w) ?? 0))
  const numeric = subjects.length > 0 && idf(least) < midpoint && !terms.some(identifier) && terms.some(w => {
    const count = counts.get(w)
    return numbered(w) && count !== undefined && count > 0 && idf(count) >= midpoint
  })
  const focus = terms.filter(w => {
    const count = counts.get(w)
    if (count === undefined) return true
    const alternatives = extra.filter(a => a.from.includes(w))
    const required = numbered(w) || alternatives.length > 0 || (numeric && count === least)
    if (!required && idf(count) < midpoint) return false
    // An alternate phrase can be common even when its source is absent.
    // Its rarest token bounds the frequency of the whole phrase.
    let frequency = count
    for (const { to } of alternatives) {
      frequency = Math.max(frequency, Math.min(...to.map(t => counts.get(t) ?? n)))
    }
    // Unseen vocabulary can help an encoder, but contributes no evidence
    // for or against a passage in this index.
    const weight = frequency ? idf(frequency) : 0
    if (count > 0 && weight > 0 && weight >= midpoint) distinct = true
    weights.set(w, weight * weight)
    return true
  })
  // Match at least half the observed terms. A missing term must not
  // outweigh all the matched ones combined (squared TF-IDF weights).
  const observed = [...weights.values()].filter(weight => weight > 0)
  const peak = Math.max(0, ...observed)
  const covers = (matched: string[]) => {
    if (focus.some(w => !weights.has(w) && !matched.includes(w))) return false
    const evidence = matched.map(w => weights.get(w) ?? 0).filter(weight => weight > 0)
    return evidence.length * 2 >= observed.length && evidence.reduce((sum, w) => sum + w, 0) >= peak
  }
  return { focus, covers, distinct, numeric }
}

// Hybrid-only experiment. Give every observed term a continuous vote.
// A common term can support a rare one, but a pile of ubiquitous terms
// should not create a subject. Test the RMS information of the query,
// not a cutoff that moves with the size of the archive.
export function continuousSubject(terms: string[], corpus?: Corpus): Subject {
  if (!corpus?.documents) return { focus: terms, distinct: false }
  const counts = frequencies(corpus)
  const weights = new Map<string, number>()
  let total = 0
  for (const w of terms) {
    const df = counts.get(w)
    if (!df) continue
    const weight = Math.log((corpus.documents + 1) / (df + 1)) ** 2
    weights.set(w, weight)
    total += weight
  }
  const distinct = total > 0 && total >= weights.size * Math.LN2 ** 2
  const focus = distinct || terms.some(identifier) || !weights.size ? terms : []
  const coverage = (matched: string[]) => total
    ? matched.reduce((sum, w) => sum + (weights.get(w) ?? 0), 0) / total
    : 0
  const missing = focus.filter(w => !counts.has(w))
  const numeric = terms.some(numbered) && !terms.some(identifier)
  // A rare number can carry nearly all the weight. Require a word that
  // identifies its subject too, even if the whole subject is common.
  const subjects = numeric ? focus.filter(w => letters(w) && !numbered(w)) : []
  const least = Math.min(...subjects.map(w => counts.get(w) ?? 0))
  const covers = (matched: string[]) => missing.every(w => matched.includes(w)) && coverage(matched) >= 0.5 &&
    (!numeric || subjects.some(w => (counts.get(w) ?? 0) === least && matched.includes(w)))
  return { focus, distinct, covers, coverage, numeric }
}
