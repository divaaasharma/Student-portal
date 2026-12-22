import apiClient from "./client";
import type {
  StudentAnalyserDocument,
  StudentLibraryDocument,
  StudentAnalyserMessage,
  StudentChatMessage,
  StudentCommunityChannel,
  StudentCommunityDirectory,
  StudentCommunityForwardTargets,
  StudentCommunityMessage,
  StudentDirectConversation,
  StudentDirectMessage,
  StudentDirectThread,
  StudentPublicProfile,
  StudentCaseDetail,
  StudentCaseDocument,
  StudentCaseOpening,
  StudentCaseSummary,
  StudentCaseTurn,
  ResearchBrief,
  ResearchBriefSummary,
  ResearchRun,
  StudentSearchResponse,
  StudyDeck,
  StudyDeckSummary,
  StudyRun,
  AnatomyAnswer,
  AnatomyRegionDetail,
  AnatomyRegionSummary,
  AnatomyStructure,
  AnatomySystemDetail,
  AnatomySystemSummary,
  StudentWorkspace,
  StudentPrivacySettings,
  StudentSettingsData,
  CommunityJoinRequestItem,
  OutgoingJoinRequestItem,
  CommunityNotificationItem,
  StudentBlockedUser,
  StudentFriendRequest,
} from "../pages/StudentPortal/types";

export async function fetchStudentMe(): Promise<StudentPublicProfile> {
  const response = await apiClient.get<StudentPublicProfile>("/api/student/me");
  return response.data;
}

export async function fetchBlockedUsers(): Promise<StudentBlockedUser[]> {
  const response = await apiClient.get<{ blocked: StudentBlockedUser[] }>("/api/student/blocks");
  return response.data.blocked ?? [];
}

export async function blockStudentUser(userId: string): Promise<void> {
  await apiClient.post("/api/student/blocks", { user_id: userId });
}

export async function unblockStudentUser(userId: string): Promise<void> {
  await apiClient.delete(`/api/student/blocks/${encodeURIComponent(userId)}`);
}

export async function fetchFriends(): Promise<StudentPublicProfile[]> {
  const response = await apiClient.get<{ friends: StudentPublicProfile[] }>("/api/student/friends");
  return response.data.friends ?? [];
}

export async function fetchFriendRequests(): Promise<{
  incoming: StudentFriendRequest[];
  outgoing: StudentFriendRequest[];
}> {
  const response = await apiClient.get<{
    incoming: StudentFriendRequest[];
    outgoing: StudentFriendRequest[];
  }>("/api/student/friends/requests");
  return response.data;
}

export async function sendFriendRequest(
  userId: string,
): Promise<{ id: string; status: string; user_id: string }> {
  const response = await apiClient.post<{ id: string; status: string; user_id: string }>(
    "/api/student/friends/requests",
    { user_id: userId },
  );
  return response.data;
}

export async function acceptFriendRequest(requestId: string): Promise<void> {
  await apiClient.post(`/api/student/friends/requests/${encodeURIComponent(requestId)}/accept`);
}

export async function declineFriendRequest(requestId: string): Promise<void> {
  await apiClient.post(`/api/student/friends/requests/${encodeURIComponent(requestId)}/decline`);
}

export async function cancelFriendRequest(requestId: string): Promise<void> {
  await apiClient.post(`/api/student/friends/requests/${encodeURIComponent(requestId)}/cancel`);
}

export async function unfriendStudent(userId: string): Promise<void> {
  await apiClient.delete(`/api/student/friends/${encodeURIComponent(userId)}`);
}

export async function fetchStudentSettings(): Promise<StudentSettingsData> {
  const response = await apiClient.get<StudentSettingsData>("/api/student/settings");
  return response.data;
}

export async function updateStudentSettings(payload: {
  full_name?: string;
  institution?: string;
  course_year?: string;
  interests?: string[];
  email?: string;
  phone_e164?: string;
  privacy?: Partial<StudentPrivacySettings>;
}): Promise<StudentSettingsData> {
  const response = await apiClient.patch<StudentSettingsData>("/api/student/settings", payload);
  return response.data;
}

export async function uploadStudentAvatar(file: File): Promise<StudentSettingsData> {
  const form = new FormData();
  form.append("file", file);
  const response = await apiClient.post<StudentSettingsData>("/api/student/settings/avatar", form);
  return response.data;
}

export async function fetchStudentAvatarBlob(): Promise<Blob> {
  const response = await apiClient.get<Blob>("/api/student/settings/avatar", {
    responseType: "blob",
  });
  return response.data;
}

