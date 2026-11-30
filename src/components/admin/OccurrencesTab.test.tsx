import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import OccurrencesTab from './OccurrencesTab';

const mockState = vi.hoisted(() => ({ override: null as unknown[] | null }));

const fullBikeFixture = {
  id: '1',
  tag_number: '014',
  unit_block: 'Bloco A • Apto 101',
  owner_name: 'Mariana Costa',
  owner_whatsapp: '21999990000',
  brand_model: 'Caloi 10',
  color: 'Azul',
  photo_url: null,
  status: 'active',
  created_at: '2026-10-01T10:00:00Z',
};

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'bikes') {
        return {
          select: () => ({
            eq: () => ({ single: () => Promise.resolve({ data: fullBikeFixture, error: null }) }),
          }),
        };
      }

      return {
        select: () => ({
          order: () =>
            Promise.resolve({
              data: mockState.override ?? [
                {
                  id: '1',
                  bike_id: '1',
                  reason: 'Pneu furado',
                  notes: null,
                  photo_url: null,
                  status: 'open',
                  created_at: '2026-11-01T10:00:00Z',
                  resolved_at: null,
                  bikes: {
                    tag_number: '014',
                    unit_block: 'Bloco A',
                    owner_name: 'Mariana Costa',
                    owner_whatsapp: '21999990000',
                  },
                },
                {
                  id: '2',
                  bike_id: '2',
                  reason: 'Roda torta',
                  notes: null,
                  photo_url: 'https://test.supabase.co/storage/v1/object/public/bike-photos/foto.jpg',
                  status: 'open',
                  created_at: '2026-11-02T10:00:00Z',
                  resolved_at: null,
                  bikes: {
                    tag_number: '015',
                    unit_block: 'Bloco B',
                    owner_name: 'Carlos Lima',
                    owner_whatsapp: '21988880000',
                  },
                },
              ],
              error: null,
            }),
        }),
      };
    },
  },
}));

vi.mock('./ResolveIncidentModal', () => ({
  default: ({ onResolved }: { incident: { id: string }; onResolved: () => void }) => (
    <div>
      <p>Resolve Incident Mock</p>
      <button type="button" onClick={onResolved}>
        Confirmar Mock
      </button>
    </div>
  ),
}));

