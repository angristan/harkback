import { candidates, opencode, withIndex } from "./capture"
import { suggest } from "./compare"
import { cases, fictionalSessions } from "./selector"
import probes from "./languages.json"
import translated from "./translated.json"
import { LookupError } from "../plugin/lookup"
import type { Hit } from "../plugin/recall"

// Match the same target across translations. The index receives the original
// English and French conversations only. The sourceLanguage control repeats
// the same 20 intents in the chat's language. No language codes reach the plugin.
export function languageCases() {
  const labels = new Map(translated.queries.map(q => [q.source, q]))
  return probes.flatMap(({ source, kind, cross, ...queries }) => {
    const target = source ? labels.get(source) : undefined
    if (source ? !target : !cross || (kind !== "absent" && kind !== "unrelated")) throw Error("Invalid translation")
    return Object.entries({ cross: target?.text ?? cross!, ...queries }).map(([language, query]) => ({
      language, query, source: source ?? "", answer: target?.answer ?? "", kind: kind ?? "translated",
    }))
  })
}

export function developmentCases() {
  const controls = cases().filter(q => q.source && q.kind !== "translated")
    .map(q => ({ ...q, language: q.kind === "identifier" ? "identifiers" : "otherControls" }))
  return [...languageCases(), ...controls]
}

type Text = { text: string }
type ManualHit = {
  source: string
  passage: Text
  other_passage?: Text
  second_match?: { passage: Text }
  before?: Text[]
  after?: Text[]
  earlier_user?: Text
}

// Inspect the same first source. A marker from a different conversation
// cannot rescue a miss, even when the answer is a common word or code.
export function hasMarker(hit: ManualHit | undefined, source: string, answer: string) {
  if (!hit || hit.source !== source || !answer) return false
  return [hit.passage, hit.other_passage, hit.earlier_user, hit.second_match?.passage,
    ...(hit.before ?? []), ...(hit.after ?? [])].some(p => p?.text.includes(answer))
}

if (import.meta.main) {
  const [binary, encoder, weights] = Bun.argv.slice(2)
  if (Bun.argv.length < 4 || Bun.argv.length > 5) throw Error("Usage: bun bench/languages.ts /path/to/harkback ENCODER [L:V]")
  const sessions = fictionalSessions()
  const totals: Record<string, Record<string, number>> = {}
  await withIndex(binary, encoder, dir => ({ ...opencode(dir, sessions), weights }), async lookup => {
    for (const { language, ...label } of developmentCases()) {
      const row = totals[language] ??= {}
      const add = (name: string, value: boolean) => { row[name] = (row[name] ?? 0) + Number(value) }
      const { source, query, answer, kind } = label
      add(kind, true)
      if (source) {
        for (const command of ["find", "find-hybrid"] as const) {
          let hits: ManualHit[]
          try {
            hits = (await lookup(command, [query])).hits
          } catch (error) {
            if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
            add(`${command}/rejected`, true)
            hits = []
          }
          add(`${command}/first`, hits[0]?.source === source)
          add(`${command}/top5`, hits.some(h => h.source === source))
          const first = hits[0]
          add(`${command}/answer`, first?.source === source &&
            [first.passage, first.other_passage].some(p => p?.text.includes(answer)))
          const shown = hasMarker(first, source, answer)
          add(`${command}/shown`, shown)
          // As in the original replay, measure additional coverage only
          // where the first source was correct but the marker was absent.
          let expanded: ManualHit | undefined
          if (first?.source === source && !shown) {
            const verb = command === "find" ? "explore-all" : "explore-hybrid"
            expanded = (await lookup(verb, [query])).hits[0]
            if (expanded?.source !== source) throw Error("Exploration changed the leading source")
          }
          add(`${command}/explored`, !!expanded)
          add(`${command}/extra`, hasMarker(expanded, source, answer))
        }
      }
      const result = await candidates(lookup, query)
      if (result.corpus?.documents !== 68) throw Error("Incomplete index")
      if (source) {
        const leader = result.hits.find((h: Hit) => (h.profileVector ?? h.vector)?.rank === 1)
        add("suggest/hasVectorLeader", !!leader)
        add("suggest/leaderCorrect", leader?.source === source)
      }
      for (const continuous of [false, true]) {
        const name = continuous ? "continuous" : "default"
        const docs = await suggest({ ...label, result }, { continuous })
        if (source) {
          add(`${name}/hit`, docs.some(d => d.source === source))
          add(`${name}/answer`, docs.some(d => d.source === source && d.text.includes(answer)))
          add(`${name}/wrong`, docs.some(d => d.source !== source))
        } else add(`${name}/${kind}`, docs.length > 0)
      }
    }
  })
  console.log(JSON.stringify(totals, null, 2))
}
