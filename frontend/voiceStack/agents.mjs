/** Specialist agents — each returns plain text (composer turns it into spoken script). */

export function createVoiceAgents(deps) {
  const { llmReply, buildResearchBrief, groundedAnswer, readStore, ensurePlatformChannels } = deps;

  return {
    async tutor(utterance, ctx) {
      const text = await llmReply(utterance, ctx.user, ctx.language, ctx.activeFiles);
      return text || "I could not generate a tutor answer. Try rephrasing your question.";
    },

    async quiz(utterance, ctx) {
      const topic =
        ctx.weak_topics?.[0] ||
        ctx.interests?.[0] ||
        ctx.topic ||
        utterance.replace(/quiz me on/i, "").trim() ||
        "today's topic";
      const text = await llmReply(
        `Create a single vivid clinical vignette question (no answer yet) on: ${topic}. Max 3 sentences.`,
        ctx.user,
        ctx.language,
        [],
      );
      return text || `Quiz on ${topic}: What is the most likely diagnosis and first-line management?`;
    },

    async revision(utterance, ctx) {
      const topic = ctx.weak_topics?.[0] || ctx.topic || utterance;
      return (
        (await llmReply(
          `Give 3 bullet revision facts a medical student should remember about: ${topic}. Very concise.`,
          ctx.user,
          ctx.language,
          [],
        )) || `Revision: review your notes on ${topic}, then say "quiz me" to test recall.`
      );
    },

    async drug(utterance, ctx) {
      return (
        (await llmReply(
          `${utterance}\n\nAnswer with mechanism, indications, key contraindications, and always say to verify with official formularies — not prescribing advice.`,
          ctx.user,
          ctx.language,
          [],
        )) ||
        "Drug information needs a specific name. Ask about a drug and I'll summarize educational pharmacology."
      );
    },

    async research(utterance, ctx) {
      if (typeof buildResearchBrief === "function") {
        try {
          const query = /daily briefing|drug updates?|morning briefing/i.test(utterance)
            ? "latest medical research and drug safety updates"
            : utterance;
          const result = await buildResearchBrief(query, "synthesis");
          const brief = result?.brief;
          if (brief?.body) {
            const sources = (brief.sources || []).slice(0, 3)
              .map((source, index) => `[${index + 1}] ${source.title}: ${source.url}`);
            return `${String(brief.body).slice(0, 1200)}${sources.length ? `\n\nSources:\n${sources.join("\n")}` : ""}`;
          }
        } catch (err) {
          console.error("research agent failed", err.message);
        }
      }
      return (
        (await llmReply(
          `Summarize current evidence-style teaching points (cite PMIDs if you know them) for: ${utterance}`,
          ctx.user,
          ctx.language,
          [],
        )) || "Try a specific research question, for example: mechanisms of ACE inhibitors in heart failure."
      );
    },

    async case(utterance, ctx) {
      const recent = ctx.recent_cases?.[0];
      const prompt = recent
        ? `Continue clinical case ${recent.title || recent.id}: ${utterance}`
        : `Start a short interactive case vignette for: ${utterance}. Present presentation only, no diagnosis yet.`;
      return (
        (await llmReply(prompt, ctx.user, ctx.language, [])) ||
        "Open Clinical Cases in the portal for a full simulator. Here, tell me a specialty and chief complaint."
      );
    },

    async planner(utterance, ctx) {
      const streak =
        typeof ctx.streak_days === "number" && ctx.streak_days > 0
          ? `Your study streak is ${ctx.streak_days} day${ctx.streak_days === 1 ? "" : "s"}.`
          : "Build a streak by posting, chatting, or uploading documents today.";
      const parts = [
        streak,
        `Open the day streak tile on your dashboard for calendar reminders.`,
        ctx.saved_notes_count
          ? `You have ${ctx.saved_notes_count} saved study notes bookmarked from chat.`
          : "Bookmark community posts to build saved notes.",
      ];
      if (ctx.study_decks?.length) parts.push(`Recent study deck: ${ctx.study_decks[ctx.study_decks.length - 1].title}.`);
      return parts.join(" ");
    },

    async document(utterance, ctx, plan) {
      if (typeof groundedAnswer !== "function") return null;
      const store = ensurePlatformChannels(readStore());
      const doc = Object.values(store.documents || {}).find((d) => d.user_id === ctx.user.user_id);
      if (!doc?.extracted_text) return null;
      try {
        const result = await groundedAnswer({
          kind: doc.kind || "pdf",
          question: plan?.resolved_utterance || utterance,
          extractedText: doc.extracted_text,
        });
        return result.claims?.map((c) => c.text).join("\n") || result.answer || null;
      } catch {
        return null;
      }
    },
  };
}

export async function runAgentsParallel(plan, ctx, agentNames, agentRegistry) {
  const names = agentNames.filter((name) => agentRegistry[name]);
  const results = await Promise.all(
    names.map(async (name) => {
      const text = await agentRegistry[name](plan.resolved_utterance, { ...ctx, topic: plan.topic }, plan);
      return { agent: name, text: String(text || "").trim() };
    }),
  );
  return results.filter((row) => row.text);
}
