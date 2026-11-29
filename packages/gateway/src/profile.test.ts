import { systemClock } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { greenfieldProfile } from "../../../test/helpers";
import { resolveProfile } from "./profile";

const deps = (overrides: Partial<Parameters<typeof resolveProfile>[1]> = {}) => ({
  detector: () => greenfieldProfile(),
  clock: systemClock,
  ...overrides,
});

describe("resolveProfile", () => {
  it("detects from disk when no context is pinned", () => {
    const result = resolveProfile({} as never, deps({ projectDir: "/app" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.mode).toBe("greenfield");
  });

  it("is greenfield with no context and no project dir", () => {
    const result = resolveProfile({} as never, deps());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.profile).toBeUndefined();
  });

  it("rejects a context whose profile hash does not match", () => {
    const profile = { ...greenfieldProfile(), hash: "deadbeef" };
    const result = resolveProfile(
      { project_context: { profile, policy: {}, mode: "greenfield" } } as never,
      deps(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INTEGRITY_MISMATCH");
  });
});