export async function deleteStudentAvatar(): Promise<StudentSettingsData> {
  const response = await apiClient.delete<StudentSettingsData>("/api/student/settings/avatar");
  return response.data;
}

export async function fetchClassmate(studentId: string): Promise<StudentPublicProfile> {
  const response = await apiClient.get<StudentPublicProfile>(
    `/api/student/classmates/${encodeURIComponent(studentId)}`,
  );
  return response.data;
}

export async function fetchStudentWorkspace(): Promise<StudentWorkspace> {
  const response = await apiClient.get<StudentWorkspace>("/api/student/workspace", {
    headers: { "X-Timezone-Offset": String(new Date().getTimezoneOffset()) },
  });
  return response.data;
}

export async function fetchStudentCommunity(): Promise<StudentCommunityDirectory> {
  const response = await apiClient.get<StudentCommunityDirectory>("/api/student/community");
  return response.data;
}

export async function fetchCommunityJoinRequests(): Promise<{
  incoming: CommunityJoinRequestItem[];
  outgoing: OutgoingJoinRequestItem[];
}> {
  const response = await apiClient.get<{
    incoming: CommunityJoinRequestItem[];
    outgoing: OutgoingJoinRequestItem[];
  }>("/api/student/community/join-requests");
  return response.data;
}

export async function approveCommunityJoinRequest(slug: string, userId: string): Promise<void> {
  await apiClient.post(
    `/api/student/community/channels/${encodeURIComponent(slug)}/join-requests/${encodeURIComponent(userId)}/approve`,
  );
}

export async function rejectCommunityJoinRequest(slug: string, userId: string): Promise<void> {
  await apiClient.post(
    `/api/student/community/channels/${encodeURIComponent(slug)}/join-requests/${encodeURIComponent(userId)}/reject`,
  );
}

export async function fetchCommunityNotifications(): Promise<CommunityNotificationItem[]> {
  const response = await apiClient.get<{ notifications: CommunityNotificationItem[] }>(
    "/api/student/community/notifications",
  );
  return response.data.notifications;
}

export async function fetchChannelMessages(
  channelSlug: string,
  signal?: AbortSignal,
): Promise<{ channel: StudentCommunityChannel; messages: StudentCommunityMessage[] }> {
  const response = await apiClient.get<{
    channel: StudentCommunityChannel;
    messages: StudentCommunityMessage[];
  }>(`/api/student/community/channels/${encodeURIComponent(channelSlug)}/messages`, { signal });
  return response.data;
}

export async function createStudentCommunityGroup(payload: {
  name: string;
  specialty_tag?: string | null;
  institution_label?: string | null;
  join_policy?: string;
}): Promise<StudentCommunityChannel> {
  const response = await apiClient.post<StudentCommunityChannel>("/api/student/community/groups", payload);
  return response.data;
}

export async function createStudentSpecialty(name: string): Promise<StudentCommunityChannel> {
  const response = await apiClient.post<StudentCommunityChannel>("/api/student/community/specialties", {
    name,
  });
  return response.data;
}

export async function deleteStudentSpecialty(
  slug: string,
): Promise<{ deleted: boolean; archived: boolean; slug: string }> {
  const response = await apiClient.delete<{ deleted: boolean; archived: boolean; slug: string }>(
    `/api/student/community/specialties/${encodeURIComponent(slug)}`,
  );
  return response.data;
}

export async function joinStudentCommunityChannel(
  channelSlug: string,
  invite_code?: string | null,
): Promise<StudentCommunityChannel> {
  const response = await apiClient.post<StudentCommunityChannel>(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/join`,
    { invite_code: invite_code ?? null },
  );
  return response.data;
}

export async function fetchChannelForwardTargets(
  channelSlug: string, q: string, signal?: AbortSignal,
): Promise<StudentCommunityForwardTargets> {
  const response = await apiClient.get<StudentCommunityForwardTargets>(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/forward-targets`,
    { params: { q }, signal },
  );
  return response.data;
}

export async function forwardChannelMessage(
  channelSlug: string,
  messageId: string,
  payload: { recipient_ids: string[]; room_slugs: string[]; client_request_id: string },
  signal?: AbortSignal,
): Promise<void> {
  await apiClient.post(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/messages/${encodeURIComponent(messageId)}/forward`,
    payload,
    { signal, timeout: 120000 },
  );
}

export async function deleteChannelMessage(channelSlug: string, messageId: string, signal?: AbortSignal): Promise<void> {
  await apiClient.delete(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/messages/${encodeURIComponent(messageId)}`,
    { signal },
  );
}

