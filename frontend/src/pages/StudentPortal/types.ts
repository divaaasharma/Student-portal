export const STUDENT_WORKSPACE_TITLE =
  "DKAI Student — AI-Powered Academic Workspace for Medical Students";

export const STUDY_TOPICS = [
  "Anatomy",
  "Physiology",
  "Pathology",
  "Pharmacology",
  "Clinical Cases",
  "Research",
] as const;

export type StudyTopic = (typeof STUDY_TOPICS)[number];

export const CASE_SPECIALTIES = [
  "Cardiology",
  "Pulmonology",
  "Neurology",
  "Gastroenterology",
  "Infectious Disease",
  "Emergency Medicine",
] as const;

export const CASE_DIFFICULTIES = [
  { id: "Pre-Clinical", hint: "Year 1–2" },
  { id: "Clinical Clerkship", hint: "Year 3–4" },
  { id: "Intern", hint: "Exam Prep" },
] as const;

export type CaseSpecialty = (typeof CASE_SPECIALTIES)[number];
export type CaseDifficulty = (typeof CASE_DIFFICULTIES)[number]["id"];
export type CaseStatus = "active" | "submitted";

export const RESEARCH_MODES = [
  { id: "synthesis", label: "Literature synthesis" },
  { id: "protocol", label: "Protocol outline" },
] as const;

export const STUDY_EXAMS = ["USMLE", "NEET-PG", "MBBS"] as const;

export type ResearchMode = (typeof RESEARCH_MODES)[number]["id"];
export type StudyKind = "flashcards" | "quiz";
export type StudyExam = (typeof STUDY_EXAMS)[number];

export type StudentSectionId =
  | "dashboard"
  | "documents"
  | "community"
  | "messages"
  | "analyser"
  | "search"
  | "cases"
  | "research"
  | "calendar"
  | "savedNotes"
  | "study"
  | "anatomy"
  | "assistant"
  | "settings";

export interface StudentPublicProfile {
  id: string;
  full_name: string;
  institution: string;
  course_year: string;
  interests: string[];
  privacy?: StudentPrivacySettings;
  is_faculty?: boolean;
  is_blocked?: boolean;
  can_message?: boolean;
  friendship_status?: "none" | "pending_sent" | "pending_received" | "accepted";
  friendship_request_id?: string | null;
}

export interface StudentBlockedUser {
  user_id: string;
  full_name: string;
  institution: string;
  course_year: string;
  has_avatar: boolean;
  scope: string;
  blocked_at: string | null;
}

export interface StudentFriendRequest {
  id: string;
  user_id: string;
  full_name: string;
  institution: string;
  course_year: string;
  created_at: string | null;
}

export interface StudentChatAttachment {
  kind: "pdf" | "note" | "video";
  filename: string;
  content_type: string;
  byte_size: number;
}

export interface StudentCommunityAttachment extends Omit<StudentChatAttachment, "kind"> {
  id: string;
  kind: StudentChatAttachment["kind"] | "image" | "document";
}

export interface StudentChatMediaAttachment extends Omit<StudentCommunityAttachment, "kind"> {
  kind: StudentCommunityAttachment["kind"] | "audio" | "voice";
  duration_ms?: number | null;
}

export interface StudentChatMessage {
  id: string;
  created_at: string | null;
  body: string | null;
  attachment: StudentChatAttachment | null;
  attachments?: StudentChatMediaAttachment[];
  author: StudentPublicProfile;
  topic: StudyTopic | null;
  saved: boolean;
  channel_id: string | null;
  channel_slug: string | null;
}

export interface StudentCommunityMessage extends StudentChatMessage {
  attachments?: StudentCommunityAttachment[];
  reply_to?: { id: string; author_name: string; preview: string } | null;
  forwarded?: boolean;
}

export interface StudentCommunityChannel {
  id: string;
  slug: string;
  name: string;
  kind: "general" | "specialty" | "private_group";
  specialty_tag: StudyTopic | string | null;
  joined: boolean;
  subtitle: string | null;
  my_role?: "owner" | "moderator" | "member" | null;
  join_policy?: "open" | "invite" | "request";
  invite_code?: string;
}

export interface StudentCommunityDirectory {
  general: StudentCommunityChannel[];
  study_specialties: StudentCommunityChannel[];
  private_groups: StudentCommunityChannel[];
  default_slug: string;
}

