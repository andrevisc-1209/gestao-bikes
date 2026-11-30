import { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle } from 'lucide-react';
import {
  EMPTY_FILTERS,
  filterIncidents,
  hasActiveFilters,
  repeatBikes,
  type IncidentFilters,
} from '../../lib/incidentFilters';
import IncidentFiltersBar from './IncidentFiltersBar';
import { supabase } from '../../lib/supabase';
import { safePhotoUrl } from '../../lib/safeUrl';
import { formatPhoneForDisplay } from '../../lib/phone';
import ImageLightbox from '../ImageLightbox';
import type { Bike, Incident } from '../../types/database';
import BikeDetailModal from './BikeDetailModal';
import ResolveIncidentModal from './ResolveIncidentModal';
import IncidentDetailModal from './IncidentDetailModal';

function IncidentThumbnail({ photoUrl }: { photoUrl: string | null | undefined }) {
  const [open, setOpen] = useState(false);
  const safe = safePhotoUrl(photoUrl);
  if (!safe) return null;
  return (
    <>
      <img
        src={safe}
        alt="Foto da ocorrência"
        className="w-12 h-12 rounded-lg object-cover border border-slate-200 cursor-pointer"
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      />
      {open && (
        <ImageLightbox src={safe} alt="Foto da ocorrência ampliada" onClose={() => setOpen(false)} />
      )}
    </>
  );
}

export type IncidentWithBike = Incident & {
  bikes: {
    tag_number: string | null;
    unit_block: string;
    owner_name: string | null;
    owner_whatsapp: string | null;
  } | null;
};

