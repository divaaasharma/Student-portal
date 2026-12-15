import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BadgeCheck, Ban, Check, MessageCircle, UserMinus, UserPlus, X } from "lucide-react";
import {
  acceptFriendRequest,
  blockStudentUser,
  cancelFriendRequest,
  declineFriendRequest,
  fetchClassmate,
  sendFriendRequest,
  unblockStudentUser,
  unfriendStudent,
} from "../../../api/student";
import { useStudentSession } from "../session";
import type { StudentPublicProfile } from "../types";
import { initials } from "../ui/format";
import { card } from "../ui/tokens";

interface StudentProfileCardProps {
  studentId: string;
  onClose: () => void;
}

const StudentProfileCard: React.FC<StudentProfileCardProps> = ({ studentId, onClose }) => {
  const navigate = useNavigate();
  const { profile: myProfile } = useStudentSession();
  const [profile, setProfile] = useState<StudentPublicProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProfile = () => {
    fetchClassmate(studentId)
      .then((data) => {
        setProfile(data);
        setError(null);
      })
      .catch(() => {
        setError("This profile is unavailable.");
      });
  };

  useEffect(() => {
    let cancelled = false;
    fetchClassmate(studentId)
      .then((data) => {
        if (!cancelled) setProfile(data);
      })
      .catch(() => {
        if (!cancelled) setError("This profile is unavailable.");
      });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const notifySocialChange = () => {
    window.dispatchEvent(new Event("dkai:social-refresh"));
  };

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      loadProfile();
      notifySocialChange();
    } catch {
      setError("Could not complete that action.");
    } finally {
      setBusy(false);
    }
  };

  const isFaculty = Boolean(profile?.is_faculty || profile?.course_year === "Faculty");
  const isSelf = Boolean(myProfile && profile && myProfile.id === profile.id);
  const fStatus = profile?.friendship_status ?? "none";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <button type="button" aria-label="Close profile" className="absolute inset-0" onClick={onClose} />
      <section
        className={`${card} relative z-10 w-full max-w-md p-6 shadow-[0_20px_50px_rgba(11,30,63,0.24)]`}
        role="dialog"
        aria-label="User profile"
      >
        {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
        {!error && !profile && <p className="text-sm text-[var(--sp-ink-soft)]">Loading profile…</p>}
        {profile && (
          <div className="space-y-4">
            <div className="flex items-start gap-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[var(--sp-action)] text-lg font-bold text-white">
                {initials(profile.full_name)}
              </span>
              <div className="min-w-0 flex-1">
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--sp-action-soft)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--sp-action-soft-ink)]">
                  <BadgeCheck size={12} />
                  {isFaculty ? "Faculty" : "Student"}
                </span>
                <h2 className="mt-1 text-xl font-semibold text-[var(--sp-ink)]">{profile.full_name}</h2>
                {profile.institution && (
                  <p className="text-sm text-[var(--sp-ink-soft)]">{profile.institution}</p>
                )}
                {profile.course_year && (
                  <p className="text-sm text-[var(--sp-ink-soft)]">{profile.course_year}</p>
                )}
              </div>
            </div>

            {profile.interests.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {profile.interests.map((interest) => (
                  <li
                    key={interest}
                    className="rounded-full bg-[var(--sp-action-soft)] px-3 py-1 text-sm font-medium text-[var(--sp-action-soft-ink)]"
                  >
                    {interest}
                  </li>
                ))}
              </ul>
            )}

            {!isFaculty && !isSelf && (
              <div className="space-y-2 pt-1">
                {!profile.is_blocked && (
                  <>
                    {fStatus === "none" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runAction(async () => { await sendFriendRequest(profile.id); })}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--sp-action)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-action-ink)] disabled:opacity-50"
                      >
                        <UserPlus size={16} />
                        <span>Add friend</span>
                      </button>
                    )}
                    {fStatus === "pending_sent" && profile.friendship_request_id && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            await cancelFriendRequest(profile.friendship_request_id!);
                          })
                        }
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-50"
                      >
                        <X size={16} />
                        <span>Request sent (Cancel)</span>
                      </button>
                    )}
                    {fStatus === "pending_received" && profile.friendship_request_id && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await acceptFriendRequest(profile.friendship_request_id!);
                            })
                          }
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--sp-action)] px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          <Check size={15} />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await declineFriendRequest(profile.friendship_request_id!);
                            })
                          }
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-3 py-2.5 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-50"
                        >
                          <X size={15} />
                          <span>Decline</span>
                        </button>
                      </div>
                    )}
                    {fStatus === "accepted" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runAction(async () => { await unfriendStudent(profile.id); })}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-bg)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)] disabled:opacity-50"
                      >
                        <UserMinus size={15} />
                        <span>Friends (Unfriend)</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={profile.can_message === false}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--sp-ink)] hover:bg-[var(--sp-bg)] disabled:opacity-50"
                      onClick={() => {
                        onClose();
                        navigate(`/student/messages?with=${encodeURIComponent(profile.id)}`);
                      }}
                    >
                      <MessageCircle size={15} />
                      <span>
                        {profile.can_message === false ? "Direct messages disabled" : "Message personally"}
                      </span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      if (profile.is_blocked) {
                        await unblockStudentUser(profile.id);
                      } else {
                        await blockStudentUser(profile.id);
                      }
                    })
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--sp-line)] bg-[var(--sp-surface)] px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <Ban size={15} />
                  <span>{profile.is_blocked ? "Unblock user" : "Block user"}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              className="w-full rounded-xl border border-[var(--sp-line)] px-4 py-2 text-sm font-semibold text-[var(--sp-ink)]"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        )}
      </section>
    </div>
  );
};

export default StudentProfileCard;
