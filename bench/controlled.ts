import { Database } from "bun:sqlite"
import { opencode, withIndex, type Lookup } from "./capture"
import { LookupError } from "../plugin/lookup"

// Unlike the literal-term ranker, the manual command parses the original
// question, can reject syntax and only returns the first five sources.
export async function firstPage(lookup: Lookup, question: string, ids: Set<string>) {
  let hits
  try {
    hits = (await lookup("find-hybrid", [question])).hits
  } catch (error) {
    if (!(error instanceof LookupError) || error.code !== "invalid_query") throw error
    return []
  }
  const order: string[] = hits.map((h: { source: string }) => h.source)
  if (!ids.size || order.length !== Math.min(ids.size, 5) || new Set(order).size !== order.length ||
      order.some(id => !ids.has(id))) throw Error("Incomplete manual ranking")
  return order.map(Number)
}

export async function manualSearch(binary: string, encoder: string, documents: string[], question: string) {
  const sessions = documents.flatMap((text, i) => text.trim() ? [{
    id: String(i), title: "", messages: [{ id: `${i}-0`, user: true, text }],
  }] : [])
  const ids = new Set(sessions.map(s => s.id))
  const orders: number[][] = []
  let source: ReturnType<typeof opencode> | undefined
  await withIndex(binary, encoder, (root, i) => {
    source ??= opencode(root, sessions)
    return { ...source, weights: i === 0 ? "1:1" : "1:8" }
  }, async lookup => {
    orders.push(await firstPage(lookup, question, ids))
  }, 2)
  if (!!orders[0].length !== !!orders[1].length) throw Error("Inconsistent query rejection")
  return { manualBalanced: orders[0], manual: orders[1] }
}

// Controlled ICM v2 comparison. Use only the shared text and vector order:
// no dates, IDs in the index, topics, other metadata or temporal votes.
// https://github.com/rtk-ai/icm/blob/b49db9b9bac40e684d12362f17a752c6b2f90330/crates/icm-store/src/store/rows.rs#L145-L206
export function ftsQuery(question: string) {
  const bytes = Buffer.from(question)
  let end = Math.min(10_000, bytes.length)
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--
  return bytes.toString("utf8", 0, end).replace(/[-*"(){}:^+~\\]/gu, " ")
    .split(/\p{White_Space}+/u).filter(Boolean).slice(0, 100).map(s => `"${s}"`).join(" OR ")
}

// https://github.com/rtk-ai/icm/blob/b49db9b9bac40e684d12362f17a752c6b2f90330/crates/icm-core/src/fusion.rs#L73-L152
// Both lists contain unique positions. Score ties use the best individual
// rank and then the string ID, as in the two input lists.
function fuse(fts: number[], vector: number[]) {
  const lexical = new Map(fts.map((id, i) => [id, i + 1]))
  const maximum = (fts.length ? 2 : 1) / 61
  return vector.map((id, i) => {
    const rank = lexical.get(id) ?? Infinity
    const raw = 1 / (61 + i) + 1 / (60 + rank)
    return { id, score: Math.fround(raw / maximum), best: Math.min(rank, i + 1) }
  }).sort((a, b) => b.score - a.score || a.best - b.best ||
    (String(a.id) < String(b.id) ? -1 : Number(a.id !== b.id))).map(r => r.id)
}

export function controlled(documents: string[], question: string, vector: number[], whole?: number[]) {
  // The ten-result reference search has a 100-document candidate pool.
  // A truncated vector list could hide a high-scoring joint match.
  const count = documents.filter(d => d.trim()).length
  for (const order of whole ? [vector, whole] : [vector]) {
    if (!count || count > 100 || order.length !== count || new Set(order).size !== count ||
        order.some(id => !Number.isSafeInteger(id) || !documents[id]?.trim())) throw Error("Incomplete session ranking")
  }
  const db = new Database(":memory:")
  try {
    db.run("CREATE VIRTUAL TABLE sessions USING fts5(body)")
    const insert = db.prepare("INSERT INTO sessions(rowid, body) VALUES (?, ?)")
    for (const [i, text] of documents.entries()) if (text.trim()) insert.run(i, text)
    const query = ftsQuery(question)
    let fts: number[] = []
    if (query) {
      try {
        fts = db.query("SELECT rowid FROM sessions WHERE sessions MATCH ? ORDER BY rank, CAST(rowid AS TEXT)")
          .values(query).map(row => Number(row[0]))
      } catch (error) {
        // The reference treats only FTS5 syntax errors as an empty arm.
        if (!(error instanceof Error && error.message.includes("fts5: syntax error"))) throw error
      }
    }
    return { fts, icmStyle: fuse(fts, vector), ...whole && { icmWhole: fuse(fts, whole) } }
  } finally {
    db.close()
  }
}
