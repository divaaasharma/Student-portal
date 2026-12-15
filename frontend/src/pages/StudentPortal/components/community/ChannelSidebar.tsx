import React, { useCallback, useEffect, useState } from "react";
import { Hash, Lock, MessageCircle, Plus, Trash2, Users } from "lucide-react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  createStudentCommunityGroup,
  createStudentSpecialty,
  deleteStudentSpecialty,
  fetchStudentCommunity,
  joinStudentCommunityChannel,
} from "../../../../api/student";
import { useStudentSession } from "../../session";
import type { StudentCommunityDirectory } from "../../types";
import { STUDENT_PATHS } from "../../routes";
import { STUDY_TOPICS } from "../../types";

const hiddenStorageKey = (userId?: string | null) =>
  `dkai:student:hidden-specialties:${userId || "default"}`;

const readHiddenSlugs = (key: string): string[] => {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

const sectionTitle = "text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--sp-ink-soft)]";

const rowClass = ({ isActive }: { isActive: boolean }) =>
  [
    "flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold",
    isActive
      ? "bg-[var(--sp-action-soft)] text-[var(--sp-action-soft-ink)]"
      : "text-[var(--sp-ink)] hover:bg-[var(--sp-bg)]",
  ].join(" ");

const ChannelSidebar: React.FC<{ onNavigate?: () => void; searchQuery?: string }> = ({
  onNavigate,
  searchQuery = "",
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { profile } = useStudentSession();
  const hiddenKey = hiddenStorageKey(profile?.id);
  const [dir, setDir] = useState<StudentCommunityDirectory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hiddenSlugs, setHiddenSlugs] = useState<string[]>(() => readHiddenSlugs(hiddenKey));
  const [specialtyOpen, setSpecialtyOpen] = useState(false);
  const [specialtyName, setSpecialtyName] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupTopic, setGroupTopic] = useState<string>("");
  const [joinSlug, setJoinSlug] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setHiddenSlugs(readHiddenSlugs(hiddenKey));
  }, [hiddenKey]);

  const hideSpecialtySlug = (slug: string) => {
    setHiddenSlugs((prev) => {
      if (prev.includes(slug)) return prev;
      const next = [...prev, slug];
      try {
        window.localStorage.setItem(hiddenKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const reload = useCallback(() => {
    fetchStudentCommunity()
      .then((data) => {
        setDir(data);
      })
      .catch(() => setError("Channels could not be loaded."));
  }, []);

  useEffect(() => {
    reload();
    const onRefresh = () => reload();
    window.addEventListener("dkai:community-refresh", onRefresh);
    return () => window.removeEventListener("dkai:community-refresh", onRefresh);
  }, [reload]);

  if (error) {
    return <p className="p-3 text-sm text-[var(--sp-ink-soft)]">{error}</p>;
  }
  if (!dir) {
    return <p className="p-3 text-sm text-[var(--sp-ink-soft)]">Loading channels…</p>;
  }

  const ChannelRow = ({ slug, name, kind }: { slug: string; name: string; kind: string }) => (
    <NavLink
      to={`${STUDENT_PATHS.community}/${slug}`}
      className={rowClass}
      onClick={onNavigate}
    >
      {kind === "private_group" ? (
        <Lock size={15} className="shrink-0 opacity-70" />
      ) : (
        <Hash size={15} className="shrink-0 opacity-70" />
      )}
      <span className="truncate">{name}</span>
    </NavLink>
  );

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (ch: { name: string; slug: string; specialty_tag?: string | null }) =>
    !q ||
    ch.name.toLowerCase().includes(q) ||
    ch.slug.toLowerCase().includes(q) ||
    (ch.specialty_tag || "").toLowerCase().includes(q);

  const visibleGeneral = dir.general.filter(matchesQuery);
  const visibleSpecialties = dir.study_specialties.filter(
    (ch) => !hiddenSlugs.includes(ch.slug) && matchesQuery(ch),
  );
  const visibleGroups = dir.private_groups.filter(matchesQuery);

  return (
    <aside aria-label="Community rooms" className="flex h-full min-h-0 w-full flex-col border-[var(--sp-line)] bg-[var(--sp-surface)] md:border-r">
      <div className="border-b border-[var(--sp-line)] px-3 py-3">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[var(--sp-action)]">Communities</p>
        <p className="mt-0.5 text-sm font-semibold text-[var(--sp-ink)]">Rooms & specialties</p>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
        <section>
          <p className={`${sectionTitle} px-2 pb-1`}>General</p>
          <div className="space-y-0.5">
            {visibleGeneral.map((ch) => (
              <ChannelRow key={ch.id} slug={ch.slug} name={ch.name} kind={ch.kind} />
            ))}
          </div>
        </section>
        <section>
          <div className="flex items-center justify-between px-2 pb-1">
            <p className={sectionTitle}>Study specialties</p>
            <button
              type="button"
              className="rounded-md p-1 text-[var(--sp-action)] hover:bg-[var(--sp-bg)]"
              aria-label="Add specialty"
              onClick={() => setSpecialtyOpen((v) => !v)}
            >
              <Plus size={14} />
            </button>
          </div>
          {specialtyOpen && (
            <form
              className="mb-2 space-y-2 rounded-lg border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2"
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = specialtyName.trim();
                if (busy || trimmed.length < 2) return;
                setBusy(true);
                createStudentSpecialty(trimmed)
                  .then((ch) => {
                    setSpecialtyOpen(false);
                    setSpecialtyName("");
                    reload();
                    navigate(`${STUDENT_PATHS.community}/${ch.slug}`);
                  })
                  .catch(() => setError("Could not create specialty."))
                  .finally(() => setBusy(false));
              }}
            >
              <input
                className="w-full rounded-md border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-1 text-xs"
                placeholder="Specialty name"
                value={specialtyName}
                onChange={(e) => setSpecialtyName(e.target.value)}
              />
              <button
                type="submit"
                disabled={busy || specialtyName.trim().length < 2}
                className="w-full rounded-md bg-[var(--sp-action)] px-2 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                Add specialty
              </button>
            </form>
          )}
          <div className="space-y-0.5">
            {visibleSpecialties.map((ch) => (
                <div key={ch.id} className="group flex items-center gap-1">
                  <div className="min-w-0 flex-1">
                    <ChannelRow slug={ch.slug} name={ch.name} kind={ch.kind} />
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${ch.name}`}
                    title={`Remove ${ch.name}`}
                    disabled={busy}
                    className="shrink-0 rounded-md p-1.5 text-[var(--sp-ink-soft)] opacity-70 hover:bg-[var(--sp-bg)] hover:text-red-600 hover:opacity-100 disabled:opacity-40"
                    onClick={() => {
                      setBusy(true);
                      deleteStudentSpecialty(ch.slug)
                        .then(() => {
                          hideSpecialtySlug(ch.slug);
                          reload();
                          if (location.pathname.endsWith(`/${ch.slug}`)) {
                            navigate(`${STUDENT_PATHS.community}/general`, { replace: true });
                          }
                        })
                        .catch(() => setError("Could not remove specialty."))
                        .finally(() => setBusy(false));
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
          </div>
        </section>
        <section>
          <div className="flex items-center justify-between px-2 pb-1">
            <p className={sectionTitle}>Study groups</p>
            <button
              type="button"
              className="rounded-md p-1 text-[var(--sp-action)] hover:bg-[var(--sp-bg)]"
              aria-label="Create group"
              onClick={() => setCreateOpen((v) => !v)}
            >
              <Plus size={14} />
            </button>
          </div>
          {createOpen && (
            <div className="mb-2 space-y-2 rounded-lg border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2">
              <input
                className="w-full rounded-md border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-1 text-xs"
                placeholder="Group name"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
              />
              <select
                className="w-full rounded-md border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-1 text-xs"
                value={groupTopic}
                onChange={(e) => setGroupTopic(e.target.value)}
              >
                <option value="">Specialty (optional)</option>
                {STUDY_TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || groupName.trim().length < 3}
                className="w-full rounded-md bg-[var(--sp-action)] px-2 py-1 text-xs font-semibold text-white disabled:opacity-50"
                onClick={() => {
                  setBusy(true);
                  createStudentCommunityGroup({
                    name: groupName.trim(),
                    specialty_tag: groupTopic || null,
                    join_policy: "invite",
                  })
                    .then((ch) => {
                      setCreateOpen(false);
                      setGroupName("");
                      reload();
                      navigate(`${STUDENT_PATHS.community}/${ch.slug}`);
                    })
                    .catch(() => setError("Could not create group."))
                    .finally(() => setBusy(false));
                }}
              >
                Create
              </button>
            </div>
          )}
          {joinOpen ? (
            <div className="mb-2 space-y-2 rounded-lg border border-[var(--sp-line)] bg-[var(--sp-bg)] p-2">
              <input
                className="w-full rounded-md border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-1 text-xs"
                placeholder="Channel slug"
                value={joinSlug}
                onChange={(e) => setJoinSlug(e.target.value)}
              />
              <input
                className="w-full rounded-md border border-[var(--sp-line)] bg-[var(--sp-surface)] px-2 py-1 text-xs"
                placeholder="Invite code"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
              />
              <button
                type="button"
                disabled={busy || !joinSlug.trim()}
                className="w-full rounded-md border border-[var(--sp-line)] px-2 py-1 text-xs font-semibold"
                onClick={() => {
                  setBusy(true);
                  joinStudentCommunityChannel(joinSlug.trim(), joinCode.trim())
                    .then((ch) => {
                      setJoinOpen(false);
                      reload();
                      navigate(`${STUDENT_PATHS.community}/${ch.slug}`);
                    })
                    .catch(() => setError("Invalid slug or invite code."))
                    .finally(() => setBusy(false));
                }}
              >
                Join
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mb-2 w-full rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-[var(--sp-ink-soft)] hover:bg-[var(--sp-bg)]"
              onClick={() => setJoinOpen(true)}
            >
              Join with invite code
            </button>
          )}
          <div className="space-y-0.5">
            {visibleGroups.map((ch) => (
              <ChannelRow key={ch.id} slug={ch.slug} name={ch.name} kind={ch.kind} />
            ))}
          </div>
        </section>
        <section className="border-t border-[var(--sp-line)] pt-3">
          <NavLink
            to={STUDENT_PATHS.messages}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-bg)]"
            onClick={onNavigate}
          >
            <MessageCircle size={15} />
            Direct messages
          </NavLink>
        </section>
      </div>
      <div className="hidden border-t border-[var(--sp-line)] px-3 py-2 text-[11px] text-[var(--sp-ink-soft)] md:block">
        <Users size={12} className="mb-1 inline" /> Open rooms join automatically.
      </div>
    </aside>
  );
};

export default ChannelSidebar;