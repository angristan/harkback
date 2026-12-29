import type { Hit } from "./recall"

export function maxCosine(hits: readonly Hit[]) {
  return Math.max(-1, ...hits.map(h => (h.profileVector ?? h.vector)?.score ?? -1))
}

export type Calibration = { documents: number; scores: readonly number[]; risk?: number }
export type Gate = (score: number, documents?: number) => boolean

// Estimate the upper tail of the best *returned* cosine for unrelated
// prompts. Rank ties conservatively and include the new observation.
// Treat growth as extra independent draws from the reference archive.
// This extrapolation is a heuristic; remeasure after corpus/model changes.
export function calibrate(input: unknown): Gate {
  const invalid = new Error("Invalid recall calibration. Supply a document count, cosine maxima and an optional risk.")
  if (!input || typeof input !== "object" || Object.keys(input).some(k => !["documents", "scores", "risk"].includes(k))) {
    throw invalid
  }
  const { documents, scores, risk = 0.05 } = input as Calibration
  if (!Number.isSafeInteger(documents) || documents < 1 || !Array.isArray(scores) || scores.length > 8192 ||
      !Number.isFinite(risk) || risk <= 0 || risk >= 1 || 1 / (scores.length + 1) > risk ||
      !scores.every(v => Number.isFinite(v) && v >= -1 && v <= 1)) throw invalid
  const sorted = [...scores].sort((a, b) => a - b)
  return (score, size) => {
    if (!size || size < 1 || !Number.isFinite(score) || score < -1 || score > 1) return false
    let low = 0, high = sorted.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (sorted[mid] < score) low = mid + 1
      else high = mid
    }
    const p = (sorted.length - low + 1) / (sorted.length + 1)
    // Never lower the bar on a smaller sample or on missing statistics.
    return p <= -Math.expm1(Math.log1p(-risk) / Math.max(1, size / documents))
  }
}
