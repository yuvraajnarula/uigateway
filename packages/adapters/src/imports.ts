/** Extract module specifiers from static import declarations. */
export function extractImportModules(code: string): string[] {
  const modules = new Set<string>();
  const pattern = /^\s*import\s+(?:type\s+)?(?:[^;'"]*?\s+from\s+)?["']([^"']+)["']/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code)) !== null) {
    modules.add(match[1]!);
  }
  return [...modules];
}

export function extractImportedNames(code: string): Array<{ module: string; names: string[] }> {
  const out: Array<{ module: string; names: string[] }> = [];
  const pattern = /^\s*import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code)) !== null) {
    const names = match[1]!
      .split(",")
      .map((part) => part.trim().split(/\s+as\s+/)[0]!.trim())
      .filter(Boolean);
    out.push({ module: match[2]!, names });
  }
  return out;
}
