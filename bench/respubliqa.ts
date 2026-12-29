import { createHash } from "node:crypto"
import { parseArgs } from "node:util"
import { notes, withIndex } from "./capture"
import { collect, summarize, totals } from "./transfer"

// Only these byte-pinned releases have this layout. The selected text
// is flat, without XML entities. Check against a separate XML parser.
const expected = {
  2009: "c42bcc29facd95d733accdb82fa92f5a4792773695064f38fa8667c7f2df90f1",
  2010: "05a9314544d14fb7b7031681874b811a7f8adddce7f7163d1cb705e0e3cf886a",
}
const digest = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex")

function* records(xml: string) {
  for (const [, block] of xml.matchAll(/<q cnt="\d+"[^>]*>([\s\S]*?)<\/q>/g)) {
    const languages = new Map<string, string>()
    for (const [, lang, body] of block.matchAll(/<language val="([A-Z]{2})"[^>]*>([\s\S]*?)<\/language>/g)) {
      if (languages.has(lang)) throw Error("Duplicate language")
      languages.set(lang, body)
    }
    const field = (lang: string, tag: string) => {
      const match = languages.get(lang)?.match(new RegExp(`<${tag}\\b[^>]*>([^<&]+)</${tag}>`))
      return match?.[1].trim().replaceAll("%quot%", '"')
    }
    yield { languages: [...languages.keys()].sort(), field }
  }
}

export function passages(xml: string, year: keyof typeof expected) {
  const rows = []
  for (const { field } of records(xml)) {
    const text = field("FR", year === 2009 ? "answer_string" : "paragraph_string")
    // In 2009 only the original language has an embedded gold paragraph.
    // One damaged field consists of a broken quote placeholder.
    if (year === 2009 && (!text || text === "%quot")) continue
    const query = field("EN", "question"), local = field("FR", "question")
    const answer = year === 2010 ? field("FR", "exact_answer_string") : ""
    if (!text || !query || !local || answer === undefined || (year === 2010 && (!answer || !text.includes(answer)))) {
      throw Error("Incomplete ResPubliQA question")
    }
    rows.push({ text, query, local, answer })
  }
  return rows
}

async function load(path: string, year: keyof typeof expected) {
  const bytes = await Bun.file(path).bytes()
  if (digest(bytes) !== expected[year]) throw Error(`Expected ResPubliQA ${year} gold standard XML`)
  return new TextDecoder().decode(bytes)
}

export async function corpus(older: string, newer: string) {
  const texts = new Map<string, string>()
  const labels: string[][] = []
  const sets = []
  for (const [year, path] of [[2009, older], [2010, newer]] as const) {
    const rows = passages(await load(path, year), year)
    const probes = rows.flatMap(({ text, query, local, answer }) => {
      const source = texts.get(text) ?? String(texts.size)
      texts.set(text, source)
      labels.push([source, query, local, answer])
      return [{ source, answer, query, group: "translated" }, { source, answer, query: local, group: "local" }]
    })
    sets.push({ year, probes })
  }
  // Verified separately with a full XML parser. This checks every selected
  // question, answer and normalized paragraph, including duplicate mappings.
  if (digest(JSON.stringify([[...texts.keys()], labels])) !==
      "71842734d31fae882ef2defda809f678271a0e5788e9bf6ffc9eef2fc4ba552f") {
    throw Error("ResPubliQA alignment changed")
  }
  return { documents: Array.from(texts, ([text, id]): [string, string] => [id, text]), sets }
}

// The 2009 file supplies exactly one original paragraph per question.
// Keep all originals in one index. Only the scorer sees the language.
export function originals(xml: string) {
  const rows = []
  const paragraphs = new Set<string>()
  for (const { languages, field } of records(xml)) {
    const sources = languages.filter(lang => field(lang, "answer_string"))
    if (sources.length !== 1) throw Error("Expected one original paragraph")
    const language = sources[0], text = field(language, "answer_string")!
    if (text === "%quot") continue
    if (paragraphs.has(text)) throw Error("Duplicate original paragraph")
    paragraphs.add(text)
    const questions = languages.map((lang): [string, string] => {
      const question = field(lang, "question")
      if (!question) throw Error("Missing translation")
      return [lang, question]
    })
    rows.push({ language, text, questions })
  }
  return rows
}

type Results = Awaited<ReturnType<typeof collect>>

function questionLanguages(rows: Results) {
  return Object.keys(rows).filter(k => k.endsWith("/find-hybrid")).map(k => k.split("/")[0])
}