describe('OccurrencesTab', () => {
  it('opens ResolveIncidentModal instead of window.confirm when "Marcar Resolvida" is clicked, and refreshes on success', async () => {
    render(<OccurrencesTab onResolved={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Mariana Costa')).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: /marcar resolvida/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /confirmar mock/i }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /confirmar mock/i })).not.toBeInTheDocument();
    });
  });

  it('shows labeled "Morador:" and "WhatsApp:" lines with a formatted phone on an open incident', async () => {
    render(<OccurrencesTab />);
    await waitFor(() => {
      expect(screen.getByText('Mariana Costa')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Morador:').length).toBeGreaterThan(0);
    expect(screen.getAllByText('WhatsApp:').length).toBeGreaterThan(0);
    expect(screen.getByText('(21) 99999-0000')).toBeInTheDocument();
    expect(screen.getByText('(21) 98888-0000')).toBeInTheDocument();
    expect(screen.queryByText('21999990000')).not.toBeInTheDocument();
  });

  it('opens BikeDetailModal with the full bike when "Ver cadastro completo" is clicked', async () => {
    render(<OccurrencesTab />);
    await waitFor(() => expect(screen.getByText('Mariana Costa')).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: /ver cadastro completo/i })[0]);
    await waitFor(() => {
      expect(screen.getByText(/cadastrado em/i)).toBeInTheDocument();
    });
  });

  it('opens the photo in an in-app lightbox (not a new tab, not the detail modal) when the thumbnail is clicked', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<OccurrencesTab />);
    const img = await screen.findByRole('img', { name: /foto da ocorrência/i });
    expect(img).toHaveAttribute('src', 'https://test.supabase.co/storage/v1/object/public/bike-photos/foto.jpg');
    expect(screen.queryByText(/foto anexada/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(img);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', 'https://test.supabase.co/storage/v1/object/public/bike-photos/foto.jpg');
    expect(openSpy).not.toHaveBeenCalled();
    // the click must not bubble to the card and open the detail modal
    expect(screen.queryByText(/reportado em/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Fechar foto'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    openSpy.mockRestore();
  });

  it('opens the detail modal when the card body is clicked', async () => {
    render(<OccurrencesTab />);
    await waitFor(() => expect(screen.getByText('Pneu furado', { selector: 'p' })).toBeInTheDocument());
    expect(screen.queryByText(/reportado em/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Pneu furado', { selector: 'p' }));
    expect(await screen.findByText(/reportado em/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Fechar'));
    expect(screen.queryByText(/reportado em/i)).not.toBeInTheDocument();
  });

  it('does not open the detail modal when "Marcar Resolvida" or "Ver cadastro completo" is clicked', async () => {
    render(<OccurrencesTab />);
    await waitFor(() => expect(screen.getByText('Pneu furado', { selector: 'p' })).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole('button', { name: /ver cadastro completo/i })[0]);
    await waitFor(() => expect(screen.getByText(/cadastrado em/i)).toBeInTheDocument());
    expect(screen.queryByText(/reportado em/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /marcar resolvida/i })[0]);
    expect(screen.getByText('Resolve Incident Mock')).toBeInTheDocument();
    expect(screen.queryByText(/reportado em/i)).not.toBeInTheDocument();
  });

  it('opens the detail modal with resolution info from the resolved list', async () => {
    mockState.override = [
      {
        id: '5', bike_id: '5', reason: 'Roda solta', notes: null, photo_url: null,
        status: 'resolved', created_at: '2026-11-02T10:00:00Z', resolved_at: '2026-11-03T10:00:00Z',
        resolution: 'Reparo feito', resolution_notes: null,
        bikes: { tag_number: '050', unit_block: 'Bloco D', owner_name: 'Y', owner_whatsapp: '2' },
      },
    ];
    try {
      render(<OccurrencesTab />);
      await waitFor(() => expect(screen.getByText('Roda solta', { selector: 'p' })).toBeInTheDocument());
      fireEvent.click(screen.getByText('Roda solta', { selector: 'p' }));
      expect(await screen.findByText(/resolvida em:/i)).toBeInTheDocument();
      expect(screen.getByText('Reparo feito')).toBeInTheDocument();
    } finally {
      mockState.override = null;
    }
  });

  it('shows no photo element at all for an incident with no photo_url', async () => {
    render(<OccurrencesTab />);
    await waitFor(() => expect(screen.getByText('Mariana Costa')).toBeInTheDocument());
    // only the one incident that has a photo renders a thumbnail
    expect(screen.getAllByRole('img', { name: /foto da ocorrência/i })).toHaveLength(1);
  });

  it('renders no img and never exposes a javascript: photo_url', async () => {
    mockState.override = [
      {
        id: '9', bike_id: '9', reason: 'Malicioso', notes: null,
        photo_url: 'javascript:alert(1)', status: 'open',
        created_at: '2026-11-02T10:00:00Z', resolved_at: null,
        bikes: { tag_number: '099', unit_block: 'Bloco C', owner_name: 'X', owner_whatsapp: '1' },
      },
    ];
    try {
      render(<OccurrencesTab />);
      await waitFor(() => expect(screen.getByText('Malicioso', { selector: 'p' })).toBeInTheDocument());
      expect(screen.queryByRole('img')).not.toBeInTheDocument();
    } finally {
      mockState.override = null;
    }
  });

  describe('filters', () => {
    const incident = (id: string, tag: string, unit: string, reason: string, status: string, created_at: string) => ({
      id,
      bike_id: id,
      reason,
      notes: null,
      photo_url: null,
      status,
      created_at,
      resolved_at: status === 'resolved' ? created_at : null,
      bikes: { tag_number: tag, unit_block: unit, owner_name: 'Dono ' + tag, owner_whatsapp: null },
    });

    const fixtures = [
      incident('a', '004', 'Bloco A • Apto 505', 'Pneu murcho', 'open', '2026-11-20T10:00:00Z'),
      incident('b', '004', 'Bloco A • Apto 505', 'Cabo solto', 'resolved', '2026-11-10T10:00:00Z'),
      incident('c', '008', 'Bloco A • Apto 703', 'Pneu murcho', 'resolved', '2026-11-12T10:00:00Z'),
    ];

    async function renderWithFixtures() {
      mockState.override = fixtures;
      render(<OccurrencesTab />);
      await waitFor(() => expect(screen.getByText('3 ocorrências')).toBeInTheDocument());
    }

    it('filters by bike number, ignoring leading zeros, and flags repeat bikes', async () => {
      try {
        await renderWithFixtures();
        expect(screen.getByRole('button', { name: /BIKE 004\s*2×/ })).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText(/buscar bike/i), { target: { value: '8' } });
        expect(screen.getByText('1 de 3 ocorrências')).toBeInTheDocument();
        expect(screen.getByText('Nenhuma ocorrência em aberto com esses filtros')).toBeInTheDocument();
        expect(screen.getByText('BIKE 008')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /limpar filtros/i }));
        expect(screen.getByText('3 ocorrências')).toBeInTheDocument();
      } finally {
        mockState.override = null;
      }
    });

    it('filters by reason and by status', async () => {
      try {
        await renderWithFixtures();
        fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Pneu murcho' } });
        expect(screen.getByText('2 de 3 ocorrências')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Em aberto' }));
        expect(screen.getByText('1 de 3 ocorrências')).toBeInTheDocument();
        expect(screen.queryByText('Ocorrências Resolvidas')).not.toBeInTheDocument();
      } finally {
        mockState.override = null;
      }
    });

    it('filters by a chosen date range', async () => {
      try {
        await renderWithFixtures();
        fireEvent.click(screen.getByRole('button', { name: 'Escolher datas' }));
        fireEvent.change(screen.getByLabelText('De'), { target: { value: '2026-11-11' } });
        fireEvent.change(screen.getByLabelText('Até'), { target: { value: '2026-11-12' } });
        expect(screen.getByText('1 de 3 ocorrências')).toBeInTheDocument();
        expect(screen.getByText('BIKE 008')).toBeInTheDocument();
      } finally {
        mockState.override = null;
      }
    });
  });
});
