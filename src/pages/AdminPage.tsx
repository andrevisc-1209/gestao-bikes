import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bike as BikeIcon, LogOut, RefreshCw, ClipboardList, UserCheck, Warehouse, Tag } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import KpiCards, { type KpiTarget } from '../components/admin/KpiCards';
import OccurrencesTab from '../components/admin/OccurrencesTab';
import ApprovalsTab from '../components/admin/ApprovalsTab';
import FleetTab from '../components/admin/FleetTab';
import StickersTab from '../components/admin/StickersTab';

type TabId = 'occurrences' | 'approvals' | 'fleet' | 'stickers';

// slug is the tab's name in the address (#/admin?aba=frota), so the browser's
// back button, a reload and the KPI shortcuts all land on the right tab.
const TABS: { id: TabId; slug: string; label: string; shortLabel: string; icon: typeof ClipboardList }[] = [
  { id: 'occurrences', slug: 'ocorrencias', label: 'Ocorrências', shortLabel: 'Ocorrências', icon: ClipboardList },
  { id: 'approvals', slug: 'aprovacoes', label: 'Aprovações', shortLabel: 'Aprovar', icon: UserCheck },
  { id: 'fleet', slug: 'frota', label: 'Frota', shortLabel: 'Frota', icon: Warehouse },
  { id: 'stickers', slug: 'adesivos', label: 'Adesivos', shortLabel: 'Adesivos', icon: Tag },
];

const OPEN_FILTER = 'abertas';

interface KpiCounts {
  activeCount: number;
  totalCapacity: number;
  pendingCount: number;
  openIncidentCount: number;
  settingsId: string | null;
}

const EMPTY_KPI_COUNTS: KpiCounts = {
  activeCount: 0,
  totalCapacity: 0,
  pendingCount: 0,
  openIncidentCount: 0,
  settingsId: null,
};

