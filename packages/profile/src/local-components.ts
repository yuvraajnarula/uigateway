import ts from "typescript";
import type { LocalComponentRef } from "@uigw/protocol";
import { readText, relativePosix, toPosix, walkFiles } from "./fs-utils";

export interface LocalComponentImport {
  /** Import specifier the project itself would use, when it can be derived. */
  importPath: string;
}

export interface DeriveLocalOptions {
  /** Alias mapping, e.g. {"@/*": ["./src/*"]}. */
  paths?: Record<string, string[]>;
  maxFiles?: number;
}

/**
 * Derive local components from their own TypeScript types. This is the only
 * trustworthy source for the props of a project's wrappers: the wrapper often
 * accepts a narrower or renamed surface than the library component it wraps.
 */
export function deriveLocalComponents(
  projectRoot: string,
  directories: string[],
  options: DeriveLocalOptions = {},
): LocalComponentRef[] {
  const components: LocalComponentRef[] = [];
  const seen = new Set<string>();
  const files = new Set<string>();

  for (const directory of directories) {
    for (const file of walkFiles(directory, {
      maxDepth: 3,
      maxFiles: options.maxFiles ?? 200,
      extensions: [".tsx", ".jsx"],
    })) {
      files.add(file);
    }
  }

  for (const file of [...files].sort()) {
    const text = readText(file);
    if (!text) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const propsTypes = collectPropsTypes(source);
    for (const declaration of collectComponentDeclarations(source, propsTypes)) {
      const key = `${declaration.name}:${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      components.push({
        name: declaration.name,
        file: relativePosix(projectRoot, file),
        import_path: toImportPath(projectRoot, file, options.paths),
        props: declaration.props,
        exported: true,
      });
    }

    // Re-exports are how many design systems surface a library component under
    // a local name. Record them as local components that wrap the module, even
    // though their props live in the dependency rather than this file.
    for (const reExport of collectReExports(source)) {
      const key = `${reExport.name}:${file}:reexport`;
      if (seen.has(key)) continue;
      if (components.some((component) => component.name === reExport.name && component.file === relativePosix(projectRoot, file))) {
        continue;
      }
      seen.add(key);
      components.push({
        name: reExport.name,
        file: relativePosix(projectRoot, file),
        import_path: reExport.module,
        props: [],
        exported: true,
        wraps: [reExport.module],
      });
    }
  }

  return components;
}

interface ComponentDeclaration {
  name: string;
  props: Array<{ name: string; optional: boolean }>;
}

type PropsTypeDeclaration = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;

function collectPropsTypes(source: ts.SourceFile): Map<string, PropsTypeDeclaration> {
  const types = new Map<string, PropsTypeDeclaration>();
  for (const statement of source.statements) {
    if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      types.set(statement.name.text, statement);
    }
  }
  return types;
}

function collectComponentDeclarations(
  source: ts.SourceFile,
  propsTypes: Map<string, PropsTypeDeclaration>,
): ComponentDeclaration[] {
  const found: ComponentDeclaration[] = [];

  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && isExported(statement)) {
      const name = statement.name.text;
      if (isComponentName(name)) {
        found.push({ name, props: propsFromSignature(statement, propsTypes) });
      }
      continue;
    }

    if (ts.isVariableStatement(statement) && isExported(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !isComponentName(declaration.name.text)) continue;
        const initializer = declaration.initializer;
        if (!initializer) continue;
        if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
          found.push({ name: declaration.name.text, props: propsFromSignature(initializer, propsTypes) });
        }
      }
    }

    // Class components: props come from the first type argument of the
    // `extends React.Component<Props>` heritage clause.
    if (ts.isClassDeclaration(statement) && statement.name && isExported(statement)) {
      if (!isComponentName(statement.name.text)) continue;
      found.push({
        name: statement.name.text,
        props: propsFromClass(statement, propsTypes),
      });
    }
  }

  return found;
}

function propsFromClass(
  declaration: ts.ClassDeclaration,
  propsTypes: Map<string, PropsTypeDeclaration>,
): Array<{ name: string; optional: boolean }> {
  const heritage = declaration.heritageClauses?.find(
    (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
  );
  const type = heritage?.types[0]?.typeArguments?.[0];
  if (!type) return [];
  const props: Array<{ name: string; optional: boolean }> = [];
  for (const member of typeMembers(type, propsTypes)) {
    if (ts.isPropertySignature(member) && member.name) {
      props.push({
        name: member.name.getText().replace(/["']/g, ""),
        optional: Boolean(member.questionToken),
      });
    }
  }
  const deduped = new Map<string, { name: string; optional: boolean }>();
  for (const prop of props) deduped.set(prop.name, prop);
  return [...deduped.values()];
}

function collectReExports(source: ts.SourceFile): Array<{ name: string; module: string }> {
  const found: Array<{ name: string; module: string }> = [];
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.moduleSpecifier) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier.text;
    const clause = statement.exportClause;
    if (!clause || !ts.isNamedExports(clause)) continue;
    for (const element of clause.elements) {
      const exported = element.name.text;
      if (!isComponentName(exported)) continue;
      found.push({ name: exported, module });
    }
  }
  return found;
}

function isExported(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
  return modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
}

function isComponentName(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name);
}

function propsFromSignature(
  signature: ts.SignatureDeclarationBase,
  propsTypes: Map<string, PropsTypeDeclaration>,
): Array<{ name: string; optional: boolean }> {
  const parameter = signature.parameters[0];
  if (!parameter) return [];
  const props: Array<{ name: string; optional: boolean }> = [];

  if (ts.isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      if (ts.isIdentifier(element.name)) {
        props.push({ name: element.name.text, optional: Boolean(element.initializer) });
      }
    }
  }

  if (parameter.type) {
    for (const member of typeMembers(parameter.type, propsTypes)) {
      if (ts.isPropertySignature(member) && member.name) {
        const name = member.name.getText();
        props.push({ name: name.replace(/["']/g, ""), optional: Boolean(member.questionToken) });
      }
    }
  }

  const deduped = new Map<string, { name: string; optional: boolean }>();
  for (const prop of props) deduped.set(prop.name, prop);
  return [...deduped.values()];
}

/** Resolve a props type node through local aliases, interfaces and intersections. */
function typeMembers(
  type: ts.TypeNode,
  propsTypes: Map<string, PropsTypeDeclaration>,
  seen = new Set<string>(),
): ts.TypeElement[] {
  if (ts.isTypeLiteralNode(type)) return [...type.members];
  if (ts.isIntersectionTypeNode(type)) {
    return type.types.flatMap((part) => typeMembers(part, propsTypes, seen));
  }
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    if (seen.has(name)) return [];
    const declaration = propsTypes.get(name);
    if (!declaration) return [];
    seen.add(name);
    if (ts.isInterfaceDeclaration(declaration)) return [...declaration.members];
    return typeMembers(declaration.type, propsTypes, seen);
  }
  return [];
}

function toImportPath(projectRoot: string, file: string, paths?: Record<string, string[]>): string {
  const posixFile = toPosix(file);
  const rootPosix = `${toPosix(projectRoot).replace(/\/$/, "")}/`;
  let relative = posixFile.startsWith(rootPosix) ? posixFile.slice(rootPosix.length) : posixFile;
  relative = relative.replace(/\.(tsx|jsx)$/, "");

  if (paths) {
    for (const [alias, targets] of Object.entries(paths)) {
      const target = targets[0];
      if (!target) continue;
      const prefix = target.replace(/^\.\//, "").replace(/\*$/, "");
      if (prefix && relative.startsWith(prefix)) {
        return alias.replace(/\*$/, "") + relative.slice(prefix.length);
      }
    }
  }

  return relative.startsWith(".") ? relative : `./${relative}`;
}