// Simulate one translation from the languages of the returned paragraphs.
// Choose the language before consulting the target or any other ranking.
// Each question already has a supplied translation in every source language.
export function retries(languages: string[], orders: Record<string, string[][]>, current: Results) {
  const counts = () => ({
    n: 0, initialRejected: 0, attempts: 0, retryRejected: 0, onMiss: 0, correctOnMiss: 0,
    gains: 0, gainsInSource: 0, losses: 0, uniformGains: 0, uniformLosses: 0,
  })
  const policies = () => ({ first: counts(), majority: counts() })
  const result = { translated: policies(), local: policies() }
  const codes = questionLanguages(current)
  if (!codes.length || codes.length !== Object.keys(orders).length ||
      codes.some(code => orders[code]?.length !== languages.length ||
        current[`${code}/find-hybrid`].length !== languages.length)) throw Error("Unpaired rankings")
  const sources = new Map(languages.map((lang, i) => [String(i), lang]))
  for (const [code, pages] of Object.entries(orders)) {
    const alternatives = [...new Set(languages)].filter(lang => lang !== code)
    for (const [i, ids] of pages.entries()) {
      const page = ids.map(id => sources.get(id))
      const original = current[`${code}/find-hybrid`][i]
      if (page.length !== (original.rejected ? 0 : Math.min(languages.length, 5)) ||
          new Set(ids).size !== ids.length || page.some(lang => !lang)) throw Error("Invalid retry page")
      const majority = page.find(lang => page.filter(other => other === lang).length > page.length / 2)
      const group = languages[i] === code ? result.local : result.translated
      for (const [totals, chosen] of [[group.first, page[0]], [group.majority, majority]] as const) {
        totals.n++
        totals.initialRejected += original.rejected
        if (!chosen || chosen === code) continue
        const score = (lang: string) => {
          const row = current[`${lang}/find-hybrid`]?.[i]
          if (!row) throw Error("Missing aligned retry")
          return row
        }
        const retry = score(chosen)
        totals.attempts++
        totals.onMiss += 1 - original.top5
        totals.correctOnMiss += Number(!original.top5 && chosen === languages[i])
        totals.gains += Number(retry.top5 > original.top5)
        totals.gainsInSource += Number(retry.top5 > original.top5 && chosen === languages[i])
        totals.losses += Number(retry.top5 < original.top5)
        totals.retryRejected += retry.rejected
        // Same attempts, but choose uniformly among other languages
        // present in the collection. Average all options without sampling.
        const hits = alternatives.reduce((n, lang) => n + score(lang).top5, 0)
        if (original.top5) totals.uniformLosses += 1 - hits / alternatives.length
        else totals.uniformGains += hits / alternatives.length
      }
    }
  }
  return result
}

// Each column contains all questions in file order. Reuse the local
// result once per comparison and exclude it from the translated arm.
export function mixedScores(languages: string[], current: Results, baseline?: Results) {
  const commands = ["find-hybrid", "explore-hybrid"]
  const codes = questionLanguages(current)
  const select = (rows: Results, code?: string) => {
    const result: Results = {}
    for (const command of commands) {
      const question = (lang: string, i: number) => {
        const group = rows[`${lang}/${command}`]
        if (group?.length !== languages.length) throw Error("Unpaired questions")
        return group[i]
      }
      const local: Results[string] = []
      result[`local/${command}`] = local
      for (const [i, lang] of languages.entries()) {
        if (lang === code) continue
        local.push(question(lang, i))
        if (code) (result[`translated/${command}`] ??= []).push(question(code, i))
      }
    }
    return result
  }
  return {
    local: { current: totals(select(current)), baseline: baseline && totals(select(baseline)) },
    scores: Object.fromEntries(codes.map(code =>
      [code, summarize(select(current, code), baseline && select(baseline, code))])),
  }
}

export async function mixed(path: string) {
  const rows = originals(await load(path, 2009))
  if (digest(JSON.stringify(rows.map(r => [r.language, r.text, r.questions]))) !==
      "c6fa702b4c0cb8b22887f8e85d6c18667e1e5522cc515342edf8ef55165ea29e") {
    throw Error("ResPubliQA originals changed")
  }
  const documents = rows.map((r, i): [string, string] => [String(i), r.text])
  const probes = rows.flatMap((r, i) => r.questions.map(([group, query]) => ({
    source: String(i), group, query, answer: "",
  })))
  return { documents, sets: [{ year: 2009, probes }], languages: rows.map(r => r.language) }
}

if (import.meta.main) {
  const { positionals, values: { baseline, mixed: pooled } } = parseArgs({
    args: Bun.argv.slice(2), allowPositionals: true, options: { baseline: { type: "string" }, mixed: { type: "boolean" } },
  })
  const [binary, encoder, older, newer] = positionals
  const weights = positionals[pooled ? 3 : 4]
  if (!binary || !encoder || !older || (!pooled && !newer) || positionals.length > (pooled ? 4 : 5) || baseline === "") {
    throw Error("Usage: bun bench/respubliqa.ts /path/to/harkback ENCODER GOLD2009.xml (GOLD2010.xml | --mixed) [L:V] [--baseline CLI]")
  }
  const data = pooled ? await mixed(older) : await corpus(older, newer)
  const { documents, sets } = data
  const runs: Record<number, Results[]> = {}
  const orders: Record<string, string[][]> = {}
  const observe = (group: string, ids: string[]) => { (orders[group] ??= []).push(ids) }
  let source: ReturnType<typeof notes> | undefined
  await withIndex(step => step ? baseline! : binary, encoder, root => {
    source ??= notes(root, documents)
    return { ...source, weights }
  }, async (lookup, step) => {
    for (const { year, probes } of sets) {
      const results = runs[year] ??= []
      results.push(await collect(lookup, { sessions: [], probes }, pooled && !step ? observe : undefined))
    }
  }, baseline ? 2 : 1)
  const report = "languages" in data
    ? {
      ...mixedScores(data.languages, runs[2009][0], runs[2009][1]),
      retries: retries(data.languages, orders, runs[2009][0]),
    }
    : { scores: Object.fromEntries(sets.map(({ year }) => [year, summarize(runs[year][0], runs[year][1])])) }
  console.log(JSON.stringify({ documents: documents.length, ...report }, null, 2))
}
