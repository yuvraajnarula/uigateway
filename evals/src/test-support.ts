import { buildHandoff } from "@uigw/orchestrator";
import { createGateway, type Gateway } from "@uigw/gateway";
import { defaultDesign, defaultKb, greenfieldProfile, projectDir, SAMPLE_INTENTS, SIMPLE_ACCEPTANCE } from "../../test/helpers";

export function evalsDefaultGateway(): Gateway {
  return createGateway({ kb: defaultKb(greenfieldProfile()), compile: "off" });
}

export function mutationBaseHandoff() {
  return buildHandoff({
    design_md: defaultDesign(),
    intents: SAMPLE_INTENTS,
    project: { dir: projectDir("greenfield-react") },
    acceptance_criteria: SIMPLE_ACCEPTANCE,
  });
}
