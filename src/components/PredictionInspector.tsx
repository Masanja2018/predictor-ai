import { useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import type {
  BasketballMarkets,
  FootballMarkets,
  MatchRecord,
  PredictionRecord,
  TennisMarkets,
} from '../types/predictor';
import { api } from '../lib/api';
import { ExplainabilityWaterfall, FootballScoreHeatmap, ProbabilityBar } from './Charts';

function formatSourceLabel(source: string): string {
  if (source === 'demo') return 'Demo Dataset';
  if (source === 'imported') return 'Imported Real Data';
  return 'Manual Entry';
}

export function PredictionInspector({
  match,
  prediction,
  onPredictionUpdated,
  onResultRecorded,
}: {
  match: MatchRecord;
  prediction: PredictionRecord | null;
  onPredictionUpdated: (pred: PredictionRecord) => void;
  onResultRecorded: () => void;
}) {
  const [runningPred, setRunningPred] = useState(false);
  const [showResultForm, setShowResultForm] = useState(false);
  const [homeScoreInput, setHomeScoreInput] = useState(match.homeScore !== null ? String(match.homeScore) : '');
  const [awayScoreInput, setAwayScoreInput] = useState(match.awayScore !== null ? String(match.awayScore) : '');
  const [setScoresInput, setSetScoresInput] = useState(match.extra.setScores ?? '');
  const [savingResult, setSavingResult] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRunPredict = async () => {
    setRunningPred(true);
    setError(null);
    try {
      const updated = await api.predictMatch(match.id);
      onPredictionUpdated(updated.prediction);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prediction failed');
    } finally {
      setRunningPred(false);
    }
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    const h = Number(homeScoreInput);
    const a = Number(awayScoreInput);
    if (!Number.isFinite(h) || !Number.isFinite(a) || h < 0 || a < 0) {
      setError('Enter valid non-negative scores for both competitors.');
      return;
    }
    setSavingResult(true);
    setError(null);
    try {
      let homeGames: number | undefined;
      let awayGames: number | undefined;
      if (match.sport === 'tennis' && setScoresInput.trim()) {
        let gH = 0;
        let gA = 0;
        for (const s of setScoresInput.split(',')) {
          const parts = s.trim().split('-').map(Number);
          if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            gH += parts[0];
            gA += parts[1];
          }
        }
        if (gH + gA > 0) {
          homeGames = gH;
          awayGames = gA;
        }
      }

      await api.recordResult(match.id, {
        homeScore: h,
        awayScore: a,
        setScores: match.sport === 'tennis' && setScoresInput.trim() ? setScoresInput.trim() : undefined,
        homeTotalGames: homeGames,
        awayTotalGames: awayGames,
      });
      setShowResultForm(false);
      onResultRecorded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save result');
    } finally {
      setSavingResult(false);
    }
  };

  const renderMarkets = () => {
    if (!prediction || prediction.sport !== match.sport) return null;

    if (match.sport === 'football') {
      const m = prediction.markets as FootballMarkets;
      return (
        <div className="space-y-6">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400 mb-2">
              <span>1X2 Match Result Probability</span>
              <span className="font-mono tabular-nums text-zinc-300">
                xG Projection: {m.expectedHomeGoals.toFixed(2)} – {m.expectedAwayGoals.toFixed(2)}
              </span>
            </div>
            <ProbabilityBar
              segments={[
                { label: match.homeName, prob: m.homeWinProb, tone: 'emerald' },
                { label: 'Draw', prob: m.drawProb, tone: 'slate' },
                { label: match.awayName, prob: m.awayWinProb, tone: 'zinc' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-[#232A35]">
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-zinc-300">Over / Under Goals</h4>
              <div className="space-y-2 text-xs">
                {[
                  { label: 'Over / Under 1.5', data: m.overUnder.line15 },
                  { label: 'Over / Under 2.5', data: m.overUnder.line25 },
                  { label: 'Over / Under 3.5', data: m.overUnder.line35 },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between py-1 border-b border-[#232A35]/60">
                    <span className="text-zinc-400">{row.label}</span>
                    <div className="font-mono tabular-nums flex items-center gap-3">
                      <span className={row.data.over >= 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                        O {(row.data.over * 100).toFixed(1)}%
                      </span>
                      <span className="text-zinc-600">/</span>
                      <span className={row.data.under > 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                        U {(row.data.under * 100).toFixed(1)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-zinc-300">Both Teams to Score & Top Scores</h4>
              <div className="flex items-center justify-between py-1 border-b border-[#232A35]/60 text-xs">
                <span className="text-zinc-400">BTTS Yes / No</span>
                <div className="font-mono tabular-nums flex items-center gap-3">
                  <span className={m.btts.yes >= 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                    Yes {(m.btts.yes * 100).toFixed(1)}%
                  </span>
                  <span className="text-zinc-600">/</span>
                  <span className={m.btts.no > 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                    No {(m.btts.no * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 pt-1 text-xs font-mono tabular-nums">
                {m.topCorrectScores.slice(0, 6).map((cs) => (
                  <div key={`${cs.home}-${cs.away}`} className="flex items-center justify-between text-zinc-300">
                    <span>
                      {cs.home}–{cs.away}
                    </span>
                    <span className="text-emerald-400">{(cs.probability * 100).toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#232A35]">
            <FootballScoreHeatmap matrix={m.scoreMatrix} homeName={match.homeName} awayName={match.awayName} />
          </div>
        </div>
      );
    }

    if (match.sport === 'basketball') {
      const m = prediction.markets as BasketballMarkets;
      const signedDiff = m.expectedPointDiff >= 0 ? `+${m.expectedPointDiff}` : `${m.expectedPointDiff}`;
      return (
        <div className="space-y-6">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400 mb-2">
              <span>Match Winner Probability</span>
              <span className="font-mono tabular-nums text-zinc-300">
                Projected Score: {m.expectedHomePoints.toFixed(1)} – {m.expectedAwayPoints.toFixed(1)}
              </span>
            </div>
            <ProbabilityBar
              segments={[
                { label: match.homeName, prob: m.homeWinProb, tone: 'emerald' },
                { label: match.awayName, prob: m.awayWinProb, tone: 'zinc' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-[#232A35]">
            <div>
              <div className="text-xs text-zinc-400">Point Differential</div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-400">
                {signedDiff} pts
              </div>
              <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                ± {m.spreadStdDev.toFixed(1)} SD (Home perspective)
              </div>
            </div>

            <div>
              <div className="text-xs text-zinc-400">Projected Total Points</div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-100">
                {m.expectedTotalPoints.toFixed(1)}
              </div>
              <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                Reference Line {m.totalLine.toFixed(1)} (± {m.totalStdDev.toFixed(1)} SD)
              </div>
            </div>

            <div>
              <div className="text-xs text-zinc-400">Total Points Over / Under</div>
              <div className="mt-1.5 space-y-1 text-xs font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Over {m.totalLine}</span>
                  <span className={m.overProb >= 0.5 ? 'text-emerald-400' : 'text-zinc-200'}>
                    {(m.overProb * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Under {m.totalLine}</span>
                  <span className={m.underProb > 0.5 ? 'text-emerald-400' : 'text-zinc-200'}>
                    {(m.underProb * 100).toFixed(1)}%
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Tennis
    const m = prediction.markets as TennisMarkets;
    return (
      <div className="space-y-6">
        <div>
          <div className="flex items-center justify-between text-xs text-zinc-400 mb-2">
            <span>Match Winner Probability (Best of {match.bestOf ?? 3})</span>
            <span className="font-mono tabular-nums text-zinc-300">
              Hold Est: {(m.playerAHoldProb * 100).toFixed(1)}% vs {(m.playerBHoldProb * 100).toFixed(1)}%
            </span>
          </div>
          <ProbabilityBar
            segments={[
              { label: match.homeName, prob: m.playerAWinProb, tone: 'emerald' },
              { label: match.awayName, prob: m.playerBWinProb, tone: 'zinc' },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-[#232A35]">
          <div className="space-y-1.5">
            <div className="text-xs text-zinc-400">Set 1 Winner</div>
            <div className="text-xs font-mono tabular-nums space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-300 truncate max-w-[120px]">{match.homeName}</span>
                <span className={m.set1WinnerAProb >= 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                  {(m.set1WinnerAProb * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-300 truncate max-w-[120px]">{match.awayName}</span>
                <span className={m.set1WinnerBProb > 0.5 ? 'text-emerald-400' : 'text-zinc-300'}>
                  {(m.set1WinnerBProb * 100).toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs text-zinc-400">Exact Set Scores</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs font-mono tabular-nums">
              {m.setScoreProbabilities.map((s) => (
                <div key={s.score} className="flex justify-between">
                  <span className="text-zinc-400">{s.score}</span>
                  <span className="text-zinc-200">{(s.probability * 100).toFixed(1)}%</span>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs text-zinc-400">Total Games Projection</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-zinc-100">
              {m.expectedTotalGames.toFixed(1)} games
            </div>
            <div className="text-xs font-mono tabular-nums flex items-center justify-between text-zinc-400">
              <span>O {m.gamesLine}: {(m.overGamesProb * 100).toFixed(1)}%</span>
              <span>U: {(m.underGamesProb * 100).toFixed(1)}%</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#232A35] pb-5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            <span>{match.league}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{match.matchDate}</span>
            {match.surface && (
              <>
                <span aria-hidden="true">·</span>
                <span>{match.surface} Court</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className={match.dataSource === 'demo' ? 'text-zinc-400' : 'text-emerald-400'}>
              {formatSourceLabel(match.dataSource)}
            </span>
          </div>
          <h3 className="text-xl font-semibold text-zinc-100 tracking-tight">
            {match.homeName} <span className="text-zinc-500 font-normal">vs</span> {match.awayName}
          </h3>
          {match.status === 'completed' && match.homeScore !== null && match.awayScore !== null && (
            <div className="flex items-center gap-2 text-sm font-mono tabular-nums text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              <span>
                Final Result: {match.homeScore} – {match.awayScore}
                {match.extra.setScores ? ` (${match.extra.setScores})` : ''}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleRunPredict}
            disabled={runningPred}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningPred ? 'animate-spin' : ''}`} />
            {prediction ? 'Re-Run Model' : 'Run Model'}
          </button>

          <button
            type="button"
            onClick={() => setShowResultForm((v) => !v)}
            className="px-3.5 py-2 text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {match.status === 'completed' ? 'Update Result' : 'Record Result'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
          {error}
        </div>
      )}

      {showResultForm && (
        <form
          onSubmit={handleSaveResult}
          className="p-4 rounded-md bg-[#090B0E] border border-[#232A35] space-y-3"
        >
          <div className="text-xs font-medium text-zinc-200">
            Record Actual Outcome & Evaluate Prediction
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-zinc-400 block truncate">{match.homeName} Score</span>
              <input
                type="number"
                min="0"
                step="1"
                required
                value={homeScoreInput}
                onChange={(e) => setHomeScoreInput(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono tabular-nums text-xs focus:outline-none focus:border-emerald-500"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-zinc-400 block truncate">{match.awayName} Score</span>
              <input
                type="number"
                min="0"
                step="1"
                required
                value={awayScoreInput}
                onChange={(e) => setAwayScoreInput(e.target.value)}
                className="w-full px-3 py-2 rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono tabular-nums text-xs focus:outline-none focus:border-emerald-500"
              />
            </label>
            {match.sport === 'tennis' && (
              <label className="space-y-1 text-xs">
                <span className="text-zinc-400 block">Set Scores (optional, e.g. 6-4, 7-5)</span>
                <input
                  type="text"
                  value={setScoresInput}
                  onChange={(e) => setSetScoresInput(e.target.value)}
                  placeholder="6-4, 7-5"
                  className="w-full px-3 py-2 rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                />
              </label>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingResult}
              className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-zinc-950 transition-colors cursor-pointer"
            >
              {savingResult ? 'Saving...' : 'Save & Evaluate'}
            </button>
            <button
              type="button"
              onClick={() => setShowResultForm(false)}
              className="px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {!prediction ? (
        <div className="py-10 text-center space-y-3">
          <p className="text-sm text-zinc-400">
            No statistical prediction generated for this fixture yet.
          </p>
          <button
            type="button"
            onClick={handleRunPredict}
            className="px-4 py-2 text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-zinc-950 cursor-pointer"
          >
            Generate Statistical Prediction
          </button>
        </div>
      ) : (
        <>
          {/* Model Markets */}
          {renderMarkets()}

          {/* Explainable AI Section */}
          <div className="pt-5 border-t border-[#232A35] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-zinc-100">Explainable AI Breakdown</h4>
                <p className="text-xs text-zinc-400 mt-0.5">{prediction.explainability.summary}</p>
              </div>
              <div className="text-right text-xs font-mono tabular-nums text-zinc-400">
                <div>Calibrated Confidence: {(prediction.confidenceScore * 100).toFixed(1)}%</div>
                <div>Model: {prediction.modelVersion}</div>
              </div>
            </div>

            {prediction.explainability.dataQuality.imputedFields.length > 0 && (
              <div className="flex items-start gap-2.5 p-3 rounded-md bg-[#090B0E] border border-amber-800/50 text-xs text-amber-200/90">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium">Missing Data Imputed</span> ({prediction.explainability.dataQuality.completenessPct}% completeness):{' '}
                  {prediction.explainability.dataQuality.imputedFields.join(', ')}. Confidence adjusted by -
                  {(prediction.explainability.dataQuality.penaltyApplied * 100).toFixed(1)}%.
                </div>
              </div>
            )}

            <ExplainabilityWaterfall
              contributions={prediction.explainability.contributions}
              homeLabel={match.homeName}
              awayLabel={match.awayName}
            />
          </div>

          {/* Outcome Evaluation if completed */}
          {prediction.outcome && (
            <div className="pt-4 border-t border-[#232A35] flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-zinc-400">Evaluation:</span>
                <span className={prediction.outcome.isCorrect ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                  {prediction.outcome.isCorrect ? 'Hit (Correct Winner)' : 'Miss (Incorrect Winner)'}
                </span>
              </div>
              <div className="flex items-center gap-5 font-mono tabular-nums text-zinc-300">
                <span>Brier: {prediction.outcome.brierScore.toFixed(4)}</span>
                <span>Log Loss: {prediction.outcome.logLoss.toFixed(4)}</span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
