import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';

const mounts = vi.hoisted(() => ({
  occurrences: vi.fn(),
  approvals: vi.fn(),
  fleet: vi.fn(),
  stickers: vi.fn(),
}));
const kpiQuery = vi.hoisted(() => vi.fn());

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

vi.mock('../lib/supabase', () => {
  const builder = () => {
    kpiQuery();
    const result = { count: 0, data: { id: 's1', total_capacity: 10 }, error: null };
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => Promise.resolve(result);
    b.single = () => Promise.resolve(result);
    return b;
  };
  return { supabase: { from: () => builder() } };
});

vi.mock('../components/admin/KpiCards', () => ({
  default: ({ onSelect }: { onSelect: (t: string) => void }) => (
    <div>
      <button type="button" onClick={() => onSelect('approvals')}>kpi-approvals</button>
      <button type="button" onClick={() => onSelect('occurrences')}>kpi-occurrences</button>
    </div>
  ),
}));
vi.mock('../components/admin/OccurrencesTab', () => ({
  default: ({ initialStatus }: { initialStatus?: string }) => {
    useEffect(() => { mounts.occurrences(); }, []);
    return <div>occurrences-fake {initialStatus}</div>;
  },
}));
vi.mock('../components/admin/ApprovalsTab', () => ({
  default: () => {
    useEffect(() => { mounts.approvals(); }, []);
    return <div>approvals-fake</div>;
  },
}));
vi.mock('../components/admin/FleetTab', () => ({
  default: () => {
    useEffect(() => { mounts.fleet(); }, []);
    return <div>fleet-fake</div>;
  },
}));
vi.mock('../components/admin/StickersTab', () => ({
  default: () => {
    useEffect(() => { mounts.stickers(); }, []);
    return <div>stickers-fake</div>;
  },
}));

import { MemoryRouter, useLocation } from 'react-router-dom';
import AdminPage from './AdminPage';

function Location() {
  const location = useLocation();
  return <p data-testid="location">{location.search}</p>;
}

function renderAt(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/admin${search}`]}>
      <AdminPage />
      <Location />
    </MemoryRouter>,
  );
}

describe('AdminPage refresh', () => {
  beforeEach(() => {
    Object.values(mounts).forEach((m) => m.mockClear());
    kpiQuery.mockClear();
  });

  it('remounts the active tab and refetches KPI counts on "Atualizar"', async () => {
    renderAt();
    await screen.findByText(/occurrences-fake/);
    expect(mounts.occurrences).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(kpiQuery).toHaveBeenCalled());
    const kpiBefore = kpiQuery.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));

    await waitFor(() => expect(mounts.occurrences).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(kpiQuery.mock.calls.length).toBeGreaterThan(kpiBefore));
  });

  it('survives two quick clicks', async () => {
    renderAt();
    await screen.findByText(/occurrences-fake/);
    const btn = screen.getByRole('button', { name: 'Atualizar' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(mounts.occurrences).toHaveBeenCalledTimes(3));
    expect(screen.getByText(/occurrences-fake/)).toBeInTheDocument();
  });

  it('has a top nav from md up and a bottom tab bar on phones, with labels', () => {
    renderAt();
    const top = screen.getByRole('navigation', { name: 'Abas do painel' });
    const bottom = screen.getByRole('navigation', { name: 'Abas do painel (celular)' });
    expect(top.className).toContain('hidden md:flex');
    expect(bottom.className).toContain('md:hidden');
    expect(bottom.className).toContain('fixed bottom-0');
    expect(within(bottom).getByText('Aprovar')).toBeInTheDocument();
    expect(within(bottom).getByRole('button', { name: 'Ocorrências' })).toHaveAttribute('aria-current', 'page');
  });

  it('switches tabs and keeps the tab in the address', async () => {
    renderAt();
    const bottom = screen.getByRole('navigation', { name: 'Abas do painel (celular)' });
    fireEvent.click(within(bottom).getByRole('button', { name: 'Aprovações' }));
    await screen.findByText('approvals-fake');
    expect(mounts.approvals).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('location')).toHaveTextContent('?aba=aprovacoes');
  });

  it('opens the tab named in the address', async () => {
    renderAt('?aba=frota');
    expect(await screen.findByText('fleet-fake')).toBeInTheDocument();
  });

  it('jumps from a KPI card to its tab, and to the open occurrences', async () => {
    renderAt('?aba=frota');
    await screen.findByText('fleet-fake');
    fireEvent.click(screen.getByRole('button', { name: 'kpi-approvals' }));
    expect(await screen.findByText('approvals-fake')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'kpi-occurrences' }));
    expect(await screen.findByText('occurrences-fake open')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?aba=ocorrencias&filtro=abertas');
  });
});
