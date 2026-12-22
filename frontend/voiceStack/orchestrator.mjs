import { buildVoiceContext, composerStyle, routerBrief } from "./contextBuilder.mjs";
import { routeVoiceTurn } from "./router.mjs";
import { createVoiceAgents, runAgentsParallel } from "./agents.mjs";
import { verifyAgentOutputs } from "./verifier.mjs";
import { composeSpokenScript } from "./composer.mjs";

export function voiceOrchestratorEnabled() {
  const flag = (process.env.STUDENT_VOICE_ORCHESTRATOR || "").trim().toLowerCase();
  return flag === "1" || flag === "true" || flag === "yes";
}

function learningState(store, userId) {
  if (!store.voice_learning) store.voice_learning = {};
  if (!store.voice_learning[userId]) store.voice_learning[userId] = { topics: {}, cards: [], active_quiz: null };
  return store.voice_learning[userId];
}

function parseEvaluation(text) {
  const match = String(text || "").match(/\{[\s\S]*\}/);
  try {
    const row = JSON.parse(match?.[0] || "{}");
    return { correct: Boolean(row.correct), feedback: String(row.feedback || "").trim() };
  } catch {
    return { correct: false, feedback: "Let’s review that concept once more." };
  }
}

function updateMastery(learning, topic, correct) {
  const current = learning.topics[topic] || { attempts: 0, correct: 0, mastery: 0 };
  current.attempts += 1;
  if (correct) current.correct += 1;
  current.mastery = Math.round((current.correct / current.attempts) * 100);
  current.updated_at = new Date().toISOString();
  learning.topics[topic] = current;
  const intervalDays = correct ? Math.min(30, Math.max(2, (current.interval_days || 1) * 2)) : 1;
  current.interval_days = intervalDays;
  current.next_review_at = new Date(Date.now() + intervalDays * 86400000).toISOString();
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
  const learning = learningState(store, user.user_id);
  const looksLikeCommand = /\b(quiz|test me|revise|flashcard|briefing|explain|what|why|how|stop|cancel)\b/i.test(utterance);
  if (learning.active_quiz && !looksLikeCommand) {
    const active = learning.active_quiz;
    const raw = await deps.llmReply(
      `Judge this medical-student answer. Question: ${active.question}\nStudent answer: ${utterance}\nReturn JSON only: {"correct":boolean,"feedback":"one short teaching sentence"}.`,
      user, language, [],
    );
    const result = parseEvaluation(raw);
    updateMastery(learning, active.topic, result.correct);
    learning.active_quiz = null;
    deps.writeStore?.(store);
    return {
      text: `${result.correct ? "Correct." : "Not quite."} ${result.feedback} Say “quiz me” for the next question.`,
      citations: [],
      tools_used: ["orchestrator", "quiz", "mastery", "spaced-repetition", "verifier"],
      metrics: { claims_checked: 1, abstain: false },
      agents: [],
      learning: { weak_topics: Object.entries(learning.topics).sort((a, b) => a[1].mastery - b[1].mastery).slice(0, 3).map(([topic]) => topic) },
    };
  }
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

  let sourceMatches = [...outputs.map((row) => row.text).join("\n").matchAll(/\[(\d+)\]\s+([^:\n]+):\s+(https?:\/\/\S+)/g)];
  if (!sourceMatches.length && !docFirst && plan.agents.some((name) => name === "tutor" || name === "drug")) {
    try {
      const evidence = await deps.buildResearchBrief(plan.topic || plan.resolved_utterance, "synthesis");
      const sourceLines = (evidence?.brief?.sources || []).slice(0, 3)
        .map((source, index) => `[${index + 1}] ${source.title}: ${source.url}`);
      if (sourceLines.length && outputs[0]) outputs[0].text += `\n\nSources:\n${sourceLines.join("\n")}`;
      sourceMatches = [...outputs.map((row) => row.text).join("\n").matchAll(/\[(\d+)\]\s+([^:\n]+):\s+(https?:\/\/\S+)/g)];
    } catch {
      // The verifier still returns the answer; the UI will clearly show that no source was retrieved.
    }
  }

  const citations = docFirst
    ? [{ title: ctx.activeFiles?.[0] || ctx.documents?.[0]?.title || "Uploaded study material", url: null }]
    : sourceMatches.slice(0, 3).map((match) => ({ title: match[2].trim(), url: match[3].trim() }));
  outputs = outputs.map((row) => ({ ...row, text: row.text.replace(/\n\nSources:\n[\s\S]*$/i, "").trim() }));

  const { verified, metrics } = verifyAgentOutputs(outputs, plan);
  const spoken = composeSpokenScript(verified, composerStyle(ctx));
  if (plan.agents.includes("quiz") && verified[0]?.text) {
    learning.active_quiz = { topic: plan.topic || ctx.weak_topics?.[0] || "general medicine", question: verified[0].text, asked_at: new Date().toISOString() };
    deps.writeStore?.(store);
  }

  return {
    text: spoken,
    citations,
    tools_used: ["orchestrator", "router", ...verified.map((v) => v.agent), "composer", "verifier"],
    plan,
    metrics,
    agents: verified,
    learning: { weak_topics: Object.entries(learning.topics).sort((a, b) => a[1].mastery - b[1].mastery).slice(0, 3).map(([topic]) => topic) },
  };
}
