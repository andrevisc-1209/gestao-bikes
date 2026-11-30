import type { ReactNode } from 'react';
import { PieChart, Tag, Clock, BellRing, AlertTriangle } from 'lucide-react';

// The real share of spaces taken. It goes past 100 when more bikes are active
// than the bike room holds, so the admin sees by how much it is over.
export function occupancyPercent(active: number, capacity: number): number {
  if (capacity <= 0) return 0;
  return Math.round((active / capacity) * 100);
}

export type OccupancyLevel = 'ok' | 'near' | 'full' | 'over';

// near: 90% or more; full: exactly at capacity; over: more bikes than spaces.
export function occupancyLevel(active: number, capacity: number): OccupancyLevel {
  if (capacity <= 0) return active > 0 ? 'over' : 'ok';
  if (active > capacity) return 'over';
  if (active === capacity) return 'full';
  return active / capacity >= 0.9 ? 'near' : 'ok';
}

const LEVEL_STYLE: Record<OccupancyLevel, { accent: string; bar: string; chip: string; icon: string }> = {
  ok: { accent: 'bg-emerald-500', bar: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700', icon: 'bg-emerald-50 text-emerald-600 ring-emerald-100' },
  near: { accent: 'bg-amber-500', bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700', icon: 'bg-amber-50 text-amber-600 ring-amber-100' },
  full: { accent: 'bg-amber-500', bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700', icon: 'bg-amber-50 text-amber-600 ring-amber-100' },
  over: { accent: 'bg-rose-500', bar: 'bg-rose-500', chip: 'bg-rose-50 text-rose-700', icon: 'bg-rose-50 text-rose-600 ring-rose-100' },
};

function occupancyCaption(active: number, capacity: number, level: OccupancyLevel): string {
  const free = capacity - active;
  if (level === 'over') return `${active - capacity} ${active - capacity === 1 ? 'bike' : 'bikes'} acima das vagas`;
  if (level === 'full') return 'Lotado: nenhuma vaga livre';
  return `${free} ${free === 1 ? 'vaga livre' : 'vagas livres'}`;
}

export type KpiTarget = 'fleet' | 'approvals' | 'occurrences';

interface CardProps {
  label: string;
  shortLabel: string;
  icon: ReactNode;
  iconClass: string;
  accentClass: string;
  // What tapping the card opens, read by screen readers ("abrir Frota").
  actionLabel: string;
  onClick?: () => void;
  children: ReactNode;
}

// On a phone the cards sit two by two and drop their captions, so the tab's
// own list shows on the first screen. Each card is a shortcut to its tab.
function Card({ label, shortLabel, icon, iconClass, accentClass, actionLabel, onClick, children }: CardProps) {
  const body = (
    <>
      <span className={`absolute inset-y-0 left-0 w-1 ${accentClass}`} aria-hidden="true" />
      <div className="flex items-start justify-between gap-2 mb-1.5 sm:mb-3">
        <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <span className="sm:hidden">{shortLabel}</span>
          <span className="hidden sm:inline">{label}</span>
        </span>
        <div className={`hidden sm:block p-2.5 rounded-xl ring-1 ${iconClass}`}>{icon}</div>
      </div>
      {children}
    </>
  );
  const className =
    'relative overflow-hidden bg-white p-3 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm text-left w-full';
  if (!onClick) return <div className={className}>{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: ${actionLabel}`}
      className={`${className} hover:shadow-md hover:border-slate-300 active:scale-[0.98] transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500`}
    >
      {body}
    </button>
  );
}

interface KpiCardsProps {
  activeCount: number;
  totalCapacity: number;
  pendingCount: number;
  openIncidentCount: number;
  onSelect?: (target: KpiTarget) => void;
}

function KpiCards({ activeCount, totalCapacity, pendingCount, openIncidentCount, onSelect }: KpiCardsProps) {
  const select = (target: KpiTarget) => (onSelect ? () => onSelect(target) : undefined);
  const pct = occupancyPercent(activeCount, totalCapacity);
  const level = occupancyLevel(activeCount, totalCapacity);
  const style = LEVEL_STYLE[level];
  const excess = activeCount - totalCapacity;

  return (
    <div className="space-y-4">
      {level === 'over' && (
        <div
          role="alert"
          className="flex items-start gap-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl px-4 py-3.5"
        >
          <div className="p-2 rounded-xl bg-rose-100 text-rose-600 shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="text-sm">
            <p className="font-bold">Bicicletário acima da capacidade</p>
            <p className="text-xs text-rose-700 mt-0.5">
              {activeCount} bikes ativas para {totalCapacity} {totalCapacity === 1 ? 'vaga' : 'vagas'} ({excess} a
              mais). Aumente a capacidade na aba Frota ou dê baixa nas bikes que saíram do prédio.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card
          label="Ocupação do Bicicletário"
          shortLabel="Ocupação"
          actionLabel="abrir Frota"
          onClick={select('fleet')}
          icon={<PieChart className="w-4 h-4" />}
          iconClass={style.icon}
          accentClass={style.accent}
        >
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">{activeCount}</span>
            <span className="text-xs sm:text-sm font-semibold text-slate-400">/ {totalCapacity}<span className="hidden sm:inline"> vagas</span></span>
            <span className={`ml-auto text-xs font-bold px-2 py-0.5 rounded-full ${style.chip}`}>{pct}%</span>
          </div>
          <div className="w-full bg-slate-100 h-1.5 sm:h-2.5 rounded-full mt-2 sm:mt-3 overflow-hidden">
            <div
              className={`${style.bar} h-full rounded-full transition-all duration-500`}
              style={{ width: `${Math.min(100, pct)}%` }}
            />
          </div>
          <p
            className={`text-[11px] sm:text-xs mt-1.5 sm:mt-2 ${level === 'over' ? 'font-semibold text-rose-600' : level === 'ok' ? 'text-slate-400' : 'font-semibold text-amber-600'}`}
          >
            {occupancyCaption(activeCount, totalCapacity, level)}
          </p>
        </Card>

        <Card
          label="Bikes Adesivadas (Ativas)"
          shortLabel="Ativas"
          actionLabel="abrir Frota"
          onClick={select('fleet')}
          icon={<Tag className="w-4 h-4" />}
          iconClass="bg-blue-50 text-blue-600 ring-blue-100"
          accentClass="bg-blue-500"
        >
          <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tabular-nums">{activeCount}</div>
          <p className="hidden sm:block text-xs text-slate-400 mt-2">Com adesivo QR Code ativo</p>
        </Card>

        <Card
          label="Aguardando Adesivo"
          shortLabel="Aguardando"
          actionLabel="abrir Aprovações"
          onClick={select('approvals')}
          icon={<Clock className="w-4 h-4" />}
          iconClass="bg-amber-50 text-amber-600 ring-amber-100"
          accentClass="bg-amber-500"
        >
          <div className="text-2xl sm:text-3xl font-extrabold text-amber-600 tabular-nums">{pendingCount}</div>
          <p className="hidden sm:block text-xs text-slate-400 mt-2">Novos cadastros para numerar</p>
        </Card>

        <Card
          label="Ocorrências via QR Code"
          shortLabel="Ocorrências"
          actionLabel="abrir ocorrências em aberto"
          onClick={select('occurrences')}
          icon={<BellRing className="w-4 h-4" />}
          iconClass="bg-rose-50 text-rose-600 ring-rose-100"
          accentClass="bg-rose-500"
        >
          <div className="text-2xl sm:text-3xl font-extrabold text-rose-600 tabular-nums">{openIncidentCount}</div>
          <p className="hidden sm:block text-xs text-slate-400 mt-2">Notificações pendentes de baixa</p>
        </Card>
      </div>
    </div>
  );
}

export default KpiCards;
