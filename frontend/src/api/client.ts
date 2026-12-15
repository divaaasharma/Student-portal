/**
 * Axios client for the standalone student portal.
 * Cookie sessions (withCredentials) match the monorepo auth stack.
 */
import axios from "axios";
import { isPublicAppPath, getStarterPath } from "../utils/publicRoutes";
import { getClientTimezone } from "../utils/timezone";
import { stripStoredAccessToken } from "./authStorage";

stripStoredAccessToken();

const configuredApiUrl = import.meta.env.REACT_APP_API_URL;
const hasConfiguredApiUrl = configuredApiUrl !== undefined && configuredApiUrl.trim() !== "";

const isLocalHost = (() => {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
})();

const usesViteProxy = (() => {
  if (typeof window === "undefined") return false;
  const port = window.location.port;
  return isLocalHost && (port === "3000" || port === "4173");
})();

export const API_BASE_URL = hasConfiguredApiUrl
  ? configuredApiUrl.trim()
  : usesViteProxy
    ? ""
    : isLocalHost
      ? `http://${window.location.hostname}:8000`
      : "";

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { "Content-Type": "application/json" },
  timeout: 120000,
});

apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers["X-Client-Timezone"] = getClientTimezone();
  if (config.data instanceof FormData) {
    delete config.headers["Content-Type"];
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const isAuthEndpoint =
      error.config?.url?.includes("/auth/login") || error.config?.url?.includes("/auth/register");
    if (error.response?.status === 401 && !isAuthEndpoint) {
      localStorage.removeItem("user");
      const path = window.location.pathname;
      if (!isPublicAppPath(path)) {
        window.location.href = getStarterPath();
      }
    }
    return Promise.reject(error);
  },
);

export default apiClient;
