import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ProtectedRoute from '../components/ProtectedRoute';
import type { MfaStatus } from './AuthContext';

const auth = vi.hoisted(() => ({
  value: {
    session: null as unknown,
    loading: false,
    mfaStatus: 'ok' as MfaStatus,
    refreshMfa: vi.fn(),
    isAdmin: false as boolean | null,
    signOut: vi.fn(),
  },
}));

vi.mock('./AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('../components/MfaScreens', () => ({
  MfaEnroll: () => <div>Enroll Screen</div>,
  MfaChallenge: () => <div>Challenge Screen</div>,
}));

function renderAdmin() {
  render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route path="/admin" element={<ProtectedRoute><div>Secret</div></ProtectedRoute>} />
        <Route path="/login" element={<div>Login Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ProtectedRoute', () => {
  beforeEach(() => {
    auth.value = {
      session: null,
      loading: false,
      mfaStatus: 'ok',
      refreshMfa: vi.fn(),
      isAdmin: false,
      signOut: vi.fn(),
    };
  });

  it('redirects to /login when there is no session', () => {
    renderAdmin();
    expect(screen.getByText('Login Page')).toBeInTheDocument();
  });

  it('shows the panel to an admin', () => {
    auth.value = { ...auth.value, session: { user: { id: 'a' } }, isAdmin: true };
    renderAdmin();
    expect(screen.getByText('Secret')).toBeInTheDocument();
  });

  it('waits while the admin check is running', () => {
    auth.value = { ...auth.value, session: { user: { id: 'a' } }, isAdmin: null };
    renderAdmin();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
    expect(screen.queryByText('Sem acesso')).not.toBeInTheDocument();
  });

  it('blocks a logged-in account that is not an admin, and lets it sign out', () => {
    auth.value = { ...auth.value, session: { user: { id: 'b' } }, isAdmin: false };
    renderAdmin();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
    expect(screen.getByText('Sem acesso')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sair' }));
    expect(auth.value.signOut).toHaveBeenCalled();
  });

  it('asks an account without an authenticator app to set one up', () => {
    auth.value = { ...auth.value, session: { user: { id: 'a' } }, mfaStatus: 'enroll', isAdmin: null };
    renderAdmin();
    expect(screen.getByText('Enroll Screen')).toBeInTheDocument();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
  });

  it('asks for the code before showing the panel, even to an admin', () => {
    auth.value = { ...auth.value, session: { user: { id: 'a' } }, mfaStatus: 'challenge', isAdmin: true };
    renderAdmin();
    expect(screen.getByText('Challenge Screen')).toBeInTheDocument();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
  });

  it('waits while the second step is being checked', () => {
    auth.value = { ...auth.value, session: { user: { id: 'a' } }, mfaStatus: 'loading', isAdmin: true };
    renderAdmin();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
    expect(screen.queryByText('Challenge Screen')).not.toBeInTheDocument();
  });
});
