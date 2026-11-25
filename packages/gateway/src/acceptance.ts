import type {
  AcceptanceCriterion,
  AcceptanceReport,
  GatewayResult,
  Handoff,
} from "@uigw/protocol";

/** Typed acceptance predicates, re-evaluated by the caller on receipt. */
export function evaluateAcceptance(
  result: GatewayResult,
  criteria: AcceptanceCriterion[],
): AcceptanceReport {
  const checks = criteria.map((criterion) => evaluateCriterion(result, criterion));
  return { checks, passed: checks.every((check) => check.passed) };
}

function evaluateCriterion(
  result: GatewayResult,
  criterion: AcceptanceCriterion,
): { criterion: string; passed: boolean; detail: string } {
  switch (criterion.type) {
    case "all_intents_mapped": {
      const unmapped = result.intents.filter((intent) => intent.status !== "mapped");
      return {
        criterion: "all_intents_mapped",
        passed: result.intents.length > 0 && unmapped.length === 0,
        detail:
          unmapped.length === 0
            ? `all ${result.intents.length} intent(s) are mapped`
            : `${unmapped.length} intent(s) are not mapped: ${unmapped.map((intent) => intent.intent_id).join(", ")}`,
      };
    }
    case "scaffolds_compile": {
      const mapped = result.intents.filter((intent) => intent.status === "mapped");
      const notCompiled = mapped.filter((intent) => intent.verification?.compiled !== true);
      return {
        criterion: "scaffolds_compile",
        passed: mapped.length > 0 && notCompiled.length === 0,
        detail:
          notCompiled.length === 0
            ? `all ${mapped.length} mapped scaffold(s) type-check`
            : `compile not confirmed for: ${notCompiled.map((intent) => intent.intent_id).join(", ")}`,
      };
    }
    case "max_new_dependencies": {
      const packages = new Set(
        result.dependency_changes.filter((change) => change.action === "add").map((change) => change.package),
      );
      return {
        criterion: "max_new_dependencies",
        passed: packages.size <= criterion.value,
        detail: `${packages.size} new dependency package(s), limit ${criterion.value}`,
      };
    }
    case "no_forbidden_patterns": {
      const offenders: string[] = [];
      for (const pattern of criterion.patterns) {
        let regex: RegExp;
        try {
          regex = new RegExp(pattern, "i");
        } catch {
          offenders.push(`invalid pattern "${pattern}"`);
          continue;
        }
        for (const intent of result.intents) {
          if (intent.scaffold && regex.test(intent.scaffold)) {
            offenders.push(`intent ${intent.intent_id} matches ${pattern}`);
          }
        }
      }
      return {
        criterion: "no_forbidden_patterns",
        passed: offenders.length === 0,
        detail: offenders.length === 0 ? "no forbidden patterns in scaffolds" : offenders.join("; "),
      };
    }
  }
}

export function defaultAcceptanceCriteria(handoff: Handoff): AcceptanceCriterion[] {
  const criteria: AcceptanceCriterion[] = [{ type: "all_intents_mapped" }];
  if (handoff.intents.length > 0) criteria.push({ type: "scaffolds_compile" });
  return criteria;
}
