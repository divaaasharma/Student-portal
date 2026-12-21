import { buildVoiceContext, composerStyle, routerBrief } from "./contextBuilder.mjs";
import { routeVoiceTurn } from "./router.mjs";
import { createVoiceAgents, runAgentsParallel } from "./agents.mjs";
import { verifyAgentOutputs } from "./verifier.mjs";
import { composeSpokenScript } from "./composer.mjs";

export function voiceOrchestratorEnabled() {
  const flag = (process.env.STUDENT_VOICE_ORCHESTRATOR || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

/**
 * Orchestrator: Router -> parallel agents -> Verifier -> Composer
 * (matches the architecture diagram; voice gateway supplies text turns.)
 */
export async function handleOrchestratedTurn({
  utterance,
  user,
  store,
  language,
  activeFiles,
  chatJson,
  deps,
}) {
  const ctx = buildVoiceContext(store, user, utterance, { language, activeFiles });
  const plan = await routeVoiceTurn(utterance, routerBrief(ctx), chatJson);
  ctx.streak_days = deps.streakDays ?? 0;

  const agentRegistry = createVoiceAgents(deps);
  const docFirst =
    ctx.activeFiles?.length || ctx.documents?.length
      ? await agentRegistry.document(plan.resolved_utterance, ctx, plan)
      : null;

  let outputs = [];
  if (docFirst) {
    outputs = [{ agent: "tutor", text: docFirst }];
  } else {
    outputs = await runAgentsParallel(plan, ctx, plan.agents, agentRegistry);
  }

  const { verified, metrics } = verifyAgentOutputs(outputs, plan);
  const spoken = composeSpokenScript(verified, composerStyle(ctx));

  return {
    text: spoken,
    tools_used: ["orchestrator", "router", ...verified.map((v) => v.agent), "composer", "verifier"],
    plan,
    metrics,
    agents: verified,
  };
}