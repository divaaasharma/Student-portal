export type AvaTurn = { id: string; role: "assistant" | "user"; content: string };
export type AvaPending = { summary: string; token: string } | null;

export type AvaChatSession = {
  id: string;
  title: string;
  updatedAt: string;
  turns: AvaTurn[];
  pending?: AvaPending;
  customTitle?: string;
  pinned?: boolean;
  archived?: boolean;
};

export type AvaPanelSide = "left" | "right";

export type AvaChatStore = {
  sessions: AvaChatSession[];
  activeId: string | null;
};

export const AVA_WELCOME =
  "Hi — I'm Ava, your sweet study companion on DKAI. Upload a lecture video, PDF, or Word notes and I’ll gently turn them into topics, definitions, examples, explanations, and questions. Then say “quiz me” or “my notes”. Photograph a paper if you want me to read it. I don’t diagnose, read ECGs, or interpret scans — just warm, steady study help.\n\nPress upload for a lecture, the microphone to record, or the camera for a photo. Use ⋯ to change language.";

export const AVA_UNTITLED = "Untitled Chat";
const MAX_SESSIONS = 50;

export function avaStorageKey(userId: string): string {
  return `dkai:student:ava-chats:${userId || "guest"}`;
}

export function avaPanelSideKey(userId: string): string {
  return `dkai:student:ava-panel-side:${userId || "guest"}`;
}

export function readAvaPanelSide(userId: string): AvaPanelSide {
  try {
    return window.localStorage.getItem(avaPanelSideKey(userId)) === "left" ? "left" : "right";
  } catch {
    return "right";
  }
}

export function writeAvaPanelSide(userId: string, side: AvaPanelSide): void {
  try {
    window.localStorage.setItem(avaPanelSideKey(userId), side);
  } catch {
    /* quota / private mode */
  }
}

export function newAvaId(): string {
  return crypto.randomUUID?.() ?? `ava-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function welcomeTurns(): AvaTurn[] {
  return [{ id: "welcome", role: "assistant", content: AVA_WELCOME }];
}

export function hasUserTurn(turns: AvaTurn[]): boolean {
  return turns.some((turn) => turn.role === "user" && turn.content.trim());
}

export function titleFromTurns(turns: AvaTurn[]): string {
  const first = turns.find((turn) => turn.role === "user" && turn.content.trim());
  if (!first) return AVA_UNTITLED;
  const text = first.content.replace(/\s+/g, " ").trim();
  return text.length > 48 ? `${text.slice(0, 45).trimEnd()}…` : text;
}

export function sortAvaSessions(sessions: AvaChatSession[]): AvaChatSession[] {
  return [...sessions].sort((a, b) => {
    const pin = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pin) return pin;
    return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  });
}

export function upsertAvaSession(sessions: AvaChatSession[], session: AvaChatSession): AvaChatSession[] {
  const previous = sessions.find((row) => row.id === session.id);
  const customTitle = session.customTitle ?? previous?.customTitle;
  const merged: AvaChatSession = {
    ...previous,
    ...session,
    customTitle,
    pinned: session.pinned ?? previous?.pinned,
    archived: session.archived ?? previous?.archived,
    title: customTitle?.trim() || session.title,
  };
  const others = sessions.filter((row) => row.id !== session.id);
  return sortAvaSessions([merged, ...others]).slice(0, MAX_SESSIONS);
}

export function readAvaStore(userId: string): AvaChatStore {
  try {
    const raw = window.localStorage.getItem(avaStorageKey(userId));
    if (!raw) return { sessions: [], activeId: null };
    const parsed = JSON.parse(raw) as Partial<AvaChatStore>;
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions.filter(isAvaSession)
      : [];
    const activeId = typeof parsed.activeId === "string" ? parsed.activeId : null;
    return { sessions, activeId };
  } catch {
    return { sessions: [], activeId: null };
  }
}

export function writeAvaStore(userId: string, store: AvaChatStore): void {
  try {
    window.localStorage.setItem(avaStorageKey(userId), JSON.stringify(store));
  } catch {
    /* quota / private mode */
  }
}

function isAvaSession(value: unknown): value is AvaChatSession {
  if (!value || typeof value !== "object") return false;
  const row = value as AvaChatSession;
  return typeof row.id === "string" && typeof row.title === "string"
    && typeof row.updatedAt === "string" && Array.isArray(row.turns);
}
