import React, { createContext, useContext, useEffect, useState } from "react";
import { fetchStudentMe } from "../../api/student";
import type { StudentPublicProfile } from "./types";

interface StudentSessionValue {
  profile: StudentPublicProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
}

const StudentSessionContext = createContext<StudentSessionValue>({
  profile: null,
  loading: true,
  refreshProfile: async () => {},
});

export function StudentSessionProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<StudentPublicProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProfile = async () => {
    try {
      const data = await fetchStudentMe();
      setProfile(data);
    } catch {
      // Keep existing profile on transient refresh errors
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetchStudentMe()
      .then((data) => {
        if (!cancelled) setProfile(data);
      })
      .catch(() => {
        if (!cancelled) setProfile(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <StudentSessionContext.Provider value={{ profile, loading, refreshProfile }}>
      {children}
    </StudentSessionContext.Provider>
  );
}

export function useStudentSession(): StudentSessionValue {
  return useContext(StudentSessionContext);
}