export async function postChannelMessage(
  channelSlug: string,
  draft: {
    body: string;
    files: File[];
    clientMessageId: string;
    replyToId?: string;
    signal?: AbortSignal;
    onProgress?: (percent: number | null) => void;
  },
): Promise<StudentCommunityMessage> {
  const form = new FormData();
  form.append("body", draft.body);
  for (const file of draft.files) form.append("files", file);
  form.append("client_message_id", draft.clientMessageId);
  if (draft.replyToId) form.append("reply_to_id", draft.replyToId);
  const response = await apiClient.post<StudentCommunityMessage>(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/messages`,
    form,
    {
      timeout: 120000,
      signal: draft.signal,
      onUploadProgress: ({ loaded, total }) =>
        draft.onProgress?.(total ? Math.min(100, Math.floor(100 * loaded / total)) : null),
    },
  );
  return response.data;
}

export async function fetchChannelAttachment(
  channelSlug: string,
  messageId: string,
  attachmentId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await apiClient.get<Blob>(
    `/api/student/community/channels/${encodeURIComponent(channelSlug)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { responseType: "blob", timeout: 120000, signal },
  );
  return response.data;
}

export async function fetchStudentChat(topic?: string | null): Promise<StudentChatMessage[]> {
  const response = await apiClient.get<{ messages: StudentChatMessage[] }>("/api/student/chat", {
    params: topic ? { topic } : {},
  });
  return response.data.messages ?? [];
}

export async function fetchSavedStudentChat(signal?: AbortSignal): Promise<StudentChatMessage[]> {
  const response = await apiClient.get<{ messages: StudentChatMessage[] }>("/api/student/chat/saved", { signal });
  return response.data.messages ?? [];
}

export async function postStudentChat(
  body: string,
  file: File | null,
  topic: string,
): Promise<StudentChatMessage> {
  const form = new FormData();
  form.append("body", body);
  form.append("topic", topic);
  if (file) form.append("file", file);
  const response = await apiClient.post<StudentChatMessage>("/api/student/chat", form, {
    timeout: 120000,
  });
  return response.data;
}

export const STUDENT_WORKSPACE_CHANGED = "student-workspace-changed";

function notifyWorkspaceChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STUDENT_WORKSPACE_CHANGED));
  }
}

export async function pinStudentChat(messageId: string): Promise<StudentChatMessage> {
  const response = await apiClient.post<StudentChatMessage>(
    `/api/student/chat/${encodeURIComponent(messageId)}/pin`,
  );
  notifyWorkspaceChanged();
  return response.data;
}

export async function unpinStudentChat(messageId: string): Promise<StudentChatMessage> {
  const response = await apiClient.delete<StudentChatMessage>(
    `/api/student/chat/${encodeURIComponent(messageId)}/pin`,
  );
  notifyWorkspaceChanged();
  return response.data;
}

/** Bookmark a community room message (stored per user, works with Postgres chat). */
export async function pinCommunityMessage(messageId: string): Promise<StudentCommunityMessage> {
  const response = await apiClient.post<StudentCommunityMessage>(
    `/api/student/community/messages/${encodeURIComponent(messageId)}/pin`,
  );
  notifyWorkspaceChanged();
  return response.data;
}

export async function unpinCommunityMessage(messageId: string): Promise<StudentCommunityMessage> {
  const response = await apiClient.delete<StudentCommunityMessage>(
    `/api/student/community/messages/${encodeURIComponent(messageId)}/pin`,
  );
  notifyWorkspaceChanged();
  return response.data;
}

export async function fetchStudentAttachment(messageId: string, signal?: AbortSignal): Promise<Blob> {
  const response = await apiClient.get<Blob>(
    `/api/student/chat/attachments/${encodeURIComponent(messageId)}`,
    { responseType: "blob", timeout: 120000, signal },
  );
  return response.data;
}

export interface DirectoryFilters {
  q?: string;
  university?: string;
  course?: string;
  year?: string;
  location?: string;
  for_direct?: boolean;
}

export async function searchClassmates(
  input: string | DirectoryFilters,
): Promise<StudentPublicProfile[]> {
  const filters: DirectoryFilters = typeof input === "string" ? { q: input } : input;
  const params: Record<string, string> = {};
  if (filters.q?.trim()) params.q = filters.q.trim();
  if (filters.university?.trim()) params.university = filters.university.trim();
  if (filters.course?.trim()) params.course = filters.course.trim();
  if (filters.year?.trim()) params.year = filters.year.trim();
  if (filters.location?.trim()) params.location = filters.location.trim();
  if (filters.for_direct) params.for_direct = "true";
  const response = await apiClient.get<{ students: StudentPublicProfile[] }>("/api/student/directory", {
    params,
  });
  return response.data.students ?? [];
}

