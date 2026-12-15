/** Student-only portal flags (standalone deploy). */

export const IS_PATIENT_PORTAL = false;
export const IS_DOCTOR_PORTAL = false;
export const IS_SPLIT_PORTAL = false;

export function getStarterPath(): string {
  return "/login";
}