function formatTimestamp(value: string): string {
  return new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface OccurrencesTabProps {
  onResolved?: () => void;
  // Opens the tab already filtered, e.g. "open" when coming from the KPI card.
  initialStatus?: IncidentFilters["status"];
}

function OccurrencesTab({ onResolved = () => {}, initialStatus = "all" }: OccurrencesTabProps) {
  const [incidents, setIncidents] = useState<IncidentWithBike[]>([]);
  const [loading, setLoading] = useState(true);
  const [resolvingIncident, setResolvingIncident] = useState<{ id: string } | null>(null);
  const [viewingBike, setViewingBike] = useState<Bike | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [viewingIncident, setViewingIncident] = useState<IncidentWithBike | null>(null);
  const [filters, setFilters] = useState<IncidentFilters>({ ...EMPTY_FILTERS, status: initialStatus });

  const filtered = useMemo(() => filterIncidents(incidents, filters), [incidents, filters]);
  const reasons = useMemo(
    () => [...new Set(incidents.map((i) => i.reason))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [incidents],
  );
  // Repeat offenders within the chosen period/status/reason, ignoring the
  // search box, so clicking one of them does not make the others disappear.
  const repeats = useMemo(
    () => repeatBikes(filterIncidents(incidents, { ...filters, search: '' })),
    [incidents, filters],
  );

  async function loadIncidents() {
    setLoading(true);
    const { data } = await supabase
      .from('incidents')
      .select('*, bikes(tag_number, unit_block, owner_name, owner_whatsapp)')
      .order('created_at', { ascending: false });

    setIncidents((data as IncidentWithBike[] | null) ?? []);
    setLoading(false);
  }

  async function handleViewRegistration(bikeId: string) {
    setViewError(null);
    const { data, error } = await supabase.from('bikes').select('*').eq('id', bikeId).single();

    if (!error && data) {
      setViewingBike(data as Bike);
    } else {
      setViewError(error?.message || 'Não foi possível carregar o cadastro completo. Tente novamente.');
    }
  }

  useEffect(() => {
    loadIncidents();
  }, []);

  function handleResolve(id: string) {
    setResolvingIncident({ id });
  }

  if (loading) {
    return <p className="text-xs text-slate-400 p-5">Carregando ocorrências...</p>;
  }

  const openIncidents = filtered.filter((i) => i.status === 'open');
  const resolvedIncidents = filtered.filter((i) => i.status === 'resolved');
  const filtering = hasActiveFilters(filters);

  return (
    <div className="space-y-6">
      <IncidentFiltersBar
        filters={filters}
        onChange={setFilters}
        reasons={reasons}
        repeatBikes={repeats}
        shown={filtered.length}
        total={incidents.length}
      />

      {filters.status !== 'resolved' && (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            <h2 className="font-bold text-slate-800 text-sm sm:text-base">
              Ocorrências Reportadas pelo QR Code
            </h2>
            <span className="text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
              {openIncidents.length}
            </span>
          </div>
          <span className="text-xs text-slate-400">Tempo real</span>
        </div>
        {viewError && (
          <p className="px-5 pt-3 text-[11px] font-semibold text-rose-600">{viewError}</p>
        )}
        <div className="p-5 space-y-3">
          {openIncidents.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <CheckCircle className="w-8 h-8 mx-auto mb-2 text-emerald-500/70" />
              <p className="text-xs font-semibold text-slate-600">
                {filtering ? 'Nenhuma ocorrência em aberto com esses filtros' : 'Nenhuma ocorrência em aberto'}
              </p>
            </div>
          ) : (
            openIncidents.map((incident) => (
              <div
                key={incident.id}
                className="p-3.5 rounded-xl border border-rose-200/80 bg-rose-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div
                  className="space-y-1 flex-1 cursor-pointer"
                  onClick={() => setViewingIncident(incident)}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-slate-900 text-white font-extrabold text-[11px] px-2 py-0.5 rounded-md">
                      BIKE {incident.bikes?.tag_number ?? '—'}
                    </span>
                    <span className="text-xs font-bold text-slate-800">
                      {incident.bikes?.unit_block ?? ''}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      • {formatTimestamp(incident.created_at)}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-rose-800">{incident.reason}</p>
                  {incident.notes && (
                    <p className="text-[11px] text-slate-600 italic">"{incident.notes}"</p>
                  )}
                  {incident.bikes?.owner_name && (
                    <p className="text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-500">Morador:</span> {incident.bikes.owner_name}
                    </p>
                  )}
                  {incident.bikes?.owner_whatsapp && (
                    <p className="text-[11px] text-slate-600">
                      <span className="font-semibold text-slate-500">WhatsApp:</span>{' '}
                      {formatPhoneForDisplay(incident.bikes.owner_whatsapp)}
                    </p>
                  )}
                  <IncidentThumbnail photoUrl={incident.photo_url} />
                </div>
                <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleViewRegistration(incident.bike_id);
                    }}
                    className="shrink-0 bg-white hover:bg-slate-900 text-slate-700 hover:text-white border border-slate-200 hover:border-slate-900 text-xs font-semibold px-3 py-2 rounded-xl transition-all shadow-sm"
                  >
                    Ver cadastro completo
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleResolve(incident.id);
                    }}
                    className="shrink-0 bg-white hover:bg-emerald-600 text-slate-700 hover:text-white border border-slate-200 hover:border-emerald-600 text-xs font-semibold px-3 py-2 rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Marcar Resolvida</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      )}

      {filters.status !== 'open' && (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <h2 className="font-bold text-slate-800 text-sm sm:text-base">Ocorrências Resolvidas</h2>
          <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
            {resolvedIncidents.length}
          </span>
        </div>
        <div className="p-5 space-y-3">
          {resolvedIncidents.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-4">
              {filtering ? 'Nenhuma ocorrência resolvida com esses filtros.' : 'Nenhuma ocorrência resolvida ainda.'}
            </p>
          ) : (
            resolvedIncidents.map((incident) => (
              <div
                key={incident.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                onClick={() => setViewingIncident(incident)}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-slate-900 text-white font-extrabold text-[11px] px-2 py-0.5 rounded-md">
                      BIKE {incident.bikes?.tag_number ?? '—'}
                    </span>
                    <span className="text-xs font-bold text-slate-800">
                      {incident.bikes?.unit_block ?? ''}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      • {formatTimestamp(incident.created_at)}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-slate-600">{incident.reason}</p>
                </div>
                <span className="text-[11px] text-emerald-600 font-semibold">
                  Resolvida{incident.resolved_at ? ` em ${formatTimestamp(incident.resolved_at)}` : ''}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
      )}

      {viewingIncident && (
        <IncidentDetailModal incident={viewingIncident} onClose={() => setViewingIncident(null)} />
      )}

      {viewingBike && (
        <BikeDetailModal
          bike={viewingBike}
          onClose={() => setViewingBike(null)}
          onSaved={async () => {
            setViewingBike(null);
            await loadIncidents();
          }}
        />
      )}

      {resolvingIncident && (
        <ResolveIncidentModal
          incident={resolvingIncident}
          onClose={() => setResolvingIncident(null)}
          onResolved={async () => {
            setResolvingIncident(null);
            await loadIncidents();
            onResolved();
          }}
        />
      )}
    </div>
  );
}

export default OccurrencesTab;
