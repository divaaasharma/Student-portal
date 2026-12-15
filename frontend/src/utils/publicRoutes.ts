/** Paths guests can use without being bounced to login on 401. */

const PUBLIC_PATHS = ["/login", "/register", "/"];

export function isPublicAppPath(path: string): boolean {
  const clean = path.split("?")[0] || "/";
  return PUBLIC_PATHS.some((item) => clean === item || clean.startsWith(`${item}/`));
}

export function getStarterPath(): string {
  return "/login";
}
