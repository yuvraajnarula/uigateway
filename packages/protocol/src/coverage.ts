import type { Coverage } from "./schemas";

/**
 * Coverage in both directions: nothing the intent asked for is silently
 * dropped, and nothing the scaffold invented is unaccounted for.
 */
export function computeCoverage(intentElements: string[], scaffoldElements: string[]): Coverage {
  const intent = [...new Set(intentElements)].sort();
  const scaffold = [...new Set(scaffoldElements)].sort();
  const scaffoldSet = new Set(scaffold);
  const intentSet = new Set(intent);

  return {
    intent_elements: intent,
    scaffold_elements: scaffold,
    missing_in_scaffold: intent.filter((element) => !scaffoldSet.has(element)),
    extra_in_scaffold: scaffold.filter((element) => !intentSet.has(element)),
  };
}
