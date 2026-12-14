import { ArrowRight, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import type {
  BasketballMarkets,
  FootballMarkets,
  OverviewSummary,
  Sport,
  TennisMarkets,
} from '../types/predictor';
import { CalibrationReliabilityChart } from './Charts';

function sportTitle(s: Sport): string {
  if (s === 'football') return 'Football';
  if (s === 'basketball') return 'Basketball';
  return 'Tennis';
}

export function OverviewView({
  overview,
  onNavigateSport,
  onNavigateBacktests,
  onSelectMatch,
}: {
  overview: OverviewSummary;
  onNavigateSport: (sport: Sport) => void;
  onNavigateBacktests: (sport: Sport) => void;
  onSelectMatch: (sport: Sport, matchId: string) => void;
}) {
  const totalMatches =
    overview.countsBySport.football.total +
    overview.countsBySport.basketball.total +
    overview.countsBySport.tennis.total;
  const totalDemo =
    overview.countsBySport.football.demo +
    overview.countsBySport.basketball.demo +
    overview.countsBySport.tennis.demo;
  const totalReal =
    overview.countsBySport.football.real +
    overview.countsBySport.basketball.real +
    overview.countsBySport.tennis.real;

  const sports: Sport[] = ['football', 'basketball', 'tennis'];
  const sportsWithBt = sports.filter((s) => overview.latestBacktests[s] && overview.latestBacktests[s]!.sampleCount > 0);
  const avgBacktestAcc =
    sportsWithBt.length > 0
      ? sportsWithBt.reduce((acc, s) => acc + (overview.latestBacktests[s]?.accuracy ?? 0), 0) / sportsWithBt.length
      : null;

  const avgBacktestBrier =
    sportsWithBt.length > 0
      ? sportsWithBt.reduce((acc, s) => acc + (overview.latestBacktests[s]?.brierScore ?? 0), 0) / sportsWithBt.length
      : null;

  return (
    <div className="space-y-8">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-5">
          <div className="text-xs text-zinc-400">Matches in Persistent DB</div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-zinc-100">
            {totalMatches}
          </div>
          <div className="mt-2 text-xs text-zinc-400 font-mono tabular-nums">
            {totalReal} Real · {totalDemo} Demo
          </div>
        </div>

        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-5">
          <div className="text-xs text-zinc-400">Evaluated Accuracy (Verified Only)</div>
          <div
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              overview.overallAccuracy !== null ? 'text-emerald-400' : 'text-amber-300/90 text-lg font-sans'
            }`}
          >
            {overview.overallAccuracy !== null ? `${(overview.overallAccuracy * 100).toFixed(1)}%` : 'Insufficient Data'}
          </div>
          <div className="mt-2 text-xs text-zinc-400 font-mono tabular-nums">
            {overview.evaluatedCount} verified / {overview.predictionsCount} saved predictions
          </div>
        </div>

        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-5">
          <div className="text-xs text-zinc-400">Walk-Forward Backtest Accuracy</div>
          <div
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              avgBacktestAcc !== null ? 'text-zinc-100' : 'text-amber-300/90 text-lg font-sans'
            }`}
          >
            {avgBacktestAcc !== null ? `${(avgBacktestAcc * 100).toFixed(1)}%` : 'Insufficient Data'}
          </div>
          <div className="mt-2 text-xs text-zinc-400 font-mono tabular-nums">
            {avgBacktestBrier !== null
              ? `Mean Backtest Brier ${avgBacktestBrier.toFixed(4)}`
              : 'Across Football, Basketball, Tennis'}
          </div>
        </div>

        <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-5">
          <div className="text-xs text-zinc-400">Chronological Leakage Guard</div>
          <div className="mt-2 flex items-center gap-2 text-lg font-semibold text-emerald-400">
            <ShieldCheck className="w-5 h-5" />
            <span>Strict Prior Cut</span>
          </div>
          <div className="mt-2 text-xs text-zinc-400">
            Train &lt; Target Date enforced
          </div>
        </div>
      </div>

      {/* Evaluated Predictions Performance (Verified Results Only) */}
      <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232A35] pb-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Live Model Performance (Verified Predictions Only)
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Computed strictly from saved timestamped predictions compared against verified final scores
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-zinc-400">
            n = {overview.evaluatedCount} verified
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <div className="text-zinc-400">Verified Hit Rate</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-emerald-400">
              {overview.overallAccuracy !== null ? `${(overview.overallAccuracy * 100).toFixed(1)}%` : 'Insufficient Data'}
            </div>
          </div>
          <div>
            <div className="text-zinc-400">Verified Brier Score</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-zinc-100">
              {overview.overallBrier !== null ? overview.overallBrier.toFixed(4) : 'Insufficient Data'}
            </div>
          </div>
          <div>
            <div className="text-zinc-400">Verified Log Loss</div>
            <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-zinc-100">
              {overview.overallLogLoss !== null ? overview.overallLogLoss.toFixed(4) : 'Insufficient Data'}
            </div>
          </div>
        </div>
      </section>

      {/* Sport Model Snapshots */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">Sport Prediction Engines</h2>
          <span className="text-xs text-zinc-400">Independent statistical models per sport</span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {sports.map((s) => {
            const counts = overview.countsBySport[s];
            const bt = overview.latestBacktests[s];
            const modelDesc =
              s === 'football'
                ? 'Dixon-Coles Poisson + L2 Logistic'
                : s === 'basketball'
                  ? 'Ridge Margin + Calibrated Normal CDF'
                  : 'Surface Elo + Markov Set Chain';

            return (
              <div
                key={s}
                className="bg-[#11151B] border border-[#232A35] rounded-lg p-5 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-zinc-100">{sportTitle(s)}</h3>
                    <span className="text-xs font-mono tabular-nums text-zinc-400">
                      {counts.scheduled} upcoming · {counts.completed} final
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">{modelDesc}</p>

                  {bt && bt.sampleCount > 0 ? (
                    <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#232A35] text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-zinc-500">Accuracy</div>
                        <div className="text-emerald-400 font-semibold mt-0.5">
                          {(bt.accuracy * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-zinc-500">Brier</div>
                        <div className="text-zinc-200 font-semibold mt-0.5">{bt.brierScore.toFixed(3)}</div>
                      </div>
                      <div>
                        <div className="text-zinc-500">ECE</div>
                        <div className="text-zinc-200 font-semibold mt-0.5">{(bt.ece * 100).toFixed(1)}%</div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-amber-300/90 pt-3 border-t border-[#232A35]">
                      {bt ? 'Insufficient Data (< 12 matches in scope)' : 'No backtest run recorded yet.'}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[#232A35]">
                  <button
                    type="button"
                    onClick={() => onNavigateBacktests(s)}
                    className="min-h-[40px] py-1.5 px-1 text-xs text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                  >
                    Inspect Backtest
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateSport(s)}
                    className="min-h-[40px] py-1.5 px-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                  >
                    Open {sportTitle(s)}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Upcoming Predictions + Calibration Snapshot */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Upcoming Fixtures */}
        <section className="xl:col-span-2 min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-[#232A35] pb-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">Upcoming Scheduled Matchups</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Click any fixture to open full market probabilities and explainability
              </p>
            </div>
          </div>

          {overview.upcomingMatches.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-500">
              No scheduled fixtures in the current filter. Add or import fixtures in Data & Import.
            </div>
          ) : (
            <div className="divide-y divide-[#232A35]">
              {overview.upcomingMatches.map((m) => {
                const pred = m.latestPrediction;
                const isInsufficient = pred?.explainability?.dataQuality?.status === 'insufficient';
                let summaryProb = 'Tap to analyze';
                if (pred) {
                  if (isInsufficient) {
                    summaryProb = 'Insufficient Data';
                  } else if (m.sport === 'football') {
                    const mk = pred.markets as FootballMarkets;
                    summaryProb = `${(mk.homeWinProb * 100).toFixed(0)}% / ${(mk.drawProb * 100).toFixed(0)}% / ${(
                      mk.awayWinProb * 100
                    ).toFixed(0)}%`;
                  } else if (m.sport === 'basketball') {
                    const mk = pred.markets as BasketballMarkets;
                    summaryProb = `${(mk.homeWinProb * 100).toFixed(0)}% vs ${(mk.awayWinProb * 100).toFixed(
                      0
                    )}% (${mk.expectedPointDiff >= 0 ? '+' : ''}${mk.expectedPointDiff})`;
                  } else {
                    const mk = pred.markets as TennisMarkets;
                    summaryProb = `${(mk.playerAWinProb * 100).toFixed(0)}% vs ${(mk.playerBWinProb * 100).toFixed(
                      0
                    )}% (~${mk.expectedTotalGames}g)`;
                  }
                }

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectMatch(m.sport, m.id)}
                    className="w-full py-3.5 px-2 min-h-[56px] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 text-left hover:bg-[#171C24] active:bg-[#1B222C] transition-colors rounded-md cursor-pointer"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-emerald-400 font-medium">{sportTitle(m.sport)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.league}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{m.matchDate}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.dataSource === 'demo' ? 'Demo Dataset' : 'Real Data'}</span>
                      </div>
                      <div className="text-sm font-medium text-zinc-100 truncate">
                        {m.homeName} vs {m.awayName}
                      </div>
                    </div>

                    <div className="text-left sm:text-right shrink-0">
                      <div
                        className={`text-xs font-mono tabular-nums font-medium ${
                          isInsufficient ? 'text-amber-300/90 font-sans' : 'text-emerald-400'
                        }`}
                      >
                        {summaryProb}
                      </div>
                      {pred && !isInsufficient && (
                        <div className="text-[11px] font-mono tabular-nums text-zinc-500">
                          Conf {(pred.confidenceScore * 100).toFixed(0)}%
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Calibration & Recent Tracked Results */}
        <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-5">
          <div className="border-b border-[#232A35] pb-3">
            <h2 className="text-base font-semibold text-zinc-100">Confidence Calibration</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Football walk-forward reliability (Platt scaled)
            </p>
          </div>

          {overview.latestBacktests.football ? (
            <CalibrationReliabilityChart bins={overview.latestBacktests.football.calibrationBins} />
          ) : (
            <div className="py-8 text-center text-xs text-zinc-500">Run a backtest to view calibration.</div>
          )}

          <div className="pt-4 border-t border-[#232A35] space-y-3">
            <h3 className="text-xs font-semibold text-zinc-300">Recent Evaluated Predictions</h3>
            {overview.recentEvaluations.length === 0 ? (
              <p className="text-xs text-zinc-500">
                Record results on scheduled matches to track live evaluation metrics here.
              </p>
            ) : (
              <div className="space-y-2">
                {overview.recentEvaluations.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between gap-2 text-xs py-1">
                    <div className="min-w-0">
                      <div className="text-zinc-200 truncate">
                        {ev.match ? `${ev.match.homeName} vs ${ev.match.awayName}` : ev.matchId}
                      </div>
                      <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                        {sportTitle(ev.sport)} · Brier {ev.outcome?.brierScore.toFixed(3)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {ev.outcome?.isCorrect ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Hit
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                          <XCircle className="w-3.5 h-3.5" />
                          Miss
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
