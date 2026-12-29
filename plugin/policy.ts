import { calibrate, type Gate } from "./calibration"
import { createReranker, type Reranker } from "./rerank"

export type RecallPolicy = {
  continuous?: boolean
  gate?: Gate
  deduplicate?: boolean
  snippets?: boolean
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
  if (snippets !== undefined && typeof snippets !== "boolean") throw Error("Set recallPolicy.snippets to true or false.")
  return {
    snippets: snippets === true,
    continuous: weighting === "continuous",
    gate: calibration === undefined ? undefined : calibrate(calibration),
    deduplicate: context === "deduplicate",
    rerank: createReranker(reranker),
  }
}
