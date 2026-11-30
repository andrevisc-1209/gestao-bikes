import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MfaChallenge, MfaEnroll } from './MfaScreens';

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { session, loading, mfaStatus, refreshMfa, isAdmin, signOut } = useAuth();

  const spinner = (
    <div className="flex items-center justify-center min-h-screen">
      <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  if (loading) return spinner;

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  // Second login step comes before the admin check: once the database
  // requires it, is_admin() answers false until the code is typed.
  if (mfaStatus === 'loading') return spinner;
  if (mfaStatus === 'enroll') return <MfaEnroll onVerified={refreshMfa} onSignOut={signOut} />;
  if (mfaStatus === 'challenge') return <MfaChallenge onVerified={refreshMfa} onSignOut={signOut} />;

  if (isAdmin === null) return spinner;

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-slate-50 px-4">
        <div className="max-w-sm w-full bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">Sem acesso</h1>
            <p className="text-sm text-slate-600">
              Esta conta não é de administrador do painel.
            </p>
          </div>
          <button
            type="button"
            onClick={() => signOut()}
            className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold"
          >
            Sair
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export default ProtectedRoute;
