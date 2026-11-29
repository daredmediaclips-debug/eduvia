
import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

import { supabase } from "./lib/supabase";

const AuthContext = createContext(null);

const roleLabels = {
  student: "Student",
  educator: "Educator",
  admin: "Admin",
};

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState("");

  async function loadProfile(user) {
    if (!user) {
      setProfile(null);
      setProfileError("");
      return null;
    }

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, role")
        .eq("id", user.id)
        .maybeSingle();

      if (error) {
        setProfile(null);
        setProfileError(error.message);
        return null;
      }

      if (!data) {
        setProfile(null);
        setProfileError(
          "Your user profile was not found in the database."
        );
        return null;
      }

      setProfile(data);
      setProfileError("");

      return data;
    } catch (err) {
      setProfile(null);
      setProfileError(
        err.message || "Unable to load user profile."
      );

      return null;
    }
  }

  useEffect(() => {
    let alive = true;

    async function initializeAuth() {
      try {
        const {
          data: { session: initialSession },
          error,
        } = await supabase.auth.getSession();

        if (error) {
          throw error;
        }

        if (!alive) return;

        setSession(initialSession);

        if (initialSession?.user) {
          await loadProfile(initialSession.user);
        } else {
          setProfile(null);
          setProfileError("");
        }
      } catch (err) {
        if (alive) {
          setProfileError(err.message || "Authentication error.");
        }
      } finally {
        if (alive) {
          setLoading(false);
        }
      }
    }

    initializeAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (!alive) return;

        setSession(nextSession);

        if (!nextSession) {
          setProfile(null);
          setProfileError("");
          setLoading(false);
          return;
        }

        setLoading(true);

        setTimeout(async () => {
          if (!alive) return;

          await loadProfile(nextSession.user);

          if (alive) {
            setLoading(false);
          }
        }, 0);
      }
    );

    return () => {
      alive = false;
      subscription.unsubscribe();
    };
  }, []);

  const value = {
    session,

    user: session?.user ?? null,

    profile,

    loading,

    profileError,

    role: profile?.role
      ? roleLabels[profile.role] || null
      : null,

    signIn: async (email, password) => {
      return supabase.auth.signInWithPassword({
        email,
        password,
      });
    },

    signUp: async (fullName, email, password) => {
      return supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
        },
      });
    },

    resetPassword: async (email) => {
      return supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/`,
      });
    },

    signOut: async () => {
      return supabase.auth.signOut();
    },

    refreshProfile: () => {
      return loadProfile(session?.user);
    },
  };

  return React.createElement(
    AuthContext.Provider,
    { value },
    children
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