const directRoot = "/api/student/messages";
const directPath = (threadId: string) => `${directRoot}/${encodeURIComponent(threadId)}`;

export async function fetchDirectThreads(signal?: AbortSignal): Promise<StudentDirectThread[]> {
  const response = await apiClient.get<{ threads: StudentDirectThread[] }>(directRoot, { signal });
  return response.data.threads ?? [];
}

export async function openDirectThread(studentId: string): Promise<StudentDirectThread> {
  const response = await apiClient.post<StudentDirectThread>("/api/student/messages", {
    with: studentId,
  });
  return response.data;
}

export async function fetchDirectMessages(threadId: string, signal?: AbortSignal): Promise<StudentDirectConversation> {
  const response = await apiClient.get<StudentDirectConversation>(directPath(threadId), { signal });
  return { messages: response.data.messages ?? [], pins: response.data.pins ?? [] };
}

export async function updateDirectReceipts(
  threadId: string,
  receipts: { delivered_through?: string; read_ids?: string[] },
  signal?: AbortSignal,
): Promise<void> {
  await apiClient.post(`${directPath(threadId)}/receipts`, receipts, { signal });
}

export async function setDirectPin(threadId: string, messageId: string, pinned: boolean): Promise<void> {
  const url = `${directPath(threadId)}/pins/${encodeURIComponent(messageId)}`;
  if (pinned) await apiClient.put(url);
  else await apiClient.delete(url);
}

export async function forwardDirectMessage(
  threadId: string, messageId: string, recipientIds: string[], clientRequestId: string,
): Promise<void> {
  await apiClient.post(`${directPath(threadId)}/forward`, {
    message_id: messageId,
    recipient_ids: recipientIds,
    client_request_id: clientRequestId,
  });
}

