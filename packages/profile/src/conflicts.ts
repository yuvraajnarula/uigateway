import type { CompiledDesign } from "@uigw/design-md";
import type { DetectedLibrary, ProfileConflict, ProjectProfile, SkillRef, StylingSystem } from "@uigw/protocol";

export interface SkillDirective {
  skill: string;
  polarity: "use" | "avoid";
  library: string;
  rule: string;
}

const LIBRARY_ALIASES: Record<string, string> = {
  "shadcn/ui": "shadcn",
  "shadcn-ui": "shadcn",
  shadcn: "shadcn",
  "material ui": "mui",
  "material-ui": "mui",
  "@mui/material": "mui",
  mui: "mui",
  "@chakra-ui/react": "chakra",
  chakra: "chakra",
  "@mantine/core": "mantine",
  mantine: "mantine",
  antd: "antd",
  bootstrap: "bootstrap",
  radix: "radix",
};

function normalizeLibrary(raw: string): string {
  const cleaned = raw.replace(/[`"'()]/g, "").trim().toLowerCase();
  return LIBRARY_ALIASES[cleaned] ?? cleaned;
}

/** Extract only the directive shapes we can evaluate deterministically. */
export function extractSkillDirectives(skills: SkillRef[]): SkillDirective[] {
  const directives: SkillDirective[] = [];
  for (const skill of skills) {
    for (const rule of skill.rules) {
      const use = /\b(?:always|must|only)\s+(?:use|using)\s+([@a-z0-9][\w@/.-]*)/i.exec(rule);
      if (use) {
        directives.push({ skill: skill.id, polarity: "use", library: normalizeLibrary(use[1]!), rule });
        continue;
      }
      const avoid = /\b(?:never|don't|do not|avoid)\s+(?:use|using)\s+([@a-z0-9][\w@/.-]*)/i.exec(rule);
      if (avoid) {
        directives.push({ skill: skill.id, polarity: "avoid", library: normalizeLibrary(avoid[1]!), rule });
      }
    }
  }
  return directives;
}

export function detectProfileConflicts(input: {
  libraries: DetectedLibrary[];
  styling: StylingSystem[];
  skills: SkillRef[];
}): ProfileConflict[] {
  const conflicts: ProfileConflict[] = [];
  const knownStyling = input.styling.filter((system) => system !== "unknown");

  if (knownStyling.length > 1) {
    conflicts.push({
      kind: "styling_systems",
      detail: `project contains more than one styling system (${knownStyling.join(", ")}); the gateway will not mix them`,
      sources: knownStyling.map((system) => `styling:${system}`),
    });
  }

  if (input.libraries.length > 1) {
    conflicts.push({
      kind: "multiple_libraries",
      detail: `project uses multiple UI libraries (${input.libraries.map((library) => library.id).join(", ")}); selection stays inside one provider per mapping`,
      sources: input.libraries.map((library) => `library:${library.id}`),
    });
  }

  const directives = extractSkillDirectives(input.skills);
  const use = new Map<string, SkillDirective>();
  for (const directive of directives) {
    if (directive.polarity !== "use") continue;
    const existing = use.get(directive.library);
    if (existing && existing.skill !== directive.skill) {
      conflicts.push({
        kind: "skill_vs_skill",
        detail: `skills disagree about using "${directive.library}": "${existing.skill}" and "${directive.skill}"`,
        sources: [existing.skill, directive.skill],
      });
    } else if (!existing) {
      use.set(directive.library, directive);
    }
  }

  for (const directive of directives) {
    const opponent = use.get(directive.library);
    if (directive.polarity === "avoid" && opponent && opponent.skill !== directive.skill) {
      conflicts.push({
        kind: "skill_vs_skill",
        detail: `skills disagree about "${directive.library}": "${opponent.skill}" says use it, "${directive.skill}" says avoid it`,
        sources: [opponent.skill, directive.skill],
      });
    }
  }

  return dedupe(conflicts);
}

/** Conflicts that only appear once the Design MD and project profile meet. */
export function analyzeDesignConflicts(profile: ProjectProfile, design: CompiledDesign): ProfileConflict[] {
  const conflicts: ProfileConflict[] = [];
  const installed = profile.libraries.value.map((library) => library.id);
  const designPreferred = design.preferred_libraries;
  const forbidden = design.hard
    .filter((entry) => entry.constraint.kind === "forbid_library")
    .map((entry) => (entry.constraint as { kind: "forbid_library"; library: string }).library);

  if (designPreferred.length > 0 && installed.length > 0) {
    const overlap = designPreferred.filter((library) => installed.includes(library));
    if (overlap.length === 0) {
      conflicts.push({
        kind: "library_vs_design",
        detail:
          `Design MD prefers ${designPreferred.join(", ")} but the project uses ${installed.join(", ")}; ` +
          `preferences are treated as soft and the conflict is reported (on_conflict: ${design.policy.on_conflict})`,
        sources: [...designPreferred.map((library) => `design:${library}`), ...installed.map((library) => `project:${library}`)],
      });
    }
  }

  for (const library of forbidden) {
    if (installed.includes(library)) {
      conflicts.push({
        kind: "policy_vs_design",
        detail: `project uses "${library}", which the Design MD forbids; the hard constraint wins`,
        sources: [`project:${library}`, `forbid_library:${library}`],
      });
    }
  }

  const directives = extractSkillDirectives(profile.skills.value);
  for (const directive of directives) {
    if (directive.polarity === "use" && forbidden.includes(directive.library)) {
      conflicts.push({
        kind: "skill_vs_design",
        detail: `skill "${directive.skill}" says to use ${directive.library}, which the Design MD forbids; the skill is advisory`,
        sources: [directive.skill, `forbid_library:${directive.library}`],
      });
    }
    if (
      directive.polarity === "use" &&
      designPreferred.length > 0 &&
      !designPreferred.includes(directive.library)
    ) {
      conflicts.push({
        kind: "skill_vs_design",
        detail: `skill "${directive.skill}" says to use ${directive.library}, which is not among the Design MD preferred libraries; the skill is advisory`,
        sources: [directive.skill, `design:${designPreferred.join(",")}`],
      });
    }
    if (directive.polarity === "avoid" && designPreferred.includes(directive.library)) {
      conflicts.push({
        kind: "skill_vs_design",
        detail: `skill "${directive.skill}" says to avoid ${directive.library}, which the Design MD prefers; precedence is decided by the Design MD`,
        sources: [directive.skill, `design:${directive.library}`],
      });
    }
  }

  return dedupe(conflicts);
}

function dedupe(conflicts: ProfileConflict[]): ProfileConflict[] {
  const seen = new Set<string>();
  return conflicts.filter((conflict) => {
    const key = `${conflict.kind}|${conflict.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