function Badge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-label={`${count} ${label}`}
      className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold leading-[18px] text-center"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function AdminPage() {
  const { signOut } = useAuth();
  const [params, setParams] = useSearchParams();
  const activeTab: TabId = TABS.find((tab) => tab.slug === params.get('aba'))?.id ?? 'occurrences';
  const openOnly = activeTab === 'occurrences' && params.get('filtro') === OPEN_FILTER;
  const [kpiCounts, setKpiCounts] = useState<KpiCounts>(EMPTY_KPI_COUNTS);
  // Bumped by the "Atualizar" button; part of the active tab's key so the tab
  // remounts and re-runs its own initial load.
  const [refreshKey, setRefreshKey] = useState(0);
  // Bumped by a KPI shortcut so the page scrolls down to the tab's list.
  const [scrollRequest, setScrollRequest] = useState(0);
  const contentRef = useRef<HTMLDivElement>(null);

  // refreshKpiCounts: refetches the four KPI numbers from Supabase. Tabs call
  // it (e.g. via an onApproved callback) whenever an action changes
  // bike/incident counts, so the KPI cards stay accurate.
  const refreshKpiCounts = useCallback(async () => {
    const [activeRes, pendingRes, settingsRes, openIncidentRes] = await Promise.all([
      supabase.from('bikes').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase.from('bikes').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('condo_settings').select('id, total_capacity').single(),
      supabase.from('incidents').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    ]);

    setKpiCounts({
      activeCount: activeRes.count ?? 0,
      totalCapacity: settingsRes.data?.total_capacity ?? 0,
      pendingCount: pendingRes.count ?? 0,
      openIncidentCount: openIncidentRes.count ?? 0,
      settingsId: settingsRes.data?.id ?? null,
    });
  }, []);

  // Re-fetch on every tab switch, not just on mount — otherwise the KPI
  // cards go stale the moment data changes outside of an onApproved/
  // onCapacityChanged callback (e.g. a resident submits a new registration
  // while the admin is already on the page).
  useEffect(() => {
    refreshKpiCounts();
  }, [activeTab, refreshKpiCounts]);

  useEffect(() => {
    if (scrollRequest === 0) return;
    contentRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [scrollRequest]);

  function goToTab(id: TabId, options: { openOnly?: boolean } = {}) {
    const slug = TABS.find((tab) => tab.id === id)!.slug;
    setParams(options.openOnly ? { aba: slug, filtro: OPEN_FILTER } : { aba: slug });
  }

  function handleKpiSelect(target: KpiTarget) {
    if (target === 'occurrences') goToTab('occurrences', { openOnly: true });
    else goToTab(target);
    setScrollRequest((n) => n + 1);
  }

  const badgeFor = (id: TabId) =>
    id === 'approvals' ? (
      <Badge count={kpiCounts.pendingCount} label="aguardando" />
    ) : id === 'occurrences' ? (
      <Badge count={kpiCounts.openIncidentCount} label="em aberto" />
    ) : null;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-slate-900 text-white sticky top-0 z-40 shadow-md border-b border-slate-800 print:hidden">
        <div className="max-w-6xl mx-auto px-4 py-2 md:py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 md:gap-3 min-w-0">
            <div className="bg-emerald-500/20 border border-emerald-500/40 p-1.5 md:p-2 rounded-xl text-emerald-400 shrink-0">
              <BikeIcon className="w-5 h-5 md:w-6 md:h-6" />
            </div>
            <div className="min-w-0">
              <span className="block truncate font-extrabold text-sm md:text-lg tracking-tight">
                Edifício Solar das Laranjeiras
              </span>
              <p className="hidden sm:block text-xs text-slate-400">Painel Administrativo</p>
            </div>
          </div>

          <nav
            aria-label="Abas do painel"
            className="hidden md:flex items-center gap-1 bg-slate-800/90 p-1 rounded-xl border border-slate-700/70"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => goToTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/25'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                  {badgeFor(tab.id)}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                refreshKpiCounts();
                setRefreshKey((k) => k + 1);
              }}
              aria-label="Atualizar"
              className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-300 hover:text-white w-11 h-11 sm:w-auto sm:h-auto sm:px-3 sm:py-2 rounded-lg hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              aria-label="Sair"
              className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-300 hover:text-white w-11 h-11 sm:w-auto sm:h-auto sm:px-3 sm:py-2 rounded-lg hover:bg-slate-800 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 pt-4 pb-28 md:py-8 space-y-5 md:space-y-6 print:space-y-0 print:p-0 print:max-w-none">
        <div className="print:hidden">
          <KpiCards
            activeCount={kpiCounts.activeCount}
            totalCapacity={kpiCounts.totalCapacity}
            pendingCount={kpiCounts.pendingCount}
            openIncidentCount={kpiCounts.openIncidentCount}
            onSelect={handleKpiSelect}
          />
        </div>

        <div ref={contentRef} className="scroll-mt-16 md:scroll-mt-24">
          {activeTab === 'occurrences' && (
            <OccurrencesTab
              key={`${activeTab}-${refreshKey}-${openOnly}`}
              onResolved={refreshKpiCounts}
              initialStatus={openOnly ? 'open' : 'all'}
            />
          )}
          {activeTab === 'approvals' && (
            <ApprovalsTab key={`${activeTab}-${refreshKey}`} onApproved={refreshKpiCounts} />
          )}
          {activeTab === 'fleet' && (
            <FleetTab
              key={`${activeTab}-${refreshKey}`}
              currentCapacity={kpiCounts.totalCapacity}
              settingsId={kpiCounts.settingsId ?? undefined}
              onCapacityChanged={refreshKpiCounts}
            />
          )}
          {activeTab === 'stickers' && <StickersTab key={`${activeTab}-${refreshKey}`} />}
        </div>
      </main>

      {/* Phone navigation: a tab bar at the bottom, within thumb reach, with a
          label under each icon and a count where something is waiting. */}
      <nav
        aria-label="Abas do painel (celular)"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-900 border-t border-slate-800 pb-[env(safe-area-inset-bottom)] print:hidden"
      >
        <div className="grid grid-cols-4">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => goToTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={tab.label}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[60px] text-[11px] font-semibold transition-colors ${
                  isActive ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {isActive && <span className="absolute top-0 inset-x-6 h-0.5 rounded-full bg-emerald-400" />}
                <span className="relative">
                  <Icon className="w-5 h-5" />
                  <span className="absolute -top-2 -right-3">{badgeFor(tab.id)}</span>
                </span>
                {tab.shortLabel}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default AdminPage;
