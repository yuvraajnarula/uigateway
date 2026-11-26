import type { CompiledDesign } from "@uigw/design-md";
import type { TokenProjection, TokenProjectionFile } from "@uigw/protocol";
import type { LibraryAdapter, TokenMapping } from "./types";

/**
 * Project Design MD tokens into the target library's native surface. The
 * gateway returns code; it never writes these files.
 */
export function projectDesignTokens(
  design: CompiledDesign,
  adapters: LibraryAdapter[],
): TokenProjection[] {
  const projections: TokenProjection[] = [];
  for (const adapter of adapters) {
    if (!adapter.capabilities.token_mapping) continue;
    const mapping = adapter.tokenMap(design);
    if (Object.keys(mapping.tokens).length === 0) continue;
    projections.push(projectOne(adapter.capabilities.library, mapping));
  }
  return projections;
}

function projectOne(library: string, mapping: TokenMapping): TokenProjection {
  if (library === "mui") {
    return {
      library,
      strategy: mapping.strategy,
      tokens: mapping.tokens,
      files: [muiThemeFile(mapping)],
      notes: [
        "Wrap the app in <ThemeProvider theme={designTheme}> and keep CssBaseline.",
        "The gateway returns this file; write it where the project keeps its theme.",
      ],
    };
  }

  if (library === "chakra") {
    return {
      library,
      strategy: mapping.strategy,
      tokens: mapping.tokens,
      files: [chakraThemeFile(mapping)],
      notes: [
        'Pass designTheme to <ChakraProvider theme={designTheme}>; it is an extendTheme override.',
        "The gateway returns this file; write it where the project keeps its theme.",
      ],
    };
  }

  if (library === "mantine") {
    return {
      library,
      strategy: mapping.strategy,
      tokens: mapping.tokens,
      files: [mantineThemeFile(mapping)],
      notes: [
        'Pass designTheme to <MantineProvider theme={designTheme}>; it is a createTheme object.',
        "Mantine color tuples are preserved as arrays; white/black are promoted to the theme root.",
      ],
    };
  }

  if (mapping.strategy === "css-variables") {
    return {
      library,
      strategy: mapping.strategy,
      tokens: mapping.tokens,
      files: [cssVariablesFile(mapping)],
      notes: ["Import the generated CSS before the library styles."],
    };
  }

  if (mapping.strategy === "project-tokens") {
    return {
      library,
      strategy: mapping.strategy,
      tokens: mapping.tokens,
      files: [
        {
          filename: "design-tokens.json",
          language: "json",
          code: `${JSON.stringify(mapping.tokens, null, 2)}\n`,
        },
      ],
      notes: ["Project-token strategy: consume these keys from the project's own token layer."],
    };
  }

  return {
    library,
    strategy: mapping.strategy,
    tokens: mapping.tokens,
    files: [themeObjectFile(library, mapping)],
    notes: [
      `Pass designTokens to ${library}'s theme provider. Keys match the adapter's token mapping.`,
    ],
  };
}

function muiThemeFile(mapping: TokenMapping): TokenProjectionFile {
  const theme: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(mapping.tokens)) {
    const numeric = path === "shape.borderRadius" ? Number.parseFloat(value) : undefined;
    setPath(theme, path, numeric !== undefined && Number.isFinite(numeric) ? numeric : value);
  }
  return {
    filename: "theme.tokens.ts",
    language: "ts",
    code: [
      'import { createTheme } from "@mui/material/styles";',
      "",
      `export const designTheme = createTheme(${JSON.stringify(theme, null, 2)});`,
      "",
    ].join("\n"),
  };
}

function chakraThemeFile(mapping: TokenMapping): TokenProjectionFile {
  const theme: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(mapping.tokens)) {
    setPath(theme, path, value);
  }
  return {
    filename: "theme.tokens.ts",
    language: "ts",
    code: [
      'import { extendTheme } from "@chakra-ui/react";',
      "",
      `export const designTheme = extendTheme(${JSON.stringify(theme, null, 2)});`,
      "",
    ].join("\n"),
  };
}

function mantineThemeFile(mapping: TokenMapping): TokenProjectionFile {
  const theme: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(mapping.tokens)) {
    setPath(theme, path, value, true);
  }
  const colors = theme.colors;
  if (colors && typeof colors === "object" && !Array.isArray(colors)) {
    const palette = colors as Record<string, unknown>;
    for (const key of ["white", "black"]) {
      if (typeof palette[key] === "string") {
        theme[key] = palette[key];
        delete palette[key];
      }
    }
  }
  return {
    filename: "theme.tokens.ts",
    language: "ts",
    code: [
      'import { createTheme } from "@mantine/core";',
      "",
      `export const designTheme = createTheme(${JSON.stringify(theme, null, 2)});`,
      "",
    ].join("\n"),
  };
}

function cssVariablesFile(mapping: TokenMapping): TokenProjectionFile {
  const lines = Object.entries(mapping.tokens).map(([name, value]) => `  ${name}: ${value};`);
  return {
    filename: "design-tokens.css",
    language: "css",
    code: [":root {", ...lines, "}", ""].join("\n"),
  };
}

function themeObjectFile(library: string, mapping: TokenMapping): TokenProjectionFile {
  const theme: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(mapping.tokens)) {
    setPath(theme, path, value, library === "mantine");
  }
  return {
    filename: "theme.tokens.ts",
    language: "ts",
    code: [
      `// Design MD tokens projected for ${library}.`,
      `export const designTokens = ${JSON.stringify(theme, null, 2)};`,
      "",
    ].join("\n"),
  };
}

function setPath(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
  bracketIndexes = false,
): void {
  const parts = bracketIndexes
    ? path.replace(/\[(\d+)\]/g, ".__index__$1").split(".")
    : path.split(".");
  let cursor: Record<string, unknown> = target;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    const key = bracketIndexes && part.startsWith("__index__")
      ? Number(part.slice("__index__".length))
      : part;
    if (index === parts.length - 1) {
      (cursor as Record<string | number, unknown>)[key] = value;
      break;
    }
    const nextIsIndex = bracketIndexes && parts[index + 1]!.startsWith("__index__");
    const next = (cursor as Record<string | number, unknown>)[key];
    if (next && typeof next === "object") {
      cursor = next as Record<string, unknown>;
    } else {
      const created: Record<string, unknown> | unknown[] = nextIsIndex ? [] : {};
      (cursor as Record<string | number, unknown>)[key] = created;
      cursor = created as Record<string, unknown>;
    }
  }
}
