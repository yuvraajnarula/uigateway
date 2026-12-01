/**
 * Validate smithery.yaml against the documented Smithery project-config shape.
 *
 *   npm run check:smithery
 *
 * Smithery publishes no machine-readable schema for smithery.yaml (checked
 * 2026-11-30: docs/build/project-config and docs/build/deployments document
 * `runtime` and `target` in prose only; `startCommand` is no longer in the
 * current docs but is still the shape most published stdio servers ship).
 * This file is the contract, and it accepts both shapes: unknown keys fail,
 * stdio needs a real `commandFunction`, and `configSchema`/`exampleConfig`
 * must agree. It is offline and runs in CI.
 *
 * Refresh the shape from https://smithery.ai/docs/build/deployments when
 * Smithery changes the reference.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import ts from "typescript";
import { z } from "zod";

const ConfigSchema = z
  .object({
    type: z.literal("object"),
    description: z.string().optional(),
    properties: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    required: z.array(z.string().min(1)).optional(),
    additionalProperties: z.boolean().optional(),
  })
  .passthrough();

const StartCommand = z
  .object({
    type: z.enum(["stdio", "http", "sse"]),
    configSchema: ConfigSchema.optional(),
    exampleConfig: z.record(z.string(), z.unknown()).optional(),
    commandFunction: z.string().min(1).optional(),
    url: z.string().min(1).optional(),
  })
  .strict();

const SmitheryYaml = z
  .object({
    runtime: z.enum(["typescript", "container"]).optional(),
    // Documented 2026-11: `target: local` selects local (MCPB) distribution.
    target: z.enum(["local", "remote"]).optional(),
    build: z
      .object({
        dockerfile: z.string().min(1).optional(),
        dockerBuildPath: z.string().min(1).optional(),
        assets: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    startCommand: StartCommand.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.runtime && !value.startCommand) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "smithery.yaml needs `runtime` (typescript | container) or `startCommand`",
      });
    }
    if (value.target === "local" && value.runtime !== "typescript") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'target: local requires runtime: typescript (Smithery docs, 2026-11)',
        path: ["target"],
      });
    }
    if (value.runtime === "container" && !value.build?.dockerfile) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "runtime: container needs build.dockerfile",
        path: ["build", "dockerfile"],
      });
    }
    if (value.startCommand?.type === "stdio" && !value.startCommand.commandFunction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "startCommand.type stdio needs `commandFunction`",
        path: ["startCommand", "commandFunction"],
      });
    }
    if (value.startCommand?.type !== "stdio" && value.startCommand && !value.startCommand.url) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `startCommand.type ${value.startCommand.type} needs a \`url\``,
        path: ["startCommand", "url"],
      });
    }
  });

type Parsed = z.infer<typeof SmitheryYaml>;

function syntaxProblem(source: string): string | undefined {
  const file = ts.createSourceFile("command-function.ts", `const start = ${source};`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diagnostics = (file as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (diagnostics.length > 0) {
    return ts.flattenDiagnosticMessageText(diagnostics[0].messageText, " ");
  }
  return undefined;
}

/** The documented contract is a function returning { command, args, env }. */
function commandFunctionProblems(source: string): string[] {
  const problems: string[] = [];
  const syntax = syntaxProblem(source);
  if (syntax) return [`commandFunction does not parse: ${syntax}`];

  const file = ts.createSourceFile("command-function.ts", `const start = ${source};`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statement = file.statements[0];
  if (!statement || !ts.isVariableStatement(statement)) return ["commandFunction is not an expression"];
  const initializer = statement.declarationList.declarations[0]?.initializer;
  if (!initializer) return ["commandFunction is empty"];

  let expression: ts.Expression = initializer;
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;

  if (!ts.isArrowFunction(expression) && !ts.isFunctionExpression(expression)) {
    return ["commandFunction must be a function expression, e.g. (config) => ({ command: 'npx', args: [...] })"];
  }

  const objects: ts.ObjectLiteralExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) objects.push(node);
    ts.forEachChild(node, visit);
  };
  visit(expression.body);

  const returned = objects.find((object) =>
    object.properties.some((property) => property.name && ts.isIdentifier(property.name) && property.name.text === "command"),
  );
  if (!returned) {
    problems.push("commandFunction must return an object with a `command` property");
    return problems;
  }
  const names = new Set(
    returned.properties
      .map((property) => (property.name && ts.isIdentifier(property.name) ? property.name.text : undefined))
      .filter((name): name is string => Boolean(name)),
  );
  for (const key of ["args", "env"]) {
    if (names.has(key)) continue;
    problems.push(`commandFunction result should declare \`${key}\` (use ${key === "args" ? "[]" : "{}"} when unused)`);
  }
  return problems;
}

function configProblems(startCommand: Parsed["startCommand"]): string[] {
  const problems: string[] = [];
  const properties = startCommand?.configSchema?.properties;
  const required = startCommand?.configSchema?.required ?? [];
  const example = startCommand?.exampleConfig;

  if (required.length > 0 && !properties) {
    problems.push("configSchema.required is set but configSchema.properties is missing");
  }
  for (const key of required) {
    if (properties && !(key in properties)) {
      problems.push(`configSchema.required lists "${key}", which is not in configSchema.properties`);
    }
    if (example && !(key in example)) {
      problems.push(`exampleConfig is missing required key "${key}"`);
    }
  }
  for (const key of Object.keys(example ?? {})) {
    if (properties && !(key in properties)) {
      problems.push(`exampleConfig sets "${key}", which is not in configSchema.properties`);
    }
  }
  return problems;
}

function main(): number {
  const path = join(process.cwd(), "smithery.yaml");
  let raw: unknown;
  try {
    raw = load(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`smithery.yaml is not valid YAML: ${(error as Error).message}`);
    return 1;
  }

  const parsed = SmitheryYaml.safeParse(raw);
  if (!parsed.success) {
    console.error("smithery.yaml does not match the Smithery project-config shape:");
    for (const issue of parsed.error.issues) {
      const where = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      console.error(`  ${where}: ${issue.message}`);
    }
    return 1;
  }

  const problems = [
    ...(parsed.data.startCommand?.commandFunction
      ? commandFunctionProblems(parsed.data.startCommand.commandFunction)
      : []),
    ...configProblems(parsed.data.startCommand),
  ];

  if (problems.length > 0) {
    console.error("smithery.yaml is shaped correctly but inconsistent:");
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }

  const start = parsed.data.startCommand;
  const required = start?.configSchema?.required ?? [];
  console.log(
    `smithery.yaml ok: ${start ? `startCommand=${start.type}` : `runtime=${parsed.data.runtime}`}` +
      `${start?.commandFunction ? ", commandFunction parses" : ""}` +
      `${required.length > 0 ? `, config keys: ${required.join(", ")}` : ", no required config"}`,
  );
  return 0;
}

process.exitCode = main();
