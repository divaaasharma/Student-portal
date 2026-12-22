import type { StudentSectionId } from "./types";

export const STUDENT_BASE = "/student";

export const STUDENT_PATHS: Record<StudentSectionId, string> = {
  dashboard: STUDENT_BASE,
  documents: `${STUDENT_BASE}/documents`,
  community: `${STUDENT_BASE}/community`,
  messages: `${STUDENT_BASE}/messages`,
  analyser: `${STUDENT_BASE}/analyser`,
  search: `${STUDENT_BASE}/search`,
  cases: `${STUDENT_BASE}/cases`,
  research: `${STUDENT_BASE}/research`,
  calendar: `${STUDENT_BASE}/calendar`,
  savedNotes: `${STUDENT_BASE}/saved-notes`,
  study: `${STUDENT_BASE}/study`,
  anatomy: `${STUDENT_BASE}/anatomy`,
  assistant: `${STUDENT_BASE}/voice-assistant`,
  settings: `${STUDENT_BASE}/settings`,
};
