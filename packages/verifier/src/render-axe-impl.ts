/**
 * Implementation of render + axe using JSDOM + axe-core.
 * This is an optional dependency - only loads if both packages are installed.
 */

// Minimal DOM types for when axe-core/jsdom are not installed
interface Document {
  documentElement: Element;
  createElement(tagName: string): Element;
  querySelectorAll(selectors: string): NodeListOf<Element>;
}

interface Window {
  document: Document;
  close(): void;
}

interface Element {
  tagName: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  querySelectorAll(selectors: string): NodeListOf<Element>;
}

interface NodeListOf<T> {
  length: number;
  item(index: number): T | null;
  [index: number]: T;
}

type AxeResults = {
  violations: AxeViolation[];
};

type AxeCore = {
  run: (context: Document, options?: unknown) => Promise<AxeResults>;
};

type JSDOMClass = {
  new (html: string, options?: unknown): {
    window: Window;
    close: () => void;
  };
};

let axeCoreLoaded = false;
let axeCore: unknown = null;
let jsdomLoaded = false;
let JSDOM: JSDOMClass | null = null;

async function loadDependencies(): Promise<boolean> {
  if (axeCoreLoaded && jsdomLoaded) return true;

  try {
    // @ts-ignore - optional dependency
    const axeModule = await import("axe-core");
    axeCore = axeModule.default ?? axeModule;
    axeCoreLoaded = true;
  } catch {
    axeCoreLoaded = false;
  }

  try {
    // @ts-ignore - optional dependency
    const jsdomModule = await import("jsdom");
    JSDOM = jsdomModule.JSDOM as unknown as JSDOMClass;
    jsdomLoaded = true;
  } catch {
    jsdomLoaded = false;
  }

  return axeCoreLoaded && jsdomLoaded;
}

interface AxeViolation {
  id: string;
  impact: "critical" | "serious" | "moderate" | "minor";
  description: string;
  help: string;
  helpUrl: string;
  nodes: Array<{
    target: string[];
    html: string;
    failureSummary?: string;
  }>;
}

export async function runAxeOnHtml(
  code: string,
  options: {
    timeoutMs?: number;
    firstElementOnly?: boolean;
    axeRules?: Record<string, boolean>;
  } = {},
): Promise<
  Array<{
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
  }>
> {
  const loaded = await loadDependencies();
  if (!loaded || !axeCore || !JSDOM) {
    return [];
  }

  const html = wrapInHtml(code);
  const dom = new JSDOM(html, {
    url: "http://localhost",
    contentType: "text/html",
    includeNodeLocations: true,
    runScripts: "outside-only",
    resources: "usable",
  });

  try {
    const window = dom.window;
    const document = window.document;

    const axeOptions = {
      runOnly: options.axeRules
        ? { type: "rule", values: Object.keys(options.axeRules) }
        : undefined,
      rules: options.axeRules
        ? Object.fromEntries(
            Object.entries(options.axeRules).map(([id, enabled]) => [id, { enabled }]),
          )
        : undefined,
    };

    // @ts-ignore - axeCore type is dynamic
    const results = await axeCore.run(document, axeOptions);
    return results.violations.map((v: AxeViolation) => ({
      id: v.id,
      impact: v.impact as "critical" | "serious" | "moderate" | "minor",
      description: v.description,
      help: v.help,
      helpUrl: v.helpUrl,
      nodes: v.nodes.map((node) => ({
        target: node.target,
        html: node.html,
        failureSummary: node.failureSummary ?? "",
      })),
    }));
  } finally {
    dom.window.close();
  }
}

function wrapInHtml(code: string): string {
  const jsx = extractJsx(code);
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Scaffold Test</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; padding: 16px; }
  </style>
</head>
<body>
  <div id="root">${jsx}</div>
</body>
</html>`;
}

function extractJsx(code: string): string {
  const exportMatch = code.match(/export\s+(?:default\s+)?(?:function\s+)?\w*\s*\([^)]*\)\s*{([\s\S]*?)}/);
  if (exportMatch) {
    return exportMatch[1].trim();
  }

  const returnMatch = code.match(/return\s*\(([\s\S]*?)\)\s*;?\s*}/);
  if (returnMatch) {
    return returnMatch[1].trim();
  }

  const jsxMatch = code.match(/(<[A-Z][\s\S]*>)/);
  if (jsxMatch) {
    return jsxMatch[1];
  }

  return `<div>${code}</div>`;
}