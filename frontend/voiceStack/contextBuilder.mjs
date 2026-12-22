/** Build StudentContext-style brief from the JSON portal store (no Postgres required). */

export function buildVoiceContext(store, user, utterance, { language = "en", activeFiles = [] } = {}) {
  const docs = Object.values(store.documents || {}).filter((d) => d.user_id === user.user_id);
  const notes = Object.values(store.lecture_notes || {}).filter((n) => n.user_id === user.user_id);
  const decks = Object.values(store.study_decks || {}).filter((d) => d.user_id === user.user_id);
  const cases = Object.values(store.cases || {}).filter((c) => c.user_id === user.user_id);
  const pins = (store.message_pins?.[user.user_id] || []).length;
  const interests = user.interests || [];
  const learning = store.voice_learning?.[user.user_id] || {};
  const weakTopics = Object.entries(learning.topics || {})
    .sort((a, b) => (a[1]?.mastery || 0) - (b[1]?.mastery || 0))
    .map(([topic]) => topic)
    .slice(0, 3);

  const briefList = Object.values(store.research_briefs || {})
    .filter((b) => b && (b.user_id === user.user_id || b.author_id === user.user_id))
    .slice(-5);

  return {
    user,
    language,
    activeFiles,
    utterance,
    name: user.full_name,
    course_year: user.course_year,
    institution: user.institution,
    interests,
    documents: docs.slice(-5).map((d) => ({ id: d.id, title: d.filename || d.title })),
    lecture_notes: notes.slice(-5).map((n) => ({ filename: n.filename, title: n.title })),
    study_decks: decks.slice(-5).map((d) => ({ id: d.id, title: d.title || d.topic })),
    recent_cases: cases.slice(-3).map((c) => ({ id: c.id, title: c.title || c.topic })),
    saved_notes_count: pins,
    recent_research: briefList.map((b) => b.question || b.title).filter(Boolean).slice(-5),
    weak_topics: weakTopics,
    days_to_exam: null,
    verbosity: "brief",
  };
}

export function routerBrief(ctx) {
  return {
    name: ctx.name,
    course: ctx.course_year,
    interests: ctx.interests,
    active_files: ctx.activeFiles,
    documents: ctx.documents,
    lecture_notes: ctx.lecture_notes,
    study_decks: ctx.study_decks,
    recent_cases: ctx.recent_cases,
    saved_notes_count: ctx.saved_notes_count,
    recent_research: ctx.recent_research,
    weak_topics: ctx.weak_topics,
    utterance: ctx.utterance,
  };
}

export function composerStyle(ctx) {
  return {
    language: ctx.language,
    verbosity: ctx.verbosity,
    name: ctx.name,
  };
}
