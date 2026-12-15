/**
 * Minimal auth context for the standalone student portal.
 * StudentNav only needs logout; login lives on /login.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  getCurrentUser,
  login as apiLogin,
  logout as apiLogout,
  saveUser,
  type LoginCredentials,
  type LoginResponse,
} from "../api/auth";

type AuthContextType = {
  user: LoginResponse | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (credentials: LoginCredentials) => Promise<LoginResponse>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<LoginResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUser(getCurrentUser());
    setLoading(false);
  }, []);

  const login = useCallback(async (credentials: LoginCredentials) => {
    const session = await apiLogin(credentials);
    if (session.user_type !== "student") {
      await apiLogout();
      throw new Error("This portal is for student accounts only.");
    }
    saveUser(session);
    setUser(getCurrentUser());
    return session;
  }, []);

  const logout = useCallback(async () => {
    await apiLogout();
    localStorage.removeItem("user");
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      login,
      logout,
    }),
    [user, loading, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