export interface StudentCommunityForwardTargets {
  students: StudentPublicProfile[];
  rooms: Pick<StudentCommunityChannel, "slug" | "name" | "kind">[];
}

export interface StudentWorkspace extends StudentPublicProfile {
  streak_days: number;
  login_days: string[];
  documents: number;
  saved_notes: number;
}

export interface StudentDirectThread {
  id: string;
  updated_at: string | null;
  classmate: StudentPublicProfile;
  preview: string;
  last_message_at: string | null;
  unread_count: number;
  last_seen_at: string | null;
  presence_expires_at: string | null;
  delivery_cursor: string | null;
  has_avatar: boolean;
}

export interface StudentDirectAttachment extends StudentChatMediaAttachment {
  duration_ms: number | null;
}

export interface StudentDirectMessage extends Omit<StudentChatMessage, "attachments"> {
  delivered_at: string | null;
  read_at: string | null;
  reply_to: { id: string; author_name: string; preview: string } | null;
  forwarded: boolean;
  attachments: StudentDirectAttachment[];
}

export interface StudentDirectPin {
  message_id: string;
  pinned_by: { id: string; full_name: string };
  pinned_at: string;
}

export interface StudentDirectConversation {
  messages: StudentDirectMessage[];
  pins: StudentDirectPin[];
}

export interface StudentAnalyserDocument {
  id: string;
  filename: string;
  kind: "pdf" | "note" | "image";
  content_type: string;
  byte_size: number;
  page_count: number | null;
  created_at: string | null;
}

export interface StudentLibraryDocument extends Omit<StudentAnalyserDocument, "kind"> {
  library_id: string;
  source: string;
  context: string;
  downloadable: boolean;
  kind: "pdf" | "note" | "image" | "video" | "audio" | "document";
}

export interface StudentAnalyserMessage {
  id: string;
  role: "user" | "assistant";
  body: string;
  created_at: string | null;
}

export interface StudentSearchSource {
  title: string;
  url: string;
  published: string | null;
}

export interface StudentSearchAnswer {
  point: string;
  source: StudentSearchSource;
}

export interface StudentSearchResponse {
  accepted: boolean;
  notice: string | null;
  query: string;
  answers: StudentSearchAnswer[];
}

export interface StudentCaseSummary {
  id: string;
  specialty: CaseSpecialty;
  difficulty: CaseDifficulty;
  status: CaseStatus;
  title: string;
  chief_complaint: string;
  updated_at: string | null;
}

export interface StudentCaseTurn {
  id: string;
  kind: "history" | "workup";
  prompt: string;
  response: string;
  created_at: string | null;
}

export interface StudentCaseSubmission {
  primary_diagnosis: string;
  differentials: string[];
  management_plan: string;
}

export interface StudentCaseDebrief {
  correct: string;
  missed_red_flags: string[];
  learning_points: string[];
  diagnosis: string;
  disclaimer: string;
}

export interface StudentCaseOpening {
  id: string;
  specialty: CaseSpecialty;
  difficulty: CaseDifficulty;
  status: CaseStatus;
  title: string;
  chief_complaint: string;
  opening: string;
  vitals: Record<string, string>;
  created_at: string | null;
  updated_at: string | null;
}

export interface StudentCaseDocument {
  id: string;
  filename: string;
  kind: "pdf" | "note" | "image";
  content_type: string;
  byte_size: number;
  body: string | null;
  updated_at: string | null;
}

export interface StudentCaseDetail extends StudentCaseOpening {
  turns: StudentCaseTurn[];
  submission: StudentCaseSubmission | null;
  debrief: StudentCaseDebrief | null;
  documents: StudentCaseDocument[];
}

export interface ResearchSource {
  title: string;
  url: string;
  published: string | null;
}

export interface ResearchClaim {
  text: string;
  source: ResearchSource;
}

export interface ResearchBrief {
  id: string;
  mode: ResearchMode;
  query: string;
  title: string;
  sources: ResearchSource[];
  body: {
    synthesis: {
      consensus: ResearchClaim[];
      controversies: ResearchClaim[];
      gaps: ResearchClaim[];
    } | null;
    protocol: {
      pico: {
        population: string;
        intervention: string;
        comparison: string;
        outcome: string;
      };
      sections: Array<{ heading: string; text: string; sources: ResearchSource[] }>;
    } | null;
  };
  disclaimer: string;
  created_at: string | null;
}

