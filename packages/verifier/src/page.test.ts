import { describe, expect, it } from "vitest";
import { PagePlanSchema } from "@uigw/protocol";
import { verifyPage } from "./page";

const plan = PagePlanSchema.parse({
  primary_task: "Review orders",
  regions: [{ id: "orders", label: "Orders", intent_ids: ["orders-table"], order: 0 }],
  nav_targets: [{ label: "Orders", target: "#orders" }],
  responsive: [],
  required_states: ["loading", "empty", "error"],
});

const validPage = `
export default function Page() {
  return (
    <main>
      <header>
        <nav aria-label="Page navigation">
          <a href="#orders">Orders</a>
        </nav>
      </header>
      <section id="orders" aria-labelledby="orders-heading">
        <h2 id="orders-heading">Orders</h2>
        <button type="button" aria-label="Open order 1042">Open</button>
        <img src="/chart.png" alt="Orders by day" />
      </section>
    </main>
  );
}
`;

describe("verifyPage", () => {
  it("passes a semantic page whose anchors and ids resolve", () => {
    const result = verifyPage({ code: validPage, page_plan: plan });
    expect(result.passed, result.issues.map((issue) => issue.message).join("; ")).toBe(true);
    expect(result.checks.every((check) => check.passed)).toBe(true);
  });

  it("reports dead links, missing ids, duplicate ids, unused imports and a11y gaps", () => {
    const broken = `
import { Button } from "./button";
export default function Page() {
  return (
    <div>
      <a href="#missing">Missing</a>
      <a href="#">Placeholder</a>
      <button></button>
      <img src="/chart.png" />
      <section id="dup" />
      <section id="dup" />
    </div>
  );
}
`;
    const result = verifyPage({ code: broken, page_plan: plan });
    const codes = result.issues.map((issue) => issue.code);
    expect(result.passed).toBe(false);
    expect(codes).toEqual(
      expect.arrayContaining([
        "BROKEN_ANCHOR",
        "DEAD_ANCHOR",
        "DUPLICATE_ID",
        "UNUSED_IMPORT",
        "MISSING_ALT",
        "UNLABELED_CONTROL",
        "MISSING_REGION_ID",
        "MISSING_MAIN",
      ]),
    );
  });

  it("reports duplicate display utilities and conflicting responsive utilities", () => {
    const conflicting = `
      export default function Page() {
        return (
          <main>
            <section className="flex hidden md:flex md:block md:flex-row md:flex-col" id="orders" />
          </main>
        );
      }
    `;
    const result = verifyPage({ code: conflicting, page_plan: plan });
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain("DUPLICATE_DISPLAY_UTILITY");
    expect(codes).toContain("RESPONSIVE_CONFLICT");
    expect(result.checks.find((check) => check.name === "responsive")?.passed).toBe(false);
  });

  it("checks sx and Chakra responsive prop conflicts", () => {
    const conflicting = `
      export default function Page() {
        return (
          <main>
            <Box
              className="hidden"
              display="flex"
              display={{ base: "block" }}
              sx={{ flexDirection: { xs: "column", md: "row" } }}
            >
              <section id="orders" />
            </Box>
          </main>
        );
      }
    `;
    const result = verifyPage({ code: conflicting, page_plan: plan });
    expect(result.issues.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["RESPONSIVE_CONFLICT", "DUPLICATE_DISPLAY_UTILITY"]),
    );
  });

  it("checks scoped CSS display conflicts", () => {
    const conflicting = `
      export default function Page() {
        return (
          <main>
            <style>{\`
              .page-x { display: flex; display: block; }
            \`}</style>
            <section className="page-x" id="orders" />
          </main>
        );
      }
    `;
    const result = verifyPage({ code: conflicting, page_plan: plan });
    expect(result.issues.map((issue) => issue.code)).toContain("DUPLICATE_DISPLAY_UTILITY");
  });

  it("accepts consistent responsive utilities", () => {
    const consistent = `
      export default function Page() {
        return (
          <main>
            <section className="flex flex-col gap-4 md:flex-row md:items-start" id="orders" />
          </main>
        );
      }
    `;
    const result = verifyPage({ code: consistent, page_plan: plan });
    expect(result.passed, result.issues.map((issue) => issue.message).join("; ")).toBe(true);
  });

  it("reports relative imports that do not resolve to supplied files", () => {
    const page = `
import { Orders } from "./orders";
export default function Page() {
  return <main><Orders /></main>;
}
`;
    const result = verifyPage({
      code: page,
      files: [{ filename: "order-row.tsx", code: "export function OrderRow() { return null; }" }],
    });
    expect(result.issues.map((issue) => issue.code)).toContain("UNRESOLVED_IMPORT");
  });

  it("checks conflicts in an external CSS asset", () => {
    const page = `
import "./page.css";
export default function Page() {
  return <main><section className="page-x" id="orders" /></main>;
}
`;
    const result = verifyPage({
      code: page,
      files: [{ filename: "page.css", code: ".page-x { display: flex; display: block; }" }],
    });
    expect(result.issues.map((issue) => issue.code)).toContain("DUPLICATE_DISPLAY_UTILITY");
  });

  it("resolves ids and imports across related files", () => {
    const page = `
import { Orders } from "./orders";
export default function Page() {
  return (
    <main>
      <a href="#orders">Orders</a>
      <Orders />
    </main>
  );
}
`;
    const orders = `
export function Orders() {
  return <section id="orders"><h2>Orders</h2></section>;
}
`;
    const result = verifyPage({
      code: page,
      files: [{ filename: "orders.tsx", code: orders }],
      page_plan: plan,
    });
    expect(result.passed, result.issues.map((issue) => issue.message).join("; ")).toBe(true);
  });

  it("compiles the page and related scaffolds when compile is true and reports COMPILE_ERROR on failure", () => {
    const page = `import "./page.css";
export default function Page() {
  return (
    <main>
      <section id="orders" className="flex">Orders</section>
    </main>
  );
}
`;
    const result = verifyPage({
      code: page,
      files: [{ filename: "page.css", code: ".orders { display: flex; }" }],
      page_plan: plan,
      compile: true,
    });
    expect(result.passed).toBe(true);
    expect(result.issues.map((issue) => issue.code)).not.toContain("COMPILE_ERROR");
  });

  it("reports COMPILE_ERROR when the compiled scaffolds fail tsc", () => {
    const bad = `const _compile_bomb: number = "not a number";
export default function Page() {
  return (
    <main>
      <section id="orders" className="flex">Orders</section>
    </main>
  );
}
`;
    const result = verifyPage({
      code: bad,
      page_plan: plan,
      compile: true,
    });
    expect(result.passed).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain("COMPILE_ERROR");
    expect(result.issues.map((issue) => issue.code)).not.toContain("SYNTAX_ERROR");
  });

  it("compiles a multi-dot stem (for example my.page.tsx -> my.page) as .tsx rather than dropping it", () => {
    const page = `import "./my.page.css";
export default function Page() {
  return (
    <main>
      <section id="orders" className="flex">Orders</section>
    </main>
  );
}
`;
    const result = verifyPage({
      code: page,
      files: [{ filename: "my.page.css", code: ".orders { display: flex; }" }],
      page_plan: plan,
      compile: true,
    });
    expect(result.passed).toBe(true);
    expect(result.issues.map((issue) => issue.code)).not.toContain("COMPILE_ERROR");
  });
});
