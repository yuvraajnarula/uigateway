import type { CompiledDesign } from "@uigw/design-md";
import type { KnowledgeBase } from "@uigw/kb";
import { packageRoot, type ParsedScaffold } from "./ast";

export interface LintViolation {
  rule: string;
  detail: string;
}

const PATTERN_TESTS: Record<string, { rule: string; test: RegExp; description: string }> = {
  gradient: {
    rule: "forbid_gradient",
    test: /\b(bg-gradient-|linear-gradient\(|radial-gradient\(|conic-gradient\()/i,
    description: "gradient usage is forbidden by the Design MD",
  },
  "inline-style": {
    rule: "forbid_inline_style",
    test: /\bstyle=\{\{/,
    description: "inline styles are forbidden by the Design MD",
  },
  "arbitrary-tailwind": {
    rule: "forbid_arbitrary_tailwind",
    test: /-\[[^\]]+\]/,
    description: "arbitrary Tailwind values are forbidden by the Design MD",
  },
  important: {
    rule: "forbid_important",
    test: /!important\b/,
    description: "!important is forbidden by the Design MD",
  },
  animation: {
    rule: "forbid_animation",
    test: /\banimate-|@keyframes\b|transition-all\b/,
    description: "animation is forbidden by the Design MD",
  },
  shadow: {
    rule: "forbid_shadow",
    test: /\bshadow(-|\b)/,
    description: "shadows are forbidden by the Design MD",
  },
};

/**
 * Lint rules compiled from the Design MD plus the dependency allowlist. Runs on
 * the generated code, not on the design intent.
 */
export function lintScaffold(input: {
  code: string;
  design: CompiledDesign;
  kb: KnowledgeBase;
  parsed: ParsedScaffold;
}): LintViolation[] {
  const violations: LintViolation[] = [];

  for (const entry of input.design.hard) {
    const constraint = entry.constraint;
    if (constraint.kind === "forbid_pattern") {
      const test = PATTERN_TESTS[constraint.pattern];
      if (test && test.test.test(input.code)) {
        violations.push({ rule: test.rule, detail: test.description });
      }
    }
    if (constraint.kind === "forbid_library") {
      const meta = input.kb.libraries[constraint.library];
      const packageName = meta?.package_name || constraint.library;
      for (const spec of input.parsed.imports) {
        if (spec.module === packageName || spec.module.startsWith(`${packageName}/`)) {
          violations.push({
            rule: "forbid_library",
            detail: `import of "${spec.module}" is forbidden by the Design MD (${constraint.library})`,
          });
        }
      }
    }
  }

  const allowlist = new Set(input.kb.packageAllowlist());
  for (const spec of input.parsed.imports) {
    const root = packageRoot(spec.module);
    if (root === null) continue;
    if (root === "react" || root === "react/jsx-runtime") continue;
    if (!allowlist.has(root)) {
      violations.push({
        rule: "dependency_allowlist",
        detail: `package "${root}" is not in the KB dependency allowlist`,
      });
    }
  }

  return dedupe(violations);
}

function dedupe(violations: LintViolation[]): LintViolation[] {
  const seen = new Set<string>();
  return violations.filter((violation) => {
    const key = `${violation.rule}|${violation.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
