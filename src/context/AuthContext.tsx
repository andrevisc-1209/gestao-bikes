import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

/**
 * Where the second login step stands for the current session:
 * 'loading' while checking, 'enroll' when the account has no authenticator
 * app yet, 'challenge' when it has one but this session has not typed a
 * code, 'ok' once it has (session is at aal2).
 */
export type MfaStatus = 'loading' | 'enroll' | 'challenge' | 'ok';

interface AuthContextValue {
  session: Session | null;
  loading: boolean;
  mfaStatus: MfaStatus;
  /** Re-reads the MFA level, after enrolling or typing a code. */
  refreshMfa: () => Promise<void>;
  /** null while the check is running; false when logged out or not an admin. */
  isAdmin: boolean | null;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [mfaStatus, setMfaStatus] = useState<MfaStatus>('loading');

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setLoading(false);
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  // A password alone is not enough: the panel also asks for a code from an
  // authenticator app. The level is read from the session token, so it is
  // re-checked whenever the token changes (login, code typed, refresh).
  const accessToken = session?.access_token ?? null;
  async function refreshMfa() {
    setMfaStatus(await readMfaStatus());
  }
  useEffect(() => {
    if (!accessToken) {
      setMfaStatus('loading');
      return;
    }
    let active = true;
    readMfaStatus().then((status) => {
      if (active) setMfaStatus(status);
    });
    return () => {
      active = false;
    };
  }, [accessToken]);

  // Being logged in is not enough: the database only lets accounts listed in
  // the admins table see anything, so the UI asks the same question once the
  // second step is done. Any error counts as "not an admin" (fail closed).
  const userId = session?.user?.id ?? null;
  useEffect(() => {
    if (!userId) {
      setIsAdmin(false);
      return;
    }
    if (mfaStatus !== 'ok') {
      setIsAdmin(null);
      return;
    }
    let active = true;
    setIsAdmin(null);
    Promise.resolve(supabase.rpc('is_admin'))
      .then(({ data, error }) => {
        if (active) setIsAdmin(!error && data === true);
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });
    return () => {
      active = false;
    };
  }, [userId, mfaStatus]);

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      return { error: error.message };
    }
    return {};
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <AuthContext.Provider value={{ session, loading, mfaStatus, refreshMfa, isAdmin, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

async function readMfaStatus(): Promise<MfaStatus> {
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !data) return 'challenge';
    if (data.currentLevel === 'aal2') return 'ok';
    if (data.nextLevel === 'aal2') return 'challenge';
    return 'enroll';
  } catch {
    return 'challenge';
  }
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
