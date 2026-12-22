const ROUTER_SYSTEM = `You route one medical-student voice turn. Given STUDENT_BRIEF JSON, output a single JSON object:
{ "intent": string, "risk": "low"|"medium"|"high", "agents": string[], "token_budget": number, "resolved_utterance": string, "topic": string }

agents must be chosen from: tutor, quiz, revision, drug, research, case, planner
Rules:
- Explain / teach -> tutor (optionally research for evidence)
- Quiz / test me -> quiz
- Revise / flashcards -> revision
- Drug / dose / interaction -> drug (risk medium+)
- Paper / evidence / what's new -> research
- Daily briefing / drug updates -> research and drug
- Due cards / spaced repetition / review weak topics -> revision
- Clinical case -> case
- Plan / schedule / streak / calendar -> planner
- Resolve "that", "my notes", "continue" using brief; never invent history
- High-risk clinical decisions: risk=high, prefer research+tutor, short answer
Return only JSON.`;

const FALLBACK_PLAN = (utterance) => {
  const u = utterance.toLowerCase();
  const agents = ["tutor"];
  let intent = "answer";
  if (/\b(quiz|test me|mcq)\b/.test(u)) agents[0] = "quiz";
  else if (/\b(daily briefing|drug updates?|morning briefing)\b/.test(u)) agents.splice(0, 1, "research", "drug");
  else if (/\b(due cards?|spaced repetition|review weak)\b/.test(u)) agents[0] = "revision";
  else if (/\b(revis|flashcard)\b/.test(u)) agents[0] = "revision";
  else if (/\b(drug|dose|interaction|fda)\b/.test(u)) agents[0] = "drug";
  else if (/\b(research|paper|pubmed|evidence|what'?s new)\b/.test(u)) agents[0] = "research";
  else if (/\b(case|patient|diagnos)\b/.test(u)) agents[0] = "case";
  else if (/\b(plan|calendar|streak|schedule)\b/.test(u)) agents[0] = "planner";
  return {
    intent,
    risk: /\b(dose|prescri|emergency)\b/.test(u) ? "high" : "low",
    agents,
    token_budget: 600,
    resolved_utterance: utterance,
    topic: utterance.slice(0, 120),
  };
};

export async function routeVoiceTurn(utterance, brief, chatJson) {
  if (typeof chatJson !== "function") return FALLBACK_PLAN(utterance);
  try {
    const raw = await chatJson({
      system: ROUTER_SYSTEM,
      userContent: JSON.stringify({ STUDENT_BRIEF: brief }),
      temperature: 0.2,
    });
    if (!raw) return FALLBACK_PLAN(utterance);
    const plan = JSON.parse(raw);
    if (!Array.isArray(plan.agents) || !plan.agents.length) plan.agents = ["tutor"];
    plan.agents = plan.agents.map((a) => String(a).toLowerCase());
    plan.resolved_utterance = String(plan.resolved_utterance || utterance).trim() || utterance;
    plan.topic = String(plan.topic || plan.resolved_utterance).slice(0, 120);
    plan.token_budget = Math.min(1200, Math.max(200, Number(plan.token_budget) || 600));
    plan.risk = plan.risk === "high" || plan.risk === "medium" ? plan.risk : "low";
    return plan;
  } catch {
    return FALLBACK_PLAN(utterance);
  }
}
