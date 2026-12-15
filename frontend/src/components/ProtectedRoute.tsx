import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, isAuthenticated } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        Loading session…
      </div>
    );
  }

  if (!isAuthenticated || user?.user_type !== "student") {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
