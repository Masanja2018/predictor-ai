import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CircleDot,
  Database,
  History,
  LayoutDashboard,
  Menu,
  ShieldCheck,
  Trophy,
  X,
} from 'lucide-react';
import type { OverviewSummary, Sport } from './types/predictor';
import { api } from './lib/api';
import { OverviewView } from './components/OverviewView';
import { SportWorkspaceView } from './components/SportWorkspaceView';
import { MatchAnalysisPage } from './components/MatchAnalysisPage';
import { BacktestingView } from './components/BacktestingView';
import { HistoryView } from './components/HistoryView';
import { DataImportView } from './components/DataImportView';
import { SystemHealthView } from './components/SystemHealthView';

type NavSection =
  | 'overview'
  | 'football'
  | 'basketball'
  | 'tennis'
  | 'backtesting'
  | 'history'
  | 'import'
  | 'health';

const VALID_SECTIONS: NavSection[] = [
  'overview',
  'football',
  'basketball',
  'tennis',
  'backtesting',
  'history',
  'import',
  'health',
];

function parseHashRoute(): {
  section: NavSection;
  dataSourceFilter: 'all' | 'demo' | 'real';
  analysisMatchId: string | null;
} {
  if (typeof window === 'undefined') {
    return { section: 'overview', dataSourceFilter: 'all', analysisMatchId: null };
  }
  const raw = window.location.hash.replace(/^#/, '');
  const params = new URLSearchParams(raw);
  const rawView = params.get('view') as NavSection | null;
  const rawTier = params.get('tier');
  const rawMatch = params.get('match');
  return {
    section: rawView && VALID_SECTIONS.includes(rawView) ? rawView : 'overview',
    dataSourceFilter: rawTier === 'demo' || rawTier === 'real' ? rawTier : 'all',
    analysisMatchId: rawMatch && rawMatch.trim().length > 0 ? rawMatch.trim() : null,
  };
}

export default function App() {
  const initialHashPresent = typeof window !== 'undefined' && window.location.hash.length > 1;
  const initialRoute = parseHashRoute();
  const [section, setSection] = useState<NavSection>(initialRoute.section);
  const [dataSourceFilter, setDataSourceFilter] = useState<'all' | 'demo' | 'real'>(initialRoute.dataSourceFilter);
  const [overview, setOverview] = useState<OverviewSummary | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [analysisMatchId, setAnalysisMatchId] = useState<string | null>(initialRoute.analysisMatchId);
  const [backtestSport, setBacktestSport] = useState<Sport>('football');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const refreshOverview = async () => {
    setLoadingOverview(true);
    try {
      const data = await api.getOverview(dataSourceFilter);
      setOverview(data);
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    if (initialHashPresent) return;
    api
      .getUserSettings()
      .then((settings) => {
        setDataSourceFilter(settings.dataSourceFilter);
        if (settings.defaultSection && VALID_SECTIONS.includes(settings.defaultSection)) {
          setSection(settings.defaultSection);
        }
        if (settings.preferredSport) {
          setBacktestSport(settings.preferredSport);
        }
      })
      .catch(() => {
        // Non-fatal fallback to defaults
      });
  }, [initialHashPresent]);

  useEffect(() => {
    const params = new URLSearchParams();
    params.set('view', section);
    if (dataSourceFilter !== 'all') params.set('tier', dataSourceFilter);
    if (analysisMatchId) params.set('match', analysisMatchId);
    const nextHash = `#${params.toString()}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [section, dataSourceFilter, analysisMatchId]);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      setSection(parsed.section);
      setDataSourceFilter(parsed.dataSourceFilter);
      setAnalysisMatchId(parsed.analysisMatchId);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    refreshOverview();
  }, [dataSourceFilter]);

  const handleChangeDataSourceFilter = (nextTier: 'all' | 'demo' | 'real') => {
    setDataSourceFilter(nextTier);
    api.updateUserSettings({ dataSourceFilter: nextTier }).catch(() => {});
  };

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const navItems: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'football', label: 'Football', icon: Trophy },
    { id: 'basketball', label: 'Basketball', icon: Activity },
    { id: 'tennis', label: 'Tennis', icon: CircleDot },
    { id: 'backtesting', label: 'Model Evaluation', icon: BarChart3 },
    { id: 'history', label: 'Prediction History', icon: History },
    { id: 'import', label: 'Data & Import', icon: Database },
    { id: 'health', label: 'System Health', icon: ShieldCheck },
  ];

  const sectionLabel = analysisMatchId
    ? `${navItems.find((n) => n.id === section)?.label ?? 'Match'} / Match Analysis`
    : navItems.find((n) => n.id === section)?.label ?? 'Overview';

  const handleSelectNav = (id: NavSection) => {
    setAnalysisMatchId(null);
    setSection(id);
    setMobileMenuOpen(false);
    api.updateUserSettings({ defaultSection: id }).catch(() => {});
  };

  const handleOpenMatch = (sport: Sport, matchId: string) => {
    setSection(sport);
    setAnalysisMatchId(matchId);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-dvh bg-[#090B0E] text-zinc-100 flex flex-col lg:flex-row overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-[#0D1015] border-r border-[#232A35]">
        <div className="h-16 px-6 flex items-center border-b border-[#232A35]">
          <button
            type="button"
            onClick={() => handleSelectNav('overview')}
            className="text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            PREDICTOR <span className="text-emerald-400">AI</span>
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#171C24] text-emerald-400'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#12161D]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#232A35] text-[11px] text-zinc-500 space-y-1">
          <div className="font-medium text-zinc-400">Statistical ML Engine</div>
          <div>Local SQLite · Zero Paid APIs</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div className="fixed inset-0 bg-black/75" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] h-full max-h-dvh bg-[#0D1015] border-r border-[#232A35] flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-[#232A35]">
              <span className="text-base font-bold tracking-tight text-zinc-100">
                PREDICTOR <span className="text-emerald-400">AI</span>
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-zinc-400 hover:text-zinc-100 cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNav(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#171C24] text-emerald-400'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#12161D]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-16 px-4 sm:px-8 border-b border-[#232A35] bg-[#090B0E] flex items-center justify-between gap-3 sm:gap-8">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center -ml-2 text-zinc-400 hover:text-zinc-100 cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-zinc-400 truncate">
              <span className="lg:hidden font-semibold text-zinc-100 mr-1.5">PREDICTOR AI /</span>
              <span className="hidden lg:inline">Workspace / </span>
              <span className="text-zinc-100 font-medium">{sectionLabel}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleSelectNav('import')}
            className="px-3 sm:px-4 py-2 min-h-[44px] text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-zinc-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="sm:hidden">Import / Log</span>
            <span className="hidden sm:inline">Import or Log Match</span>
          </button>
        </header>

        {/* Workspace Toolbar: Data Source Scope Filter (Demo vs Real separation) */}
        <div className="px-4 sm:px-8 py-3 border-b border-[#232A35]/70 bg-[#0B0E12] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-zinc-400">
            Active Dataset Scope:{' '}
            <span className="text-zinc-200 font-medium">
              {dataSourceFilter === 'all'
                ? 'Combined (Demo Dataset + Imported Real)'
                : dataSourceFilter === 'demo'
                  ? 'Demo Dataset Only'
                  : 'Imported & Manual Real Data Only'}
            </span>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#11151B] border border-[#232A35] rounded-md overflow-x-auto max-w-full">
            {(
              [
                ['all', 'All Data'],
                ['demo', 'Demo Dataset'],
                ['real', 'Real Data'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => handleChangeDataSourceFilter(id)}
                className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dataSourceFilter === id
                    ? 'bg-[#1C232E] text-emerald-400'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Viewport */}
        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {analysisMatchId ? (
            <MatchAnalysisPage
              matchId={analysisMatchId}
              onBack={(returnSport) => {
                setAnalysisMatchId(null);
                setSection(returnSport);
              }}
              onOpenHistory={() => {
                setAnalysisMatchId(null);
                setSection('history');
              }}
              onDataChanged={refreshOverview}
            />
          ) : (
            <>
              {section === 'overview' &&
                (loadingOverview || !overview ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-28 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
                      ))}
                    </div>
                    <div className="h-64 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
                  </div>
                ) : (
                  <OverviewView
                    overview={overview}
                    onNavigateSport={(s) => {
                      setAnalysisMatchId(null);
                      setSection(s);
                    }}
                    onNavigateBacktests={(s) => {
                      setAnalysisMatchId(null);
                      setBacktestSport(s);
                      setSection('backtesting');
                    }}
                    onSelectMatch={handleOpenMatch}
                  />
                ))}

              {(section === 'football' || section === 'basketball' || section === 'tennis') && (
                <SportWorkspaceView
                  key={section}
                  sport={section}
                  dataSourceFilter={dataSourceFilter}
                  onOpenMatchAnalysis={(matchId) => setAnalysisMatchId(matchId)}
                />
              )}

              {section === 'backtesting' && (
                <BacktestingView initialSport={backtestSport} dataSourceFilter={dataSourceFilter} />
              )}

              {section === 'history' && (
                <HistoryView dataSourceFilter={dataSourceFilter} onInspectMatch={handleOpenMatch} />
              )}

              {section === 'import' && <DataImportView onDataChanged={refreshOverview} />}

              {section === 'health' && <SystemHealthView />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
