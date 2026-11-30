import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MfaChallenge, MfaEnroll } from './MfaScreens';

const mfa = vi.hoisted(() => ({
  listFactors: vi.fn(),
  unenroll: vi.fn(),
  enroll: vi.fn(),
  challengeAndVerify: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({ supabase: { auth: { mfa } } }));

function typeCode(code: string) {
  fireEvent.change(screen.getByLabelText('Código de 6 dígitos'), { target: { value: code } });
}

describe('MfaEnroll', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mfa.listFactors.mockResolvedValue({ data: { all: [{ id: 'old', factor_type: 'totp', status: 'unverified' }] } });
    mfa.unenroll.mockResolvedValue({ error: null });
    mfa.enroll.mockResolvedValue({
      data: { id: 'f1', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABC123' } },
      error: null,
    });
  });

  it('drops an abandoned setup, shows the QR code and the key', async () => {
    render(<MfaEnroll onVerified={vi.fn()} onSignOut={vi.fn()} />);
    expect(await screen.findByAltText('QR code para o app autenticador')).toBeInTheDocument();
    expect(screen.getByText('ABC123')).toBeInTheDocument();
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
    expect(mfa.enroll).toHaveBeenCalledTimes(1);
  });

  it('confirms the first code and reports success', async () => {
    mfa.challengeAndVerify.mockResolvedValue({ error: null });
    const onVerified = vi.fn();
    render(<MfaEnroll onVerified={onVerified} onSignOut={vi.fn()} />);
    await screen.findByText('ABC123');
    typeCode('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar e entrar' }));
    await waitFor(() => expect(onVerified).toHaveBeenCalled());
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '123456' });
  });

  it('shows an error for a wrong code and stays on the screen', async () => {
    mfa.challengeAndVerify.mockResolvedValue({ error: { message: 'Invalid TOTP code' } });
    const onVerified = vi.fn();
    render(<MfaEnroll onVerified={onVerified} onSignOut={vi.fn()} />);
    await screen.findByText('ABC123');
    typeCode('000000');
    fireEvent.click(screen.getByRole('button', { name: 'Ativar e entrar' }));
    expect(await screen.findByText(/Código inválido/)).toBeInTheDocument();
    expect(onVerified).not.toHaveBeenCalled();
  });
});

describe('MfaChallenge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [{ id: 'f9' }] } });
  });

  it('keeps the button off until 6 digits are typed, and ignores letters', () => {
    render(<MfaChallenge onVerified={vi.fn()} onSignOut={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Entrar' });
    typeCode('12a3');
    expect(screen.getByLabelText('Código de 6 dígitos')).toHaveValue('123');
    expect(button).toBeDisabled();
    typeCode('123456');
    expect(button).toBeEnabled();
  });

  it('verifies the code against the saved factor', async () => {
    mfa.challengeAndVerify.mockResolvedValue({ error: null });
    const onVerified = vi.fn();
    render(<MfaChallenge onVerified={onVerified} onSignOut={vi.fn()} />);
    typeCode('654321');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(onVerified).toHaveBeenCalled());
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f9', code: '654321' });
  });

  it('lets the user sign out instead', () => {
    const onSignOut = vi.fn();
    render(<MfaChallenge onVerified={vi.fn()} onSignOut={onSignOut} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect(onSignOut).toHaveBeenCalled();
  });
});