export interface ResearchBriefSummary {
  id: string;
  mode: ResearchMode;
  title: string;
  query: string;
  created_at: string | null;
}

export interface ResearchRun {
  accepted: boolean;
  notice: string | null;
  query: string;
  mode: ResearchMode;
  brief: ResearchBrief | null;
}

export interface StudyScore {
  correct: number;
  total: number;
}

export interface FlashCard {
  front: string;
  back: string;
  explanation: string;
}

export interface QuizCard {
  stem: string;
  options: string[];
}

export interface StudyDeck {
  id: string;
  kind: StudyKind;
  source: "topic" | "document";
  topic: string | null;
  document_id: string | null;
  exam: StudyExam | null;
  title: string;
  cards: FlashCard[] | QuizCard[];
  latest_score: StudyScore | null;
  missed: Array<Record<string, string | number>>;
  disclaimer: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface StudyDeckSummary {
  id: string;
  kind: StudyKind;
  title: string;
  source: "topic" | "document";
  exam: StudyExam | null;
  latest_score: StudyScore | null;
  updated_at: string | null;
}

export interface StudyRun {
  accepted: boolean;
  notice: string | null;
  deck: StudyDeck | null;
}

export interface AnatomyLandmark {
  id: string;
  name: string;
  position: [number, number, number];
}

export interface AnatomyMesh {
  kind: "sphere" | "ellipsoid" | "capsule";
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  layer: string;
}

export interface AnatomyStructure {
  id: string;
  name: string;
  layer: string;
  tissue: string;
  parent_id?: string;
  summary: string;
  location: string;
  origin: string;
  insertion: string;
  action: string;
  arterial_supply: string;
  venous_drainage: string;
  innervation: string;
  clinical_correlations: string;
  landmarks: AnatomyLandmark[];
  mesh: AnatomyMesh;
  system_id?: string;
}

export interface AnatomyRegionSummary {
  id: string;
  title: string;
  structure_count: number;
}

export interface AnatomyRegionDetail {
  id: string;
  title: string;
  summary: string;
  structures: AnatomyStructure[];
}

export interface AnatomySystemSummary {
  id: string;
  title: string;
  summary: string;
  layers: string[];
}

export interface AnatomySystemDetail extends AnatomySystemSummary {
  structures: AnatomyStructure[];
}

export interface AnatomyAnswer {
  accepted: boolean;
  notice: string | null;
  system_id: string;
  structure_id: string | null;
  question: string;
  answer: string | null;
  disclaimer: string | null;
}

export interface StudentPrivacySettings {
  show_institution: boolean;
  show_course_year: boolean;
  show_interests: boolean;
  allow_direct_messages: boolean;
}

export interface StudentSettingsData extends StudentPublicProfile {
  email: string | null;
  phone_e164: string | null;
  has_avatar: boolean;
  avatar_url: string | null;
  privacy: StudentPrivacySettings;
}

export interface CommunityJoinRequestItem {
  channel_id: string;
  channel_slug: string;
  channel_name: string;
  user_id: string;
  requester_name: string;
  requester_institution: string | null;
  requested_at: string | null;
}

export interface OutgoingJoinRequestItem {
  channel_id: string;
  channel_slug: string;
  channel_name: string;
  requested_at: string | null;
}

export interface CommunityNotificationItem {
  id: string;
  kind: "join_request" | "channel_message";
  title: string;
  subtitle: string;
  channel_slug: string;
  channel_name: string;
  created_at: string | null;
}


export type CommunityModerationTier = "safe" | "mild" | "moderate" | "severe" | "critical";
export type CommunityModerationFlag = {
  code: "community_moderation";
  case_id: string;
  category: string;
  severity: number;
  confidence: number | null;
  tier: CommunityModerationTier;
  points: number;
  explanation: string;
  rewrite: string | null;
};
export type CommunityModerationMe = {
  reports: Array<{
    id: string; case_id: string; channel_slug: string; reason: string; created_at: string;
    status: string; resolution: string | null;
  }>;
  violations: Array<{
    id: string; channel_slug: string; category: string; severity: number; points: number;
    created_at: string; expires_at: string; status: string; resolution: string | null; revoked: boolean;
  }>;
  restrictions: Array<{
    id: string; kind: string; channel_slug: string | null; starts_at: string; ends_at: string | null; reason: string;
  }>;
  active_points: number;
};
