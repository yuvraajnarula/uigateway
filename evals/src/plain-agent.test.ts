import { describe, expect, it } from "vitest";
import { extractCode } from "./plain-agent";

describe("plain-agent code extraction", () => {
  it("strips tsx and typescript fences", () => {
    expect(extractCode("```tsx\nexport const A = 1;\n```")).toBe("export const A = 1;");
    expect(extractCode("```typescript\nimport React from 'react';\n```")).toBe("import React from 'react';");
    expect(extractCode("```javascript\nexport default 1;\n```")).toBe("export default 1;");
  });

  it("accepts unfenced output", () => {
    expect(extractCode("export const A = 1;")).toBe("export const A = 1;");
  });
});
