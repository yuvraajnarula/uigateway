import ts from "typescript";

export interface ParsedImport {
  module: string;
  names: string[];
  default?: string;
}

export type AttributeKind = "string" | "number" | "boolean" | "expression" | "shorthand";

export interface ParsedAttribute {
  name: string;
  value: string | number | boolean | null;
  kind: AttributeKind;
  expression?: string;
}

export interface ParsedJsxNode {
  tag: string;
  attributes: ParsedAttribute[];
  child_count: number;
  /** Literal text inside the element, used for accessible-name checks. */
  text_content: string;
}

export interface ParsedScaffold {
  ok: boolean;
  syntax_errors: string[];
  imports: ParsedImport[];
  jsx: ParsedJsxNode[];
  imported_components: string[];
  data_elements: string[];
  export_count: number;
}

const HTML_TAGS = new Set([
  "a","article","aside","b","blockquote","br","button","caption","code","dd","details","div","dl","dt","em",
  "fieldset","figcaption","figure","footer","form","h1","h2","h3","h4","h5","h6","header","hr","i","img",
  "input","label","legend","li","main","nav","ol","option","p","pre","section","select","small","span",
  "strong","summary","table","tbody","td","textarea","tfoot","th","thead","tr","ul","svg","path","circle",
]);

export function isHtmlTag(tag: string): boolean {
  return HTML_TAGS.has(tag.toLowerCase());
}

export function parseScaffold(code: string): ParsedScaffold {
  const source = ts.createSourceFile("scaffold.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const diagnostics = (
    source as unknown as { parseDiagnostics?: ts.DiagnosticWithLocation[] }
  ).parseDiagnostics ?? [];
  const syntaxErrors = diagnostics.map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
  );

  const imports: ParsedImport[] = [];
  const jsx: ParsedJsxNode[] = [];
  const dataElements: string[] = [];
  const importedComponents: string[] = [];
  let exportCount = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec: ParsedImport = { module: node.moduleSpecifier.text, names: [] };
      const clause = node.importClause;
      if (clause?.name) {
        spec.default = clause.name.text;
        importedComponents.push(clause.name.text);
      }
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) {
          spec.names.push((element.propertyName ?? element.name).text);
          importedComponents.push(element.name.text);
        }
      }
      imports.push(spec);
    }

    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isVariableStatement(node) ||
        ts.isClassDeclaration(node)) &&
      hasExportModifier(node)
    ) {
      exportCount += 1;
    }

    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const attributes = parseAttributes(opening.attributes, source);
      jsx.push({
        tag: opening.tagName.getText(source),
        attributes,
        child_count: ts.isJsxElement(node) ? node.children.length : 0,
        text_content: ts.isJsxElement(node) ? jsxText(node, source) : "",
      });
      for (const attribute of attributes) {
        if (attribute.name === "data-element" && typeof attribute.value === "string") {
          dataElements.push(attribute.value);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return {
    ok: syntaxErrors.length === 0,
    syntax_errors: syntaxErrors,
    imports,
    jsx,
    imported_components: [...new Set(importedComponents)],
    data_elements: [...new Set(dataElements)],
    export_count: exportCount,
  };
}

function jsxText(node: ts.Node, source: ts.SourceFile): string {
  const parts: string[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isJsxText(child)) {
      parts.push(child.text);
    } else if (ts.isJsxExpression(child) && child.expression) {
      const expression = child.expression;
      if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
        parts.push(expression.text);
      }
    }
    ts.forEachChild(child, visit);
  };
  ts.forEachChild(node, visit);
  return parts.join(" ").replace(/[ \t]+/g, " ").trim();
}

function hasExportModifier(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
  return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

function parseAttributes(attributes: ts.JsxAttributes, source: ts.SourceFile): ParsedAttribute[] {
  const out: ParsedAttribute[] = [];
  for (const property of attributes.properties) {
    if (!ts.isJsxAttribute(property)) continue;
    const name = property.name.getText(source);
    const initializer = property.initializer;
    if (!initializer) {
      out.push({ name, value: true, kind: "shorthand" });
      continue;
    }
    if (ts.isStringLiteral(initializer)) {
      out.push({ name, value: initializer.text, kind: "string" });
      continue;
    }
    if (ts.isJsxExpression(initializer) && initializer.expression) {
      const expression = initializer.expression;
      if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
        out.push({ name, value: expression.text, kind: "string" });
      } else if (ts.isNumericLiteral(expression)) {
        out.push({ name, value: Number(expression.text), kind: "number" });
      } else if (expression.kind === ts.SyntaxKind.TrueKeyword) {
        out.push({ name, value: true, kind: "boolean" });
      } else if (expression.kind === ts.SyntaxKind.FalseKeyword) {
        out.push({ name, value: false, kind: "boolean" });
      } else {
        out.push({
          name,
          value: expression.getText(source),
          kind: "expression",
          expression: expression.getText(source),
        });
      }
      continue;
    }
    out.push({ name, value: null, kind: "expression" });
  }
  return out;
}

/** Package root of an import specifier, or null for relative/alias imports. */
export function packageRoot(moduleSpecifier: string): string | null {
  if (moduleSpecifier.startsWith(".") || moduleSpecifier.startsWith("@/") || moduleSpecifier.startsWith("/")) {
    return null;
  }
  if (moduleSpecifier === "react") return "react";
  if (moduleSpecifier.startsWith("@")) {
    const parts = moduleSpecifier.split("/");
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : moduleSpecifier;
  }
  return moduleSpecifier.split("/")[0]!;
}
