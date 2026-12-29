import { calibrate, type Gate } from "./calibration"
import { createReranker, type Reranker } from "./rerank"

export type RecallPolicy = {
  continuous?: boolean
  gate?: Gate
  deduplicate?: boolean
  snippets?: boolean | "per-reference"
  rerank?: Reranker
}

export function recallPolicy(input: unknown, mode: unknown): RecallPolicy {
  if (input === undefined) return {}
  if (mode !== "hybrid-references" || !input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).some(k => !["weighting", "calibration", "context", "reranker", "snippets"].includes(k))) {
    throw Error("Use recallPolicy with hybrid-references and supported options only.")
  }
  const { weighting, calibration, context, reranker, snippets } = input as Record<string, unknown>
  if (weighting !== undefined && weighting !== "continuous") throw Error("Unknown recall weighting.")
  if (context !== undefined && context !== "deduplicate") throw Error("Unknown recall context policy.")
  if (snippets !== undefined && typeof snippets !== "boolean" && snippets !== "per-reference") {
    throw Error('Set recallPolicy.snippets to true, false or "per-reference".')
  }
  return {
    snippets: snippets ?? false,
    continuous: weighting === "continuous",
    gate: calibration === undefined ? undefined : calibrate(calibration),
    deduplicate: context === "deduplicate",
    rerank: createReranker(reranker),
  }
}
