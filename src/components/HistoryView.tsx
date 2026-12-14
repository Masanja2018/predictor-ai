import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import type {
  BasketballMarkets,
  FootballMarkets,
  PredictionRecord,
  Sport,
  TennisMarkets,
} from '../types/predictor';
import { api } from '../lib/api';

export function HistoryView({
  dataSourceFilter,
  onInspectMatch,
}: {
  dataSourceFilter: 'all' | 'demo' | 'real';
  onInspectMatch: (sport: Sport, matchId: string) => void;
}) {
  const [sportFilter, setSportFilter] = useState<'all' | Sport>('all');
  const [onlyEvaluated, setOnlyEvaluated] = useState(false);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getPredictions({
        sport: sportFilter === 'all' ? undefined : sportFilter,
        dataSource: dataSourceFilter,
        onlyEvaluated,
      })
      .then((rows) => {
        if (!cancelled) setPredictions(rows);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sportFilter, dataSourceFilter, onlyEvaluated]);

  const evaluated = predictions.filter((p) => p.outcome !== null);
  const hits = evaluated.filter((p) => p.outcome!.isCorrect).length;
  const avgBrier =
    evaluated.length > 0 ? evaluated.reduce((a, b) => a + b.outcome!.brierScore, 0) / evaluated.length : null;
  const avgLogLoss =
    evaluated.length > 0 ? evaluated.reduce((a, b) => a + b.outcome!.logLoss, 0) / evaluated.length : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232A35] pb-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">Prediction History &amp; Results Tracking</h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Persistent log of generated match predictions, confidence calibration, and realized outcomes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 max-w-full">
          <div className="flex items-center gap-1 p-1 bg-[#11151B] border border-[#232A35] rounded-lg overflow-x-auto max-w-full">
            {(['all', 'football', 'basketball', 'tennis'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSportFilter(s)}
                className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-md capitalize cursor-pointer whitespace-nowrap shrink-0 ${
                  sportFilter === s ? 'bg-emerald-600 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setOnlyEvaluated((v) => !v)}
            className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              onlyEvaluated
                ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                : 'bg-[#11151B] border-[#232A35] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {onlyEvaluated ? 'Showing Evaluated Only' : 'Show Evaluated Only'}
          </button>
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
          <div className="text-xs text-zinc-400">Saved Predictions</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-100">
            {predictions.length}
          </div>
          <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
            {predictions.length - evaluated.length} pending verification
          </div>
        </div>
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
          <div className="text-xs text-zinc-400">Evaluated Accuracy (Verified Only)</div>
          <div
            className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
              evaluated.length > 0 ? 'text-emerald-400' : 'text-amber-300/90 text-base font-sans'
            }`}
          >
            {evaluated.length > 0 ? `${((hits / evaluated.length) * 100).toFixed(1)}%` : 'Insufficient Data'}
          </div>
          <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
            {hits} / {evaluated.length} verified
          </div>
        </div>
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
          <div className="text-xs text-zinc-400">Verified Brier Score</div>
          <div
            className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
              avgBrier !== null ? 'text-zinc-100' : 'text-amber-300/90 text-base font-sans'
            }`}
          >
            {avgBrier !== null ? avgBrier.toFixed(4) : 'Insufficient Data'}
          </div>
        </div>
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
          <div className="text-xs text-zinc-400">Verified Log Loss</div>
          <div
            className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
              avgLogLoss !== null ? 'text-zinc-100' : 'text-amber-300/90 text-base font-sans'
            }`}
          >
            {avgLogLoss !== null ? avgLogLoss.toFixed(4) : 'Insufficient Data'}
          </div>
        </div>
      </div>

      <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5">
        {loading ? (
          <div className="py-12 text-center text-xs text-zinc-400">Loading prediction history...</div>
        ) : predictions.length === 0 ? (
          <div className="py-12 text-center text-sm text-zinc-500">
            No predictions logged matching the current filters.
          </div>
        ) : (
          <>
            {/* Mobile Stacked History Cards */}
            <div className="md:hidden divide-y divide-[#232A35]">
              {predictions.map((p) => {
                const m = p.match;
                const isInsufficient = p.explainability?.dataQuality?.status === 'insufficient';
                let projLabel = 'Insufficient Data';
                if (!isInsufficient) {
                  if (p.sport === 'football') {
                    const mk = p.markets as FootballMarkets;
                    projLabel = `${(mk.homeWinProb * 100).toFixed(0)}/${(mk.drawProb * 100).toFixed(0)}/${(
                      mk.awayWinProb * 100
                    ).toFixed(0)} (xG ${mk.expectedHomeGoals}–${mk.expectedAwayGoals})`;
                  } else if (p.sport === 'basketball') {
                    const mk = p.markets as BasketballMarkets;
                    projLabel = `${mk.homeWinProb >= 0.5 ? m?.homeName ?? 'Home' : m?.awayName ?? 'Away'} · Tot ${
                      mk.expectedTotalPoints
                    }`;
                  } else {
                    const mk = p.markets as TennisMarkets;
                    projLabel = `${mk.playerAWinProb >= 0.5 ? m?.homeName ?? 'P1' : m?.awayName ?? 'P2'} · ~${
                      mk.expectedTotalGames
                    }g`;
                  }
                }

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onInspectMatch(p.sport, p.matchId)}
                    className="w-full text-left py-3.5 min-h-[56px] space-y-2 hover:bg-[#171C24] active:bg-[#1B222C] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400 font-mono tabular-nums">
                      <span className="capitalize text-zinc-300">
                        {p.sport} · {m?.matchDate ?? p.generatedAt.slice(0, 10)}
                      </span>
                      <span className={p.dataSource === 'demo' ? 'text-amber-300/90 font-sans' : 'text-emerald-400 font-sans'}>
                        {p.dataSource === 'demo' ? 'Demo' : p.dataSource === 'imported' ? 'Imported' : 'Manual'}
                      </span>
                    </div>

                    <div className="text-sm font-medium text-zinc-100">
                      {m ? `${m.homeName} vs ${m.awayName}` : p.matchId}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={`font-mono tabular-nums ${isInsufficient ? 'text-amber-300/90 font-sans' : 'text-zinc-300'}`}>
                        {projLabel}
                      </span>
                      <span className="font-mono tabular-nums text-emerald-400">
                        {isInsufficient ? '—' : `Conf ${(p.confidenceScore * 100).toFixed(1)}%`}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs pt-0.5">
                      <div>
                        {!p.outcome ? (
                          <span className="inline-flex items-center gap-1 text-zinc-400">
                            <Clock className="w-3.5 h-3.5" />
                            Pending Verification
                          </span>
                        ) : p.outcome.isCorrect ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Hit ({m?.homeScore}–{m?.awayScore}) · Brier {p.outcome.brierScore.toFixed(3)}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                            <XCircle className="w-3.5 h-3.5" />
                            Miss ({m?.homeScore}–{m?.awayScore}) · Brier {p.outcome.brierScore.toFixed(3)}
                          </span>
                        )}
                      </div>
                      <span className="text-emerald-400 font-medium whitespace-nowrap">Analyze →</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#232A35] text-zinc-400">
                  <tr>
                    <th className="py-2.5 pr-4 font-medium">Sport · Match Date</th>
                    <th className="py-2.5 pr-4 font-medium">Saved Timestamp</th>
                    <th className="py-2.5 pr-4 font-medium">Matchup</th>
                    <th className="py-2.5 pr-4 font-medium">Model Projection</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Confidence</th>
                    <th className="py-2.5 pr-4 font-medium">Verified Result</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Brier</th>
                    <th className="py-2.5 pr-4 font-medium">Source</th>
                    <th className="py-2.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232A35]/70">
                  {predictions.map((p) => {
                    const m = p.match;
                    const isInsufficient = p.explainability?.dataQuality?.status === 'insufficient';
                    let projLabel = 'Insufficient Data';
                    if (!isInsufficient) {
                      if (p.sport === 'football') {
                        const mk = p.markets as FootballMarkets;
                        projLabel = `${(mk.homeWinProb * 100).toFixed(0)}/${(mk.drawProb * 100).toFixed(0)}/${(
                          mk.awayWinProb * 100
                        ).toFixed(0)} (xG ${mk.expectedHomeGoals}–${mk.expectedAwayGoals})`;
                      } else if (p.sport === 'basketball') {
                        const mk = p.markets as BasketballMarkets;
                        projLabel = `${mk.homeWinProb >= 0.5 ? m?.homeName ?? 'Home' : m?.awayName ?? 'Away'} · Tot ${
                          mk.expectedTotalPoints
                        }`;
                      } else {
                        const mk = p.markets as TennisMarkets;
                        projLabel = `${mk.playerAWinProb >= 0.5 ? m?.homeName ?? 'P1' : m?.awayName ?? 'P2'} · ~${
                          mk.expectedTotalGames
                        }g`;
                      }
                    }

                    return (
                      <tr
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onInspectMatch(p.sport, p.matchId)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onInspectMatch(p.sport, p.matchId);
                          }
                        }}
                        className="hover:bg-[#171C24] active:bg-[#1B222C] cursor-pointer transition-colors"
                      >
                        <td className="py-3 pr-4 whitespace-nowrap text-zinc-400 font-mono tabular-nums">
                          <span className="capitalize text-zinc-200">{p.sport}</span> · {m?.matchDate ?? p.generatedAt.slice(0, 10)}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap text-zinc-400 font-mono tabular-nums">
                          {p.generatedAt.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="py-3 pr-4 text-zinc-100 font-medium">
                          {m ? `${m.homeName} vs ${m.awayName}` : p.matchId}
                        </td>
                        <td
                          className={`py-3 pr-4 font-mono tabular-nums ${
                            isInsufficient ? 'text-amber-300/90 font-sans' : 'text-zinc-300'
                          }`}
                        >
                          {projLabel}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-emerald-400">
                          {isInsufficient ? '—' : `${(p.confidenceScore * 100).toFixed(1)}%`}
                        </td>
                        <td className="py-3 pr-4">
                          {!p.outcome ? (
                            <span className="inline-flex items-center gap-1 text-zinc-400">
                              <Clock className="w-3.5 h-3.5" />
                              Pending Verification
                            </span>
                          ) : p.outcome.isCorrect ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Hit ({m?.homeScore}–{m?.awayScore})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                              <XCircle className="w-3.5 h-3.5" />
                              Miss ({m?.homeScore}–{m?.awayScore})
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-zinc-300">
                          {p.outcome ? p.outcome.brierScore.toFixed(4) : '—'}
                        </td>
                        <td className="py-3 pr-4 text-zinc-400">
                          {p.dataSource === 'demo' ? 'Demo' : p.dataSource === 'imported' ? 'Imported' : 'Manual'}
                        </td>
                        <td className="py-3 text-right">
                          <span className="text-emerald-400 font-medium whitespace-nowrap">
                            Analyze →
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
