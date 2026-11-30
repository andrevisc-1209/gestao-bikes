import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabase';

const WRONG_CODE = 'Código inválido. Confira o app e digite o código que está aparecendo agora.';
const GENERIC_ERROR = 'Não foi possível continuar. Tente de novo em instantes.';

interface MfaScreenProps {
  /** Called once the code was accepted, so the session is now at aal2. */
  onVerified: () => void | Promise<void>;
  onSignOut: () => void | Promise<void>;
}

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 p-5">
      <div className="w-full max-w-sm bg-white rounded-2xl shadow-sm border border-slate-200 p-6 space-y-4">
        <div className="text-center space-y-2">
          <div className="w-11 h-11 rounded-full bg-emerald-600 text-white flex items-center justify-center mx-auto">
            {icon}
          </div>
          <h1 className="text-lg font-bold text-slate-900">{title}</h1>
        </div>
        {children}
      </div>
    </div>
  );
}

function CodeForm({
  submitLabel,
  error,
  submitting,
  disabled,
  onSubmit,
  onSignOut,
}: {
  submitLabel: string;
  error: string | null;
  submitting: boolean;
  disabled?: boolean;
  onSubmit: (code: string) => void;
  onSignOut: () => void | Promise<void>;
}) {
  const [code, setCode] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSubmit(code);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div>
        <label htmlFor="mfa-code" className="block text-xs font-semibold text-slate-700 mb-1">
          Código de 6 dígitos
        </label>
        <input
          id="mfa-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          className="w-full text-center text-xl tracking-[0.5em] font-semibold px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        />
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <button
        type="submit"
        disabled={submitting || disabled || code.length !== 6}
        className="w-full min-h-[44px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm rounded-xl"
      >
        {submitting ? 'Conferindo...' : submitLabel}
      </button>
      <button
        type="button"
        onClick={() => onSignOut()}
        className="w-full min-h-[44px] rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold"
      >
        Sair
      </button>
    </form>
  );
}

/**
 * First login after MFA is turned on: shows a QR code for an authenticator
 * app (Google Authenticator, Microsoft Authenticator, 1Password...) and asks
 * for the first code to confirm it was saved.
 */
export function MfaEnroll({ onVerified, onSignOut }: MfaScreenProps) {
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Enrolling twice would leave two half-made factors (StrictMode runs
    // effects twice in development).
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        // A setup that was started and abandoned blocks a new one: drop it.
        const { data: list } = await supabase.auth.mfa.listFactors();
        for (const f of list?.all ?? []) {
          if (f.factor_type === 'totp' && f.status === 'unverified') {
            await supabase.auth.mfa.unenroll({ factorId: f.id });
          }
        }
        const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
        if (enrollError || !data) {
          setError(GENERIC_ERROR);
          return;
        }
        setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      } catch {
        setError(GENERIC_ERROR);
      }
    })();
  }, []);

  async function verify(code: string) {
    if (!factor) return;
    setSubmitting(true);
    setError(null);
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: factor.id,
      code,
    });
    setSubmitting(false);
    if (verifyError) {
      setError(WRONG_CODE);
      return;
    }
    await onVerified();
  }

  return (
    <Card icon={<ShieldCheck className="w-5 h-5" />} title="Ative a verificação em duas etapas">
      <p className="text-sm text-slate-600">
        Para entrar no painel, além da senha, você vai precisar de um código do celular. Abra um app
        autenticador (Google Authenticator, Microsoft Authenticator ou 1Password), escaneie o QR code e
        digite o código que aparecer.
      </p>
      {factor ? (
        <div className="space-y-2">
          <img
            src={factor.qr}
            alt="QR code para o app autenticador"
            className="w-44 h-44 mx-auto border border-slate-200 rounded-xl p-2 bg-white"
          />
          <p className="text-[11px] text-slate-500 text-center">
            Não consegue escanear? Digite esta chave no app:
          </p>
          <p className="text-xs font-mono text-slate-800 text-center break-all select-all">{factor.secret}</p>
        </div>
      ) : (
        !error && (
          <div className="flex justify-center py-8">
            <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          </div>
        )
      )}
      <CodeForm
        submitLabel="Ativar e entrar"
        error={error}
        submitting={submitting}
        disabled={!factor}
        onSubmit={verify}
        onSignOut={onSignOut}
      />
    </Card>
  );
}

/** Every login after setup: asks for the current code from the app. */
export function MfaChallenge({ onVerified, onSignOut }: MfaScreenProps) {
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function verify(code: string) {
    setSubmitting(true);
    setError(null);
    try {
      const { data: list } = await supabase.auth.mfa.listFactors();
      const factor = list?.totp?.[0];
      if (!factor) {
        setSubmitting(false);
        setError(GENERIC_ERROR);
        return;
      }
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code,
      });
      setSubmitting(false);
      if (verifyError) {
        setError(WRONG_CODE);
        return;
      }
      await onVerified();
    } catch {
      setSubmitting(false);
      setError(GENERIC_ERROR);
    }
  }

  return (
    <Card icon={<KeyRound className="w-5 h-5" />} title="Código de verificação">
      <p className="text-sm text-slate-600 text-center">
        Abra o app autenticador no celular e digite o código do BikeCondo.
      </p>
      <CodeForm
        submitLabel="Entrar"
        error={error}
        submitting={submitting}
        onSubmit={verify}
        onSignOut={onSignOut}
      />
    </Card>
  );
}