export async function openDirectRealtimeUrl(signal: AbortSignal): Promise<string> {
  const { data } = await apiClient.post<{ ticket: string }>(`${directRoot}/realtime/ticket`, undefined, { signal });
  const url = new URL(apiClient.getUri({ url: `${directRoot}/ws` }), window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("ticket", data.ticket);
  return url.href;
}

export async function deleteDirectMessage(threadId: string, messageId: string): Promise<void> {
  await apiClient.delete(
    `/api/student/messages/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
  );
}

/** Remove this personal chat from the current student's list (hide for me). */
export async function deleteDirectThread(threadId: string): Promise<void> {
  await apiClient.delete(directPath(threadId));
}

export async function startDirectVideoCall(threadId: string): Promise<{
  token: string;
  livekitUrl: string;
  roomName: string;
}> {
  const response = await apiClient.post<{
    token: string;
    livekit_url: string;
    room_name: string;
  }>(`/api/student/messages/${encodeURIComponent(threadId)}/video`);
  return {
    token: response.data.token,
    livekitUrl: response.data.livekit_url,
    roomName: response.data.room_name,
  };
}

export async function postDirectMessage(
  threadId: string,
  draft: {
    body: string;
    files: File[];
    replyToId?: string;
    voiceDurationMs?: number;
    clientMessageId: string;
    signal: AbortSignal;
    onProgress: (progress: number | null) => void;
  },
): Promise<StudentDirectMessage> {
  const form = new FormData();
  form.append("body", draft.body);
  for (const file of draft.files) form.append("files", file);
  if (draft.replyToId) form.append("reply_to_id", draft.replyToId);
  if (draft.voiceDurationMs !== undefined) form.append("voice_duration_ms", String(draft.voiceDurationMs));
  form.append("client_message_id", draft.clientMessageId);
  const response = await apiClient.post<StudentDirectMessage>(directPath(threadId), form, {
    timeout: 120000,
    signal: draft.signal,
    onUploadProgress: ({ loaded, total }) => draft.onProgress(total ? Math.min(100, Math.floor(100 * loaded / total)) : null),
  });
  return response.data;
}

export async function fetchAnalyserDocuments(): Promise<StudentAnalyserDocument[]> {
  const response = await apiClient.get<{ documents: StudentAnalyserDocument[] }>(
    "/api/student/analyser/documents",
  );
  return response.data.documents ?? [];
}

export async function fetchAllStudentDocuments(): Promise<StudentLibraryDocument[]> {
  const response = await apiClient.get<{ documents: StudentLibraryDocument[] }>("/api/student/documents");
  return response.data.documents ?? [];
}

export async function fetchStudentLibraryFile(libraryId: string): Promise<Blob> {
  const response = await apiClient.get<Blob>(`/api/student/documents/${encodeURIComponent(libraryId)}/file`, {
    responseType: "blob",
    timeout: 120000,
  });
  return response.data;
}

export async function uploadAnalyserDocument(file: File): Promise<StudentAnalyserDocument> {
  const form = new FormData();
  form.append("file", file);
  const response = await apiClient.post<StudentAnalyserDocument>("/api/student/analyser/documents", form, {
    timeout: 120000,
  });
  return response.data;
}

export async function uploadAnalyserUrl(url: string): Promise<StudentAnalyserDocument> {
  const response = await apiClient.post<StudentAnalyserDocument>(
    "/api/student/analyser/url",
    { url },
    { timeout: 30000 },
  );
  return response.data;
}

export async function fetchAnalyserDocument(
  documentId: string,
): Promise<{ document: StudentAnalyserDocument; messages: StudentAnalyserMessage[] }> {
  const response = await apiClient.get(`/api/student/analyser/documents/${encodeURIComponent(documentId)}`);
  return response.data;
}

export async function deleteAnalyserDocument(documentId: string): Promise<void> {
  await apiClient.delete(`/api/student/analyser/documents/${encodeURIComponent(documentId)}`);
}

export async function fetchAnalyserFile(documentId: string): Promise<Blob> {
  const response = await apiClient.get<Blob>(
    `/api/student/analyser/documents/${encodeURIComponent(documentId)}/file`,
    { responseType: "blob", timeout: 120000 },
  );
  return response.data;
}

export async function askAnalyserDocument(
  documentId: string,
  question: string,
): Promise<StudentAnalyserMessage[]> {
  const response = await apiClient.post<{ messages: StudentAnalyserMessage[] }>(
    `/api/student/analyser/documents/${encodeURIComponent(documentId)}/questions`,
    { question },
  );
  return response.data.messages ?? [];
}

export async function postStudentMedicalSearch(query: string): Promise<StudentSearchResponse> {
  const response = await apiClient.post<StudentSearchResponse>(
    "/api/student/search",
    { query },
    { timeout: 120000 },
  );
  return response.data;
}

export async function fetchStudentCases(): Promise<StudentCaseSummary[]> {
  const response = await apiClient.get<{ cases: StudentCaseSummary[] }>("/api/student/cases");
  return response.data.cases ?? [];
}

export async function createStudentCase(
  specialty: string,
  difficulty: string,
): Promise<StudentCaseOpening> {
  const response = await apiClient.post<StudentCaseOpening>(
    "/api/student/cases",
    { specialty, difficulty },
    { timeout: 120000 },
  );
  return response.data;
}

export async function fetchStudentCase(caseId: string): Promise<StudentCaseDetail> {
  const response = await apiClient.get<StudentCaseDetail>(
    `/api/student/cases/${encodeURIComponent(caseId)}`,
  );
  return response.data;
}

export async function postStudentCaseHistory(caseId: string, prompt: string): Promise<StudentCaseTurn> {
  const response = await apiClient.post<{ turn: StudentCaseTurn }>(
    `/api/student/cases/${encodeURIComponent(caseId)}/history`,
    { prompt },
    { timeout: 120000 },
  );
  return response.data.turn;
}

export async function postStudentCaseWorkup(caseId: string, prompt: string): Promise<StudentCaseTurn> {
  const response = await apiClient.post<{ turn: StudentCaseTurn }>(
    `/api/student/cases/${encodeURIComponent(caseId)}/workup`,
    { prompt },
    { timeout: 120000 },
  );
  return response.data.turn;
}

export async function uploadStudentCaseDocument(caseId: string, file: File): Promise<StudentCaseDocument> {
  const form = new FormData();
  form.append("file", file);
  const response = await apiClient.post<{ document: StudentCaseDocument }>(
    `/api/student/cases/${encodeURIComponent(caseId)}/documents`,
    form,
    { timeout: 120000 },
  );
  return response.data.document;
}

export async function replaceStudentCaseDocument(
  caseId: string,
  documentId: string,
  file: File,
): Promise<StudentCaseDocument> {
  const form = new FormData();
  form.append("file", file);
  const response = await apiClient.post<{ document: StudentCaseDocument }>(
    `/api/student/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}/file`,
    form,
    { timeout: 120000 },
  );
  return response.data.document;
}

export async function updateStudentCaseDocument(
  caseId: string,
  documentId: string,
  payload: { filename?: string; body?: string },
): Promise<StudentCaseDocument> {
  const response = await apiClient.patch<{ document: StudentCaseDocument }>(
    `/api/student/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`,
    payload,
  );
  return response.data.document;
}

export async function deleteStudentCaseDocument(caseId: string, documentId: string): Promise<void> {
  await apiClient.delete(
    `/api/student/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`,
  );
}

export async function submitStudentCase(
  caseId: string,
  primaryDiagnosis: string,
  differentials: string[],
  managementPlan: string,
): Promise<StudentCaseDetail> {
  const response = await apiClient.post<StudentCaseDetail>(
    `/api/student/cases/${encodeURIComponent(caseId)}/submit`,
    {
      primary_diagnosis: primaryDiagnosis,
      differentials,
      management_plan: managementPlan,
    },
    { timeout: 120000 },
  );
  return response.data;
}

export async function createResearchBrief(query: string, mode: string): Promise<ResearchRun> {
  const response = await apiClient.post<ResearchRun>(
    "/api/student/research",
    { query, mode },
    { timeout: 120000 },
  );
  return response.data;
}

export async function fetchResearchBriefs(): Promise<ResearchBriefSummary[]> {
  const response = await apiClient.get<{ briefs: ResearchBriefSummary[] }>("/api/student/research/briefs");
  return response.data.briefs ?? [];
}

export async function fetchResearchBrief(briefId: string): Promise<ResearchBrief> {
  const response = await apiClient.get<ResearchBrief>(
    `/api/student/research/briefs/${encodeURIComponent(briefId)}`,
  );
  return response.data;
}

export async function deleteResearchBrief(briefId: string): Promise<void> {
  await apiClient.delete(`/api/student/research/briefs/${encodeURIComponent(briefId)}`);
}

export type EvidenceProfile = {
  full_name: string | null;
  institution: string | null;
  course_year: string | null;
  interests: string[];
};

export type EvidenceWork = {
  openalex_id: string;
  title: string;
  year: number | null;
  doi: string | null;
  landing_url: string | null;
  is_preprint: boolean;
};

export type EvidenceClaim = {
  id?: string;
  label: "published_finding" | "author_interpretation" | "ai_idea" | "unsupported";
  text: string;
  quote: string | null;
  reason: string | null;
  openalex_id: string | null;
};

export type EvidenceSession = {
  id: string;
  question: string;
  profile: EvidenceProfile;
  works: EvidenceWork[];
  claims: EvidenceClaim[];
  appraisal?: {
    supported: EvidenceClaim[];
    ideas: EvidenceClaim[];
    unsupported: EvidenceClaim[];
  };
};

export async function fetchEvidenceProfile(): Promise<EvidenceProfile> {
  const response = await apiClient.get<EvidenceProfile>("/api/student/evidence/profile");
  return response.data;
}

export async function createEvidenceSession(question: string): Promise<EvidenceSession> {
  const response = await apiClient.post<EvidenceSession>("/api/student/evidence/sessions", { question });
  return response.data;
}

export async function searchEvidencePapers(sessionId: string): Promise<EvidenceWork[]> {
  const response = await apiClient.post<{ works: EvidenceWork[] }>(
    `/api/student/evidence/sessions/${encodeURIComponent(sessionId)}/search`,
    {},
    { timeout: 120000 },
  );
  return response.data.works ?? [];
}

export async function attachEvidencePapers(sessionId: string, openalexIds: string[]): Promise<EvidenceSession> {
  const response = await apiClient.post<EvidenceSession>(
    `/api/student/evidence/sessions/${encodeURIComponent(sessionId)}/works`,
    { openalex_ids: openalexIds },
  );
  return response.data;
}

export async function askEvidenceSession(
  sessionId: string,
  question: string,
  openalexIds: string[],
): Promise<EvidenceSession> {
  const response = await apiClient.post<EvidenceSession>(
    `/api/student/evidence/sessions/${encodeURIComponent(sessionId)}/ask`,
    { question, openalex_ids: openalexIds },
    { timeout: 120000 },
  );
  return response.data;
}

export async function askEvidenceByVoice(
  sessionId: string,
  audio: Blob,
  openalexIds: string[],
  language: "en" | "hi",
): Promise<{ transcript: string; spoken_text: string; session: EvidenceSession }> {
  const body = new FormData();
  body.append("audio", audio, "clip.webm");
  body.append("openalex_ids", openalexIds.join(","));
  body.append("language", language);
  const response = await apiClient.post(
    `/api/student/evidence/sessions/${encodeURIComponent(sessionId)}/voice`,
    body,
    { timeout: 120000 },
  );
  return response.data;
}

export type ResearchCompanionTimeline = {
  plan: { specialty: string; cadence_days: number; approved: boolean; voice_opt_in: boolean; next_run_at: string | null };
  latest_report: {
    id: string;
    specialty: string;
    created_at: string | null;
    body: {
      note: string;
      findings: Array<{ text: string; quote: string | null; openalex_id: string | null }>;
      interpretations: Array<{ text: string; quote: string | null }>;
      ideas: Array<{ text: string }>;
    };
  } | null;
  upcoming_appointments: Array<{ id: string; title: string; starts_at: string; location: string | null }>;
  events: Array<{ id: string; kind: string; title: string; detail: string | null; occurs_at: string }>;
};

export async function fetchResearchCompanion(): Promise<ResearchCompanionTimeline> {
  const response = await apiClient.get<ResearchCompanionTimeline>("/api/student/research-companion/timeline");
  return response.data;
}

export async function saveResearchPlan(payload: {
  specialty: string;
  cadence_days: number;
  voice_opt_in: boolean;
  approved: boolean;
}): Promise<ResearchCompanionTimeline["plan"]> {
  const response = await apiClient.put("/api/student/research-companion/plan", payload);
  return response.data;
}

export async function addClinicReminder(payload: { title: string; starts_at: string; location?: string }): Promise<void> {
  await apiClient.post("/api/student/research-companion/appointments", payload);
}

export type StudentAvaReply = {
  text: string;
  tools_used: string[];
  pending_confirmation: { summary: string; token: string } | null;
  transcript?: string;
  citations?: Array<{ title: string; url: string | null }>;
  learning?: { weak_topics: string[] } | null;
};

export async function sendStudentAva(
  message: string,
  confirmationToken?: string,
  activeFiles?: string[],
  language: "en" | "hi" | "hinglish" | "el" | "es" | "auto" = "en",
): Promise<StudentAvaReply> {
  const response = await apiClient.post<StudentAvaReply>("/api/student/assistant/chat", {
    message,
    confirmation_token: confirmationToken ?? null,
    active_files: activeFiles ?? [],
    language,
  });
  return response.data;
}

export async function sendStudentAvaVoice(
  audio: Blob,
  language: "en" | "hi" | "hinglish" | "el" | "es" | "auto",
  activeFiles?: string[],
): Promise<StudentAvaReply> {
  const body = new FormData();
  const kind = (audio.type || "").toLowerCase();
  const filename = kind.includes("mp4") || kind.includes("m4a") ? "clip.m4a" : kind.includes("ogg") ? "clip.ogg" : "clip.webm";
  body.append("audio", audio, filename);
  body.append("language", language);
  body.append("active_files", JSON.stringify(activeFiles ?? []));
  const response = await apiClient.post<StudentAvaReply>("/api/student/assistant/voice", body, { timeout: 120000 });
  return response.data;
}

export async function sendStudentAvaPhoto(photo: File, message: string): Promise<StudentAvaReply> {
  const body = new FormData();
  body.append("photo", photo);
  if (message.trim()) body.append("message", message.trim());
  const response = await apiClient.post<StudentAvaReply>("/api/student/assistant/photo", body, { timeout: 120000 });
  return response.data;
}

export type LectureNoteSummary = {
  id: string;
  title: string;
  source_kind: string;
  filename: string;
  created_at: string | null;
  assistant_text?: string;
  notes: {
    title?: string;
    topics?: Array<{
      name: string;
      definition: string;
      explanation: string;
      examples: string[];
      questions: Array<{ prompt: string; answer: string }>;
    }>;
  };
};

export async function fetchLectureNotes(): Promise<LectureNoteSummary[]> {
  const response = await apiClient.get<{ notes: LectureNoteSummary[] }>("/api/student/assistant/notes");
  return response.data.notes ?? [];
}

export async function uploadLectureNotes(file: File): Promise<LectureNoteSummary> {
  const body = new FormData();
  body.append("file", file);
  const response = await apiClient.post<LectureNoteSummary>("/api/student/assistant/notes", body, { timeout: 300000 });
  return response.data;
}

export async function deleteLectureNote(noteId: string): Promise<void> {
  await apiClient.delete(`/api/student/assistant/notes/${encodeURIComponent(noteId)}`);
}

export async function speakStudentAva(text: string, language: "en" | "hi" | "hinglish" | "el" | "es" | "auto"): Promise<Blob> {
  const response = await apiClient.post("/api/student/assistant/speak", { text, language }, { responseType: "blob", timeout: 60000 });
  const blob = response.data as Blob;
  const contentType = String(response.headers?.["content-type"] || blob?.type || "").toLowerCase();
  // Server returns JSON (501/502) when cloud TTS is unavailable — treat as failure so UI uses browser voice.
  if (!blob || blob.size < 64 || contentType.includes("application/json") || contentType.includes("text/")) {
    throw new Error("Cloud TTS unavailable");
  }
  return blob;
}

export async function uploadEvidencePdf(sessionId: string, openalexId: string, file: File): Promise<EvidenceSession> {
  const body = new FormData();
  body.append("openalex_id", openalexId);
  body.append("file", file);
  const response = await apiClient.post<EvidenceSession>(
    `/api/student/evidence/sessions/${encodeURIComponent(sessionId)}/pdf`,
    body,
    { timeout: 120000 },
  );
  return response.data;
}

export async function fetchStudyDecks(): Promise<StudyDeckSummary[]> {
  const response = await apiClient.get<{ decks: StudyDeckSummary[] }>("/api/student/study/decks");
  return response.data.decks ?? [];
}

export async function createStudyDeck(payload: {
  kind: string;
  topic?: string;
  document_id?: string;
  exam?: string;
}): Promise<StudyRun> {
  const response = await apiClient.post<StudyRun>("/api/student/study/decks", payload, { timeout: 120000 });
  return response.data;
}

export async function fetchStudyDeck(deckId: string): Promise<StudyDeck> {
  const response = await apiClient.get<StudyDeck>(`/api/student/study/decks/${encodeURIComponent(deckId)}`);
  return response.data;
}

export async function deleteStudyDeck(deckId: string): Promise<void> {
  await apiClient.delete(`/api/student/study/decks/${encodeURIComponent(deckId)}`);
}

export async function submitStudyAttempt(
  deckId: string,
  payload: { answers?: number[]; marks?: Array<{ index: number; known: boolean }> },
): Promise<StudyDeck> {
  const response = await apiClient.post<StudyDeck>(
    `/api/student/study/decks/${encodeURIComponent(deckId)}/attempts`,
    payload,
  );
  return response.data;
}

export async function fetchAnatomyRegions(): Promise<AnatomyRegionSummary[]> {
  const response = await apiClient.get<{ regions: AnatomyRegionSummary[] }>("/api/student/anatomy/regions");
  return response.data.regions ?? [];
}

export async function fetchAnatomyRegion(regionId: string): Promise<AnatomyRegionDetail> {
  const response = await apiClient.get<AnatomyRegionDetail>(
    `/api/student/anatomy/regions/${encodeURIComponent(regionId)}`,
  );
  return response.data;
}

export async function fetchAnatomySystems(): Promise<AnatomySystemSummary[]> {
  const response = await apiClient.get<{ systems: AnatomySystemSummary[] }>("/api/student/anatomy/systems");
  return response.data.systems ?? [];
}

export async function fetchAnatomySystem(systemId: string): Promise<AnatomySystemDetail> {
  const response = await apiClient.get<AnatomySystemDetail>(
    `/api/student/anatomy/systems/${encodeURIComponent(systemId)}`,
  );
  return response.data;
}

export async function fetchAnatomyStructure(systemId: string, structureId: string): Promise<AnatomyStructure> {
  const response = await apiClient.get<AnatomyStructure>(
    `/api/student/anatomy/systems/${encodeURIComponent(systemId)}/structures/${encodeURIComponent(structureId)}`,
  );
  return response.data;
}

export async function askAnatomy(payload: {
  system_id: string;
  structure_id?: string | null;
  question: string;
}): Promise<AnatomyAnswer> {
  const response = await apiClient.post<AnatomyAnswer>("/api/student/anatomy/ask", payload, { timeout: 120000 });
  return response.data;
}

export async function fetchDirectAttachment(
  threadId: string, messageId: string, attachmentId: string, signal?: AbortSignal,
): Promise<Blob> {
  const response = await apiClient.get<Blob>(
    `${directPath(threadId)}/attachments/${encodeURIComponent(messageId)}/${encodeURIComponent(attachmentId)}`,
    { responseType: "blob", timeout: 120000, signal },
  );
  return response.data;
}

export async function fetchDirectAvatar(threadId: string, signal?: AbortSignal): Promise<Blob> {
  return (await apiClient.get<Blob>(`${directPath(threadId)}/avatar`, { responseType: "blob", signal })).data;
}

export {
  appealCommunityCase,
  COMMUNITY_MODERATION_WS_PATH,
  fetchCommunityModeration,
  readModerationWarning,
  reportCommunityMessage,
  reportReasons,
  reviewCommunityCase,
  setCommunityModerationPreference,
} from "./communityModeration";
export type {
  CommunityModerationHistory,
  CommunityModerationReport,
  CommunityModerationWarning,
  CommunityPreferenceKind,
  CommunityReportReason,
  CommunityViolation,
} from "./communityModeration";
