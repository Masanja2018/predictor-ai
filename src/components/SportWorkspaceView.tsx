import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import type {
  BasketballMarkets,
  Competitor,
  FootballMarkets,
  HeadToHeadSummary,
  MatchRecord,
  PredictionRecord,
  Sport,
  TennisMarkets,
} from '../types/predictor';
import { api } from '../lib/api';

type SportSubTab = 'predictions' | 'schedule' | 'stats' | 'h2h';

export function SportWorkspaceView({
  sport,
  dataSourceFilter,
  onOpenMatchAnalysis,
}: {
  sport: Sport;
  dataSourceFilter: 'all' | 'demo' | 'real';
  onOpenMatchAnalysis: (matchId: string) => void;
}) {
  const [subTab, setSubTab] = useState<SportSubTab>('predictions');
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [competitors, setCompetitors] = useState<Competitor[]>([]);
  const [predictionsMap, setPredictionsMap] = useState<Map<string, PredictionRecord>>(new Map());
  const [fixtureFilter, setFixtureFilter] = useState<'all' | 'scheduled' | 'completed'>('all');
  const [scheduleFilter, setScheduleFilter] = useState<'all' | 'scheduled' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  // H2H state
  const [h2hA, setH2hA] = useState<string>('');
  const [h2hB, setH2hB] = useState<string>('');
  const [h2hData, setH2hData] = useState<HeadToHeadSummary | null>(null);
  const [loadingH2H, setLoadingH2H] = useState(false);

  const loadSportData = async (isCancelled?: () => boolean) => {
    setLoading(true);
    setMatches([]);
    setCompetitors([]);
    setPredictionsMap(new Map());
    try {
      const [mList, cList, pList] = await Promise.all([
        api.getMatches({ sport, dataSource: dataSourceFilter }),
        api.getCompetitors(sport, dataSourceFilter),
        api.getPredictions({ sport, dataSource: dataSourceFilter }),
      ]);
      if (isCancelled?.()) return;
      setMatches(mList);
      setCompetitors(cList);
      const map = new Map<string, PredictionRecord>();
      for (const p of pList) {
        if (p.sport === sport && !map.has(p.matchId)) {
          map.set(p.matchId, p);
        }
      }
      setPredictionsMap(map);

      if (cList.length >= 2) {
        setH2hA((prev) => (prev && cList.some((c) => c.id === prev) ? prev : cList[0].id));
        setH2hB((prev) => (prev && cList.some((c) => c.id === prev) ? prev : cList[1].id));
      }
    } finally {
      if (!isCancelled?.()) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    loadSportData(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [sport, dataSourceFilter]);

  useEffect(() => {
    if (!h2hA || !h2hB || h2hA === h2hB) {
      setH2hData(null);
      return;
    }
    let cancelled = false;
    setLoadingH2H(true);
    api
      .getH2H(sport, h2hA, h2hB)
      .then((res) => {
        if (!cancelled) setH2hData(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingH2H(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sport, h2hA, h2hB]);

  const scheduledMatches = useMemo(
    () => matches.filter((m) => m.status === 'scheduled').sort((a, b) => a.matchDate.localeCompare(b.matchDate)),
    [matches]
  );

  const orderedFixtures = useMemo(() => {
    const completed = matches
      .filter((m) => m.status === 'completed')
      .sort((a, b) => b.matchDate.localeCompare(a.matchDate));
    const list =
      fixtureFilter === 'scheduled'
        ? scheduledMatches
        : fixtureFilter === 'completed'
          ? completed
          : [...scheduledMatches, ...completed];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.homeName.toLowerCase().includes(q) ||
        m.awayName.toLowerCase().includes(q) ||
        m.league.toLowerCase().includes(q)
    );
  }, [matches, scheduledMatches, fixtureFilter, searchQuery]);

  const filteredSchedule = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (scheduleFilter !== 'all' && m.status !== scheduleFilter) return false;
      if (!q) return true;
      return (
        m.homeName.toLowerCase().includes(q) ||
        m.awayName.toLowerCase().includes(q) ||
        m.league.toLowerCase().includes(q)
      );
    });
  }, [matches, scheduleFilter, searchQuery]);

  const sportLabel = sport === 'football' ? 'Football' : sport === 'basketball' ? 'Basketball' : 'Tennis';

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232A35] pb-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">{sportLabel} Analytics & Predictions</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            {sport === 'football'
              ? '1X2, Over/Under goals, BTTS, and Dixon-Coles exact score probabilities'
              : sport === 'basketball'
                ? 'Match winner, projected total points, and point differential modeling'
                : 'Match winner, Set 1 & exact set scores, and Markov total games modeling'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#11151B] border border-[#232A35] rounded-lg max-w-full">
          {(
            [
              ['predictions', 'Predictions'],
              ['schedule', 'Schedule & Results'],
              ['stats', sport === 'tennis' ? 'Player Stats' : 'Team Stats'],
              ['h2h', 'Head-to-Head'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === id
                  ? 'bg-emerald-600 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="h-72 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
          <div className="lg:col-span-2 h-72 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
        </div>
      ) : matches.length === 0 ? (
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-10 text-center space-y-2">
          <p className="text-sm text-zinc-300">No {sportLabel.toLowerCase()} matches found for the selected data source.</p>
          <p className="text-xs text-zinc-500">
            Switch to &ldquo;All Data&rdquo; or import historical {sportLabel.toLowerCase()} records in Data &amp; Import.
          </p>
        </div>
      ) : (
        <>
          {subTab === 'predictions' && (
            <div className="bg-[#11151B] border border-[#232A35] rounded-lg overflow-hidden">
              <div className="px-4 sm:px-5 py-4 border-b border-[#232A35] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
                    {(['all', 'scheduled', 'completed'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setFixtureFilter(st)}
                        className={`px-3 py-2 min-h-[40px] text-xs rounded-sm capitalize cursor-pointer whitespace-nowrap shrink-0 ${
                          fixtureFilter === st
                            ? 'bg-[#171C24] text-emerald-400 font-medium'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs text-zinc-400 font-mono tabular-nums">
                    {scheduledMatches.length} Scheduled · {matches.length - scheduledMatches.length} Completed · Tap any fixture for full Match Analysis
                  </span>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter team, player, league..."
                    className="w-full pl-8 pr-3 py-2 min-h-[40px] text-xs rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {orderedFixtures.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No fixtures match the current filter.
                </div>
              ) : (
                <div className="divide-y divide-[#232A35]">
                  {orderedFixtures.map((m) => {
                    const pred = predictionsMap.get(m.id) ?? null;
                    let quickLine = 'Tap to analyze match';
                    let confLabel = '';
                    let isInsufficientPred = false;

                    if (pred && pred.sport === m.sport) {
                      if (pred.explainability?.dataQuality?.status === 'insufficient') {
                        isInsufficientPred = true;
                        quickLine = 'Insufficient Data';
                      } else {
                        confLabel = `Conf ${(pred.confidenceScore * 100).toFixed(0)}%`;
                        if (m.sport === 'football') {
                          const mk = pred.markets as FootballMarkets;
                          if (typeof mk.homeWinProb === 'number') {
                            quickLine = `${(mk.homeWinProb * 100).toFixed(0)}% / ${(mk.drawProb * 100).toFixed(0)}% / ${(mk.awayWinProb * 100).toFixed(0)}%`;
                          }
                        } else if (m.sport === 'basketball') {
                          const mk = pred.markets as BasketballMarkets;
                          if (typeof mk.homeWinProb === 'number' && typeof mk.expectedTotalPoints === 'number') {
                            quickLine = `${(mk.homeWinProb * 100).toFixed(0)}%–${(mk.awayWinProb * 100).toFixed(0)}% · Tot ${mk.expectedTotalPoints.toFixed(0)}`;
                          }
                        } else {
                          const mk = pred.markets as TennisMarkets;
                          if (typeof mk.playerAWinProb === 'number' && typeof mk.expectedTotalGames === 'number') {
                            quickLine = `${(mk.playerAWinProb * 100).toFixed(0)}%–${(mk.playerBWinProb * 100).toFixed(0)}% · ${mk.expectedTotalGames.toFixed(1)}g`;
                          }
                        }
                      }
                    }

                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onOpenMatchAnalysis(m.id)}
                        className="w-full text-left px-4 sm:px-5 py-4 min-h-[56px] hover:bg-[#171C24] active:bg-[#1B222C] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                            <span className="font-mono tabular-nums text-zinc-300">{m.matchDate}</span>
                            <span aria-hidden="true">·</span>
                            <span>{m.league}</span>
                            {m.surface && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{m.surface}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className={m.status === 'scheduled' ? 'text-emerald-400 font-medium' : 'text-zinc-300'}>
                              {m.status === 'scheduled' ? 'Scheduled' : `Final ${m.homeScore}–${m.awayScore}`}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={m.dataSource === 'demo' ? 'text-amber-300/90' : 'text-emerald-400'}>
                              {m.dataSource === 'demo' ? 'Demo Prediction' : 'Real Data'}
                            </span>
                          </div>
                          <div className="text-sm sm:text-base font-medium text-zinc-100 truncate">
                            {m.homeName} <span className="text-zinc-500 font-normal">vs</span> {m.awayName}
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                          <div className="text-left sm:text-right">
                            <div
                              className={`text-xs font-mono tabular-nums font-medium ${
                                isInsufficientPred ? 'text-amber-300/90 font-sans' : 'text-emerald-400'
                              }`}
                            >
                              {quickLine}
                            </div>
                            {confLabel && (
                              <div className="text-[11px] font-mono tabular-nums text-zinc-500">
                                {confLabel}
                              </div>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-zinc-300 whitespace-nowrap">
                            Analyze
                            <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {subTab === 'schedule' && (
            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
                  {(['all', 'scheduled', 'completed'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setScheduleFilter(st)}
                      className={`px-3 py-2 min-h-[40px] text-xs rounded-sm capitalize cursor-pointer ${
                        scheduleFilter === st ? 'bg-[#171C24] text-emerald-400 font-medium' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter team, player, league..."
                    className="w-full pl-8 pr-3 py-2 min-h-[40px] text-xs rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Mobile Schedule Cards */}
              <div className="md:hidden divide-y divide-[#232A35]">
                {filteredSchedule.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenMatchAnalysis(m.id)}
                    className="w-full text-left py-3.5 min-h-[56px] space-y-1.5 hover:bg-[#171C24] active:bg-[#1B222C] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="font-mono tabular-nums">{m.matchDate} · {m.league}</span>
                      <span className={m.dataSource === 'demo' ? 'text-amber-300/90' : 'text-emerald-400'}>
                        {m.dataSource === 'demo' ? 'Demo' : m.dataSource === 'imported' ? 'Imported' : 'Manual'}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-zinc-100">
                      {m.homeName} <span className="text-zinc-500 font-normal">vs</span> {m.awayName}
                    </div>
                    <div className="flex items-center justify-between text-xs pt-0.5">
                      <span className="font-mono tabular-nums text-zinc-300 capitalize">
                        {m.status === 'completed' ? `Final ${m.homeScore} – ${m.awayScore}` : m.status}
                      </span>
                      <span className="text-emerald-400 font-medium">Analyze →</span>
                    </div>
                  </button>
                ))}
              </div>

              {/* Desktop Schedule Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#232A35] text-zinc-400">
                    <tr>
                      <th className="py-2.5 pr-4 font-medium">Date</th>
                      <th className="py-2.5 pr-4 font-medium">Matchup</th>
                      <th className="py-2.5 pr-4 font-medium">Competition</th>
                      <th className="py-2.5 pr-4 font-medium">Status</th>
                      <th className="py-2.5 pr-4 font-medium text-right">Score</th>
                      <th className="py-2.5 pr-4 font-medium">Source</th>
                      <th className="py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232A35]/70">
                    {filteredSchedule.map((m) => (
                      <tr
                        key={m.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenMatchAnalysis(m.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onOpenMatchAnalysis(m.id);
                          }
                        }}
                        className="hover:bg-[#171C24] active:bg-[#1B222C] cursor-pointer transition-colors"
                      >
                        <td className="py-3 pr-4 font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                          {m.matchDate}
                        </td>
                        <td className="py-3 pr-4 text-zinc-100 font-medium">
                          {m.homeName} vs {m.awayName}
                        </td>
                        <td className="py-3 pr-4 text-zinc-400">
                          {m.league}
                          {m.surface ? ` · ${m.surface}` : ''}
                        </td>
                        <td className="py-3 pr-4 text-zinc-300 capitalize">{m.status}</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-200">
                          {m.status === 'completed' ? `${m.homeScore} – ${m.awayScore}` : '—'}
                        </td>
                        <td className="py-3 pr-4 text-zinc-400">
                          {m.dataSource === 'demo' ? 'Demo' : m.dataSource === 'imported' ? 'Imported' : 'Manual'}
                        </td>
                        <td className="py-3 text-right">
                          <span className="text-emerald-400 font-medium whitespace-nowrap">
                            Analyze →
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subTab === 'stats' && (
            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5">
              {/* Mobile Stats Cards */}
              <div className="md:hidden divide-y divide-[#232A35]">
                {competitors.map((c) => (
                  <div key={c.id} className="py-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-medium text-zinc-100">{c.name}</div>
                        <div className="text-zinc-400">{c.leagueOrTour}</div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-emerald-400 font-semibold">{c.elo} Elo</div>
                        <div className="text-zinc-400">
                          {sport === 'football' ? `${c.wins}-${c.draws}-${c.losses}` : `${c.wins}-${c.losses}`}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px] bg-[#090B0E] border border-[#1E242E] rounded p-2.5">
                      {sport === 'football' && (
                        <>
                          <div>
                            <span className="text-zinc-500 font-sans block">Attack</span>
                            <span className="text-zinc-200">
                              {c.attackRating !== null && c.attackRating !== undefined ? c.attackRating.toFixed(2) : 'Insufficient Data'}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 font-sans block">Defense</span>
                            <span className="text-zinc-200">
                              {c.defenseRating !== null && c.defenseRating !== undefined ? c.defenseRating.toFixed(2) : 'Insufficient Data'}
                            </span>
                          </div>
                        </>
                      )}
                      {sport === 'basketball' && (
                        <>
                          <div>
                            <span className="text-zinc-500 font-sans block">ORtg / DRtg</span>
                            <span className="text-zinc-200">
                              {c.offensiveRtg !== null && c.offensiveRtg !== undefined ? c.offensiveRtg.toFixed(1) : '—'} /{' '}
                              {c.defensiveRtg !== null && c.defensiveRtg !== undefined ? c.defensiveRtg.toFixed(1) : '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 font-sans block">Pace</span>
                            <span className="text-zinc-200">
                              {c.pace !== null && c.pace !== undefined ? c.pace.toFixed(1) : 'Insufficient Data'}
                            </span>
                          </div>
                        </>
                      )}
                      {sport === 'tennis' && (
                        <>
                          <div>
                            <span className="text-zinc-500 font-sans block">H / C / G Elo</span>
                            <span className="text-zinc-200">
                              {c.surfaceElo ? `${c.surfaceElo.hard}/${c.surfaceElo.clay}/${c.surfaceElo.grass}` : 'Insufficient Data'}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 font-sans block">1st Serve %</span>
                            <span className="text-zinc-200">
                              {c.firstServeWinPct !== null && c.firstServeWinPct !== undefined
                                ? `${c.firstServeWinPct.toFixed(1)}%`
                                : 'Insufficient Data'}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-500">Recent Form</span>
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        {c.recentForm.length === 0 ? (
                          <span className="text-amber-300/80 font-sans">Insufficient Data</span>
                        ) : (
                          c.recentForm.map((f, idx) => (
                            <span
                              key={idx}
                              className={f === 'W' ? 'text-emerald-400 font-semibold' : f === 'D' ? 'text-zinc-400' : 'text-zinc-500'}
                            >
                              {f}
                            </span>
                          ))
                        )}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Stats Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#232A35] text-zinc-400">
                    <tr>
                      <th className="py-2.5 pr-4 font-medium">{sport === 'tennis' ? 'Player' : 'Team'}</th>
                      <th className="py-2.5 pr-4 font-medium">League / Tour</th>
                      <th className="py-2.5 pr-4 font-medium text-right">Elo</th>
                      <th className="py-2.5 pr-4 font-medium text-right">Record</th>
                      {sport === 'football' && (
                        <>
                          <th className="py-2.5 pr-4 font-medium text-right">Attack</th>
                          <th className="py-2.5 pr-4 font-medium text-right">Defense</th>
                        </>
                      )}
                      {sport === 'basketball' && (
                        <>
                          <th className="py-2.5 pr-4 font-medium text-right">ORtg</th>
                          <th className="py-2.5 pr-4 font-medium text-right">DRtg</th>
                          <th className="py-2.5 pr-4 font-medium text-right">Pace</th>
                        </>
                      )}
                      {sport === 'tennis' && (
                        <>
                          <th className="py-2.5 pr-4 font-medium text-right">Hard / Clay / Grass</th>
                          <th className="py-2.5 pr-4 font-medium text-right">1st Srv %</th>
                        </>
                      )}
                      <th className="py-2.5 font-medium text-right">Recent Form</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232A35]/70">
                    {competitors.map((c) => (
                      <tr key={c.id} className="hover:bg-[#171C24]/60">
                        <td className="py-3 pr-4 font-medium text-zinc-100">{c.name}</td>
                        <td className="py-3 pr-4 text-zinc-400">{c.leagueOrTour}</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-emerald-400 font-medium">
                          {c.elo}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                          {sport === 'football' ? `${c.wins}-${c.draws}-${c.losses}` : `${c.wins}-${c.losses}`}
                        </td>
                        {sport === 'football' && (
                          <>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.attackRating !== null && c.attackRating !== undefined
                                ? c.attackRating.toFixed(2)
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.defenseRating !== null && c.defenseRating !== undefined
                                ? c.defenseRating.toFixed(2)
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                          </>
                        )}
                        {sport === 'basketball' && (
                          <>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.offensiveRtg !== null && c.offensiveRtg !== undefined
                                ? c.offensiveRtg.toFixed(1)
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.defensiveRtg !== null && c.defensiveRtg !== undefined
                                ? c.defensiveRtg.toFixed(1)
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.pace !== null && c.pace !== undefined
                                ? c.pace.toFixed(1)
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                          </>
                        )}
                        {sport === 'tennis' && (
                          <>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.surfaceElo
                                ? `${c.surfaceElo.hard} / ${c.surfaceElo.clay} / ${c.surfaceElo.grass}`
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                              {c.firstServeWinPct !== null && c.firstServeWinPct !== undefined
                                ? `${c.firstServeWinPct.toFixed(1)}%`
                                : <span className="text-amber-300/80 font-sans">Insufficient Data</span>}
                            </td>
                          </>
                        )}
                        <td className="py-3 text-right font-mono tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            {c.recentForm.length === 0 ? (
                              <span className="text-amber-300/80 font-sans">Insufficient Data</span>
                            ) : (
                              c.recentForm.map((f, idx) => (
                                <span
                                  key={idx}
                                  className={
                                    f === 'W'
                                      ? 'text-emerald-400 font-semibold'
                                      : f === 'D'
                                        ? 'text-zinc-400'
                                        : 'text-zinc-500'
                                  }
                                >
                                  {f}
                                </span>
                              ))
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subTab === 'h2h' && (
            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 text-xs">
                  <span className="text-zinc-400 block">Competitor A</span>
                  <select
                    value={h2hA}
                    onChange={(e) => setH2hA(e.target.value)}
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 text-xs focus:outline-none focus:border-emerald-500"
                  >
                    {competitors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-xs">
                  <span className="text-zinc-400 block">Competitor B</span>
                  <select
                    value={h2hB}
                    onChange={(e) => setH2hB(e.target.value)}
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 text-xs focus:outline-none focus:border-emerald-500"
                  >
                    {competitors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {h2hA === h2hB ? (
                <p className="text-xs text-zinc-500">Select two distinct competitors to analyze head-to-head history.</p>
              ) : loadingH2H ? (
                <p className="text-xs text-zinc-400">Loading head-to-head series...</p>
              ) : h2hData ? (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[#232A35]">
                    <div>
                      <div className="text-xs text-zinc-400">Total Meetings</div>
                      <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-100">
                        {h2hData.totalMeetings}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-400 truncate">{h2hData.competitorAName} Wins</div>
                      <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-400">
                        {h2hData.aWins}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-400 truncate">{h2hData.competitorBName} Wins</div>
                      <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-200">
                        {h2hData.bWins}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-zinc-400">Avg Score</div>
                      <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-200">
                        {h2hData.avgScoreA.toFixed(1)} – {h2hData.avgScoreB.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {h2hData.meetings.length === 0 ? (
                    <p className="text-xs text-zinc-500">No completed head-to-head meetings recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[#232A35] border-t border-[#232A35]">
                      {h2hData.meetings.map((m) => (
                        <div key={m.id} className="py-3 flex items-center justify-between text-xs">
                          <div className="space-y-0.5">
                            <div className="text-zinc-200 font-medium">
                              {m.homeName} vs {m.awayName}
                            </div>
                            <div className="text-zinc-500 font-mono tabular-nums">
                              {m.matchDate} · {m.league}
                              {m.surface ? ` · ${m.surface}` : ''}
                            </div>
                          </div>
                          <div className="font-mono tabular-nums font-semibold text-emerald-400">
                            {m.homeScore} – {m.awayScore}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
