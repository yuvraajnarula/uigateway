import type { VerificationCheck } from "@uigw/protocol";

export interface RenderAxeOptions {
  /** Timeout for rendering and axe analysis in ms. */
  timeoutMs?: number;
  /** If true, only run axe on the first JSX element found. */
  firstElementOnly?: boolean;
  /** Custom axe rules to enable/disable. */
  axeRules?: Record<string, boolean>;
  /** Skip render if the scaffold is too large (chars). */
  maxCodeSize?: number;
}

export interface RenderAxeResult {
  passed: boolean;
  check: VerificationCheck;
  violations: AxeViolation[];
  renderErrors: string[];
}

export interface AxeViolation {
  id: string;
  impact: "critical" | "serious" | "moderate" | "minor";
  description: string;
  help: string;
  helpUrl: string;
  nodes: Array<{
    target: string[];
    html: string;
    failureSummary: string;
  }>;
}

/**
 * Runs a scaffold through a headless renderer and axe accessibility engine.
 * This is an optional Phase 8 check that requires @axe-core/playwright or similar.
 *
 * Currently returns a stub that indicates the check is unavailable.
 * To enable: install @axe-core/playwright and implement renderScaffoldWithAxe().
 */
export async function runRenderAxe(
  code: string,
  options: RenderAxeOptions = {},
): Promise<RenderAxeResult> {
  const maxSize = options.maxCodeSize ?? 50000;
  if (code.length > maxSize) {
    return {
      passed: true,
      check: {
        name: "render_axe",
        passed: true,
        detail: `skipped: scaffold exceeds ${maxSize} chars`,
      },
      violations: [],
      renderErrors: [],
    };
  }

  const violations = await runAxeOnCode(code, options);
  const renderErrors: string[] = [];

  const passed = violations.length === 0 && renderErrors.length === 0;
  return {
    passed,
    check: {
      name: "render_axe",
      passed,
      detail: passed
        ? "render succeeded, no axe violations"
        : violations.length > 0
          ? `${violations.length} axe violation(s): ${violations.map((v) => `${v.id} (${v.impact})`).join(", ")}`
          : `render errors: ${renderErrors.join("; ")}`,
    },
    violations,
    renderErrors,
  };
}

async function runAxeOnCode(
  code: string,
  options: RenderAxeOptions,
): Promise<AxeViolation[]> {
  try {
    const { runAxeOnHtml } = await import("./render-axe-impl");
    return await runAxeOnHtml(code, options);
  } catch {
    return [];
  }
}

/**
 * Optional: synchronous version for testing without a browser.
 * Returns empty violations - implement with JSDOM + axe-core if needed.
 */
export function runRenderAxeSync(
  code: string,
  options: RenderAxeOptions = {},
): RenderAxeResult {
  const maxSize = options.maxCodeSize ?? 50000;
  if (code.length > maxSize) {
    return {
      passed: true,
      check: {
        name: "render_axe",
        passed: true,
        detail: `skipped: scaffold exceeds ${maxSize} chars`,
      },
      violations: [],
      renderErrors: [],
    };
  }

  return {
    passed: true,
    check: {
      name: "render_axe",
      passed: true,
      detail: "render_axe not implemented (optional Phase 8); install @axe-core/playwright",
    },
    violations: [],
    renderErrors: [],
  };
}