import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import type {
  BasketballMarkets,
  Competitor,
  FootballMarkets,
  MatchAnalysisPayload,
  Sport,
  TennisMarkets,
} from '../types/predictor';
import { api } from '../lib/api';
import {
  ExplainabilityWaterfall,
  FootballScoreHeatmap,
  ProbabilityBar,
} from './Charts';

function sportLabel(sport: Sport): string {
  if (sport === 'football') return 'Football';
  if (sport === 'basketball') return 'Basketball';
  return 'Tennis';
}

function CompetitorStatColumn({
  title,
  competitor,
  sport,
}: {
  title: string;
  competitor: Competitor | null;
  sport: Sport;
}) {
  if (!competitor) {
    return (
      <div className="space-y-2 text-xs">
        <div className="font-semibold text-zinc-200">{title}</div>
        <p className="text-amber-300/90 font-medium">Insufficient Data — No baseline profile found in this dataset scope.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex items-center justify-between border-b border-[#232A35] pb-2">
        <div>
          <div className="font-semibold text-zinc-100 text-sm">{competitor.name}</div>
          <div className="text-zinc-400">{competitor.leagueOrTour}</div>
        </div>
        <div className="text-right font-mono tabular-nums">
          <div className="text-emerald-400 font-semibold text-sm">{competitor.elo} Elo</div>
          <div className="text-zinc-400">
            {competitor.matchesPlayed === 0
              ? 'Insufficient Data (0 matches)'
              : sport === 'football'
                ? `${competitor.wins}W-${competitor.draws}D-${competitor.losses}L`
                : `${competitor.wins}W-${competitor.losses}L`}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 font-mono tabular-nums">
        {sport === 'football' && (
          <>
            <div>
              <div className="text-zinc-500 font-sans">Attack Rating</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.attackRating !== null && competitor.attackRating !== undefined
                  ? competitor.attackRating.toFixed(2)
                  : <span className="text-amber-300/90 font-sans">Insufficient Data</span>}
              </div>
            </div>
            <div>
              <div className="text-zinc-500 font-sans">Defense Rating</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.defenseRating !== null && competitor.defenseRating !== undefined
                  ? competitor.defenseRating.toFixed(2)
                  : <span className="text-amber-300/90 font-sans">Insufficient Data</span>}
              </div>
            </div>
          </>
        )}

        {sport === 'basketball' && (
          <>
            <div>
              <div className="text-zinc-500 font-sans">Offensive Rtg</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.offensiveRtg !== null && competitor.offensiveRtg !== undefined
                  ? competitor.offensiveRtg.toFixed(1)
                  : <span className="text-amber-300/90 font-sans">Insufficient Data</span>}
              </div>
            </div>
            <div>
              <div className="text-zinc-500 font-sans">Defensive Rtg / Pace</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.defensiveRtg !== null && competitor.defensiveRtg !== undefined
                  ? `${competitor.defensiveRtg.toFixed(1)} · ${competitor.pace ? competitor.pace.toFixed(1) : 'Insufficient Data'}`
                  : <span className="text-amber-300/90 font-sans">Insufficient Data</span>}
              </div>
            </div>
          </>
        )}

        {sport === 'tennis' && (
          <>
            <div>
              <div className="text-zinc-500 font-sans">Surface Elo (H / C / G)</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.surfaceElo
                  ? `${competitor.surfaceElo.hard} / ${competitor.surfaceElo.clay} / ${competitor.surfaceElo.grass}`
                  : <span className="text-amber-300/90 font-sans">Insufficient Data</span>}
              </div>
            </div>
            <div>
              <div className="text-zinc-500 font-sans">1st Serve / Return Win %</div>
              <div className="text-zinc-200 font-medium mt-0.5">
                {competitor.firstServeWinPct !== null && competitor.firstServeWinPct !== undefined
                  ? `${competitor.firstServeWinPct.toFixed(1)}%`
                  : 'Insufficient Data'} /{' '}
                {competitor.returnWinPct !== null && competitor.returnWinPct !== undefined
                  ? `${competitor.returnWinPct.toFixed(1)}%`
                  : 'Insufficient Data'}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="flex items-center justify-between pt-2 border-t border-[#232A35]/70">
        <span className="text-zinc-400">Recent Form (Last 5)</span>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          {competitor.recentForm.length === 0 ? (
            <span className="text-amber-300/90 font-sans">Insufficient Data</span>
          ) : (
            competitor.recentForm.map((f, idx) => (
              <span
                key={idx}
                className={
                  f === 'W'
                    ? 'text-emerald-400 font-semibold'
                    : f === 'D'
                      ? 'text-zinc-300'
                      : 'text-zinc-500'
                }
              >
                {f}
              </span>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function MatchAnalysisPage({
  matchId,
  onBack,
  onOpenHistory,
  onDataChanged,
}: {
  matchId: string;
  onBack: (sport: Sport) => void;
  onOpenHistory: () => void;
  onDataChanged: () => void;
}) {
  const [data, setData] = useState<MatchAnalysisPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [savingHistory, setSavingHistory] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [rerunToken, setRerunToken] = useState<string | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  const [runningModel, setRunningModel] = useState(false);

  const [showResultForm, setShowResultForm] = useState(false);
  const [homeScoreInput, setHomeScoreInput] = useState('');
  const [awayScoreInput, setAwayScoreInput] = useState('');
  const [setScoresInput, setSetScoresInput] = useState('');
  const [savingResult, setSavingResult] = useState(false);

  const loadAnalysis = async () => {
    setLoading(true);
    setError(null);
    setJustSaved(false);
    setRerunToken(null);
    try {
      const payload = await api.getMatchAnalysis(matchId);
      setData(payload);
      setHomeScoreInput(payload.match.homeScore !== null ? String(payload.match.homeScore) : '');
      setAwayScoreInput(payload.match.awayScore !== null ? String(payload.match.awayScore) : '');
      setSetScoresInput(payload.match.extra.setScores ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load match analysis');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setHistoryNotice(null);
    setShowResultForm(false);
    setJustSaved(false);
    setRerunToken(null);
    loadAnalysis();
  }, [matchId]);

  const handleSaveToHistory = async () => {
    if (!data || savingHistory) return;
    setSavingHistory(true);
    setError(null);
    setHistoryNotice(null);
    try {
      const res = await api.savePredictionToHistory(data.match.id, rerunToken);
      setData((prev) =>
        prev
          ? {
              ...prev,
              prediction: res.prediction,
              isSavedInHistory: true,
              isCurrentSnapshotSaved: true,
              hasPredictionChanged: false,
              savedSnapshotsCount: res.savedSnapshotsCount,
              latestSavedAt: res.latestSavedAt,
            }
          : prev
      );
      setJustSaved(true);
      setRerunToken(null);
      setHistoryNotice(
        `Saved Successfully at ${res.latestSavedAt.slice(0, 19).replace('T', ' ')} UTC (${res.savedSnapshotsCount} saved snapshot${res.savedSnapshotsCount === 1 ? '' : 's'} preserved).`
      );
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save prediction');
    } finally {
      setSavingHistory(false);
    }
  };

  const handleRerunModel = async () => {
    if (!data || runningModel) return;
    setRunningModel(true);
    setError(null);
    setHistoryNotice(null);
    try {
      const rerun = await api.predictMatch(data.match.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              prediction: rerun.prediction,
              isCurrentSnapshotSaved: false,
              hasPredictionChanged: rerun.changedFromLatestSaved,
            }
          : prev
      );
      setRerunToken(rerun.rerunToken);
      setJustSaved(false);
      setHistoryNotice(
        rerun.changedFromLatestSaved
          ? 'Model re-run generated updated probabilities. Click Save New Snapshot to store it without overwriting prior records.'
          : 'Model re-run complete. Click Save New Snapshot to store this re-run timestamped snapshot.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-run model');
    } finally {
      setRunningModel(false);
    }
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const h = Number(homeScoreInput);
    const a = Number(awayScoreInput);
    if (!Number.isInteger(h) || !Number.isInteger(a) || h < 0 || a < 0) {
      setError('Enter valid non-negative whole number scores for both sides.');
      return;
    }
    if (data.match.sport === 'tennis' && h === a) {
      setError('Tennis matches cannot end in a tied set score.');
      return;
    }

    setSavingResult(true);
    setError(null);
    try {
      let homeGames: number | undefined;
      let awayGames: number | undefined;
      if (data.match.sport === 'tennis' && setScoresInput.trim()) {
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

      await api.recordResult(data.match.id, {
        homeScore: h,
        awayScore: a,
        setScores:
          data.match.sport === 'tennis' && setScoresInput.trim()
            ? setScoresInput.trim()
            : undefined,
        homeTotalGames: homeGames,
        awayTotalGames: awayGames,
      });
      setShowResultForm(false);
      setJustSaved(false);
      setRerunToken(null);
      await loadAnalysis();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record result');
    } finally {
      setSavingResult(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-44 bg-[#11151B] border border-[#232A35] rounded-md animate-pulse" />
        <div className="h-48 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
        <div className="h-72 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-8 text-center space-y-4">
        <p className="text-sm text-red-300">{error}</p>
        <button
          type="button"
          onClick={() => onBack('football')}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-[#171C24] border border-[#2A3240] text-zinc-200 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Fixtures
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { match, prediction, isSavedInHistory, homeCompetitor, awayCompetitor, h2h } = data;
  const isDemo = match.dataSource === 'demo';
  const dqStatus = prediction.explainability.dataQuality.status ?? 'ready';
  const isInsufficient = dqStatus === 'insufficient';
  const isLimited = dqStatus === 'limited';
  const isCurrentSaved = Boolean(data.isCurrentSnapshotSaved);
  const canSaveSnapshot =
    !isInsufficient &&
    !savingHistory &&
    (!isCurrentSaved || Boolean(rerunToken) || Boolean(data.hasPredictionChanged));

  const saveButtonLabel = isInsufficient
    ? 'Insufficient Data'
    : savingHistory
      ? 'Saving...'
      : justSaved
        ? 'Saved Successfully'
        : !canSaveSnapshot
          ? 'Already Saved in History'
          : rerunToken
            ? 'Save New Snapshot'
            : data.hasPredictionChanged
              ? 'Save Updated Snapshot'
              : 'Save Prediction to History';

  return (
    <div className="space-y-6">
      {/* Top Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onBack(match.sport)}
          className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to {sportLabel(match.sport)}
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSaveToHistory}
            disabled={!canSaveSnapshot}
            title={
              isInsufficient
                ? 'Cannot save prediction with Insufficient Data'
                : !canSaveSnapshot
                  ? 'Snapshot already saved. Re-run model or update match history to save a new snapshot.'
                  : undefined
            }
            className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              canSaveSnapshot
                ? 'bg-emerald-600 hover:bg-emerald-500 text-zinc-950 cursor-pointer'
                : justSaved || (isCurrentSaved && !isInsufficient)
                  ? 'bg-[#11151B] border border-emerald-500/40 text-emerald-400 cursor-not-allowed'
                  : 'bg-emerald-600/40 text-zinc-300 opacity-60 cursor-not-allowed'
            }`}
          >
            {justSaved || (isSavedInHistory && !canSaveSnapshot) ? (
              <BookmarkCheck className="w-4 h-4" />
            ) : (
              <BookmarkPlus className="w-4 h-4" />
            )}
            {saveButtonLabel}
          </button>

          <button
            type="button"
            onClick={handleRerunModel}
            disabled={runningModel}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningModel ? 'animate-spin' : ''}`} />
            {runningModel ? 'Re-Running...' : 'Re-Run Model'}
          </button>

          <button
            type="button"
            onClick={() => setShowResultForm((v) => !v)}
            className="px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {match.status === 'completed' ? 'Update Result' : 'Record Result'}
          </button>
        </div>
      </div>

      {/* Explicit Demo vs Real Disclosure */}
      <div
        className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
          isDemo
            ? 'bg-[#11151B] border-amber-700/50 text-amber-200/90'
            : 'bg-[#11151B] border-emerald-700/50 text-emerald-200/90'
        }`}
      >
        <div>
          {isDemo ? (
            <>
              Demo Prediction: Calculated from {match.sourceDetail || 'Built-in Demo Dataset'}. Not live fixture data.
            </>
          ) : (
            <>
              Real Data Matchup ({match.sourceDetail || (match.dataSource === 'imported' ? 'Imported Dataset' : 'Manual Entry')}): Calculated strictly from historical records prior to match date.
            </>
          )}
          <span className="text-zinc-400 font-mono tabular-nums ml-2">
            · Updated {(match.updatedAt || match.createdAt).slice(0, 19).replace('T', ' ')} UTC
          </span>
        </div>
        {isSavedInHistory && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-zinc-400 font-mono tabular-nums">
              {data.savedSnapshotsCount ?? 1} saved snapshot{(data.savedSnapshotsCount ?? 1) === 1 ? '' : 's'}
              {data.latestSavedAt ? ` · Latest ${data.latestSavedAt.slice(0, 19).replace('T', ' ')} UTC` : ''}
            </span>
            <button
              type="button"
              onClick={onOpenHistory}
              className="text-emerald-400 hover:text-emerald-300 font-medium underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              View in Prediction History
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
          {error}
        </div>
      )}

      {historyNotice && (
        <div className="p-3 rounded-md bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{historyNotice}</span>
          <button
            type="button"
            onClick={onOpenHistory}
            className="font-medium text-emerald-300 hover:text-emerald-200 underline underline-offset-4 cursor-pointer whitespace-nowrap"
          >
            Open Prediction History
          </button>
        </div>
      )}

      {/* Match Header Details */}
      <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="text-emerald-400 font-medium">{sportLabel(match.sport)}</span>
              <span aria-hidden="true">·</span>
              <span>{match.league}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{match.matchDate}</span>
              {match.season && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Season {match.season}</span>
                </>
              )}
              {match.venue && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{match.venue}</span>
                </>
              )}
              {match.surface && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{match.surface} Court</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className={isDemo ? 'text-amber-300 font-medium' : 'text-emerald-400 font-medium'}>
                {isDemo ? 'Demo Dataset' : match.dataSource === 'imported' ? 'Imported Real Data' : 'Manual Entry'}
              </span>
            </div>

            <h1 className="text-xl sm:text-3xl font-semibold text-zinc-100 tracking-tight break-words">
              {match.homeName} <span className="text-zinc-500 font-normal">vs</span> {match.awayName}
            </h1>
          </div>

          <div className="text-left sm:text-right space-y-1 font-mono tabular-nums">
            <div className="text-xs text-zinc-400">
              Status:{' '}
              <span className="text-zinc-100 font-medium capitalize">{match.status}</span>
            </div>
            {match.status === 'completed' && match.homeScore !== null && match.awayScore !== null && (
              <div className="flex items-center sm:justify-end gap-1.5 text-lg font-semibold text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {match.homeScore} – {match.awayScore}
                </span>
              </div>
            )}
            {match.extra.setScores && (
              <div className="text-xs text-zinc-400">Sets: {match.extra.setScores}</div>
            )}
          </div>
        </div>

        {showResultForm && (
          <form
            onSubmit={handleSaveResult}
            className="p-4 rounded-md bg-[#090B0E] border border-[#232A35] space-y-3"
          >
            <div className="text-xs font-medium text-zinc-200">
              Record Actual Result &amp; Evaluate Prediction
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
                  className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono tabular-nums text-xs focus:outline-none focus:border-emerald-500"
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
                  className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono tabular-nums text-xs focus:outline-none focus:border-emerald-500"
                />
              </label>
              {match.sport === 'tennis' && (
                <label className="space-y-1 text-xs">
                  <span className="text-zinc-400 block">Set Scores (e.g. 6-4, 7-5)</span>
                  <input
                    type="text"
                    value={setScoresInput}
                    onChange={(e) => setSetScoresInput(e.target.value)}
                    placeholder="6-4, 7-5"
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                  />
                </label>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingResult}
                className="px-4 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-zinc-950 cursor-pointer"
              >
                {savingResult ? 'Saving...' : 'Save & Evaluate'}
              </button>
              <button
                type="button"
                onClick={() => setShowResultForm(false)}
                className="px-3.5 py-2.5 min-h-[44px] text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Prediction Markets Section */}
      <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232A35] pb-3">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Probability Markets {isDemo ? '· Demo Prediction' : ''}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {isInsufficient
                ? `Model gated (${prediction.modelVersion}) · Minimum historical training sample not met`
                : `Statistical model probabilities calibrated via Platt scaling (${prediction.modelVersion})${
                    prediction.explainability.dataQuality.trainingSampleCount !== undefined
                      ? ` · Trained on ${prediction.explainability.dataQuality.trainingSampleCount} prior matches`
                      : ''
                  }`}
            </p>
          </div>
          <div
            className={`text-xs font-mono tabular-nums ${
              isInsufficient ? 'text-amber-300 font-semibold' : 'text-emerald-400'
            }`}
          >
            {isInsufficient
              ? 'Insufficient Data'
              : `Calibrated Confidence: ${(prediction.confidenceScore * 100).toFixed(1)}%`}
          </div>
        </div>

        {isInsufficient ? (
          <div className="p-5 rounded-md bg-[#090B0E] border border-amber-800/50 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Insufficient Data</span>
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              {prediction.explainability.dataQuality.insufficientReason ??
                'Not enough completed historical matches prior to this fixture date in the active dataset scope to compute reliable statistical probabilities.'}
            </p>
            <p className="text-xs text-zinc-400">
              To avoid fabricating probabilities or statistics, market outputs are withheld until at least 5 completed prior matches and competitor history are imported or recorded in Data &amp; Import.
            </p>
          </div>
        ) : (
          <>
            {isLimited && (
              <div className="flex items-start gap-2.5 p-3 rounded-md bg-[#090B0E] border border-amber-800/50 text-xs text-amber-200/90">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-medium">Limited Historical Coverage</span> — One or both competitors have fewer than 2 prior completed matches or optional inputs were imputed; confidence penalty applied.
                </div>
              </div>
            )}

            {match.sport === 'football' && (() => {
              const m = prediction.markets as FootballMarkets;
          return (
            <div className="space-y-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 mb-2">
                  <span>Home Win / Draw / Away Win Probabilities (1X2)</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    Expected Goals: {m.expectedHomeGoals.toFixed(2)} – {m.expectedAwayGoals.toFixed(2)}
                  </span>
                </div>
                <ProbabilityBar
                  segments={[
                    { label: `${match.homeName} (Home)`, prob: m.homeWinProb, tone: 'emerald' },
                    { label: 'Draw', prob: m.drawProb, tone: 'slate' },
                    { label: `${match.awayName} (Away)`, prob: m.awayWinProb, tone: 'zinc' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-5 border-t border-[#232A35]">
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-200">Over / Under Goals Probabilities</h3>
                  <div className="space-y-2 text-xs">
                    {[
                      { label: 'Over / Under 1.5 Goals', data: m.overUnder.line15 },
                      { label: 'Over / Under 2.5 Goals', data: m.overUnder.line25 },
                      { label: 'Over / Under 3.5 Goals', data: m.overUnder.line35 },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between py-2 border-b border-[#232A35]/70"
                      >
                        <span className="text-zinc-300">{row.label}</span>
                        <div className="font-mono tabular-nums flex items-center gap-3">
                          <span className={row.data.over >= 0.5 ? 'text-emerald-400 font-semibold' : 'text-zinc-300'}>
                            Over {(row.data.over * 100).toFixed(1)}%
                          </span>
                          <span className="text-zinc-600">/</span>
                          <span className={row.data.under > 0.5 ? 'text-emerald-400 font-semibold' : 'text-zinc-300'}>
                            Under {(row.data.under * 100).toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-200">Both Teams To Score (BTTS)</h3>
                  <ProbabilityBar
                    segments={[
                      { label: 'BTTS Yes', prob: m.btts.yes, tone: 'emerald' },
                      { label: 'BTTS No', prob: m.btts.no, tone: 'zinc' },
                    ]}
                  />

                  <div className="pt-3">
                    <h4 className="text-xs font-semibold text-zinc-300 mb-2">
                      Most Likely Correct Scores
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                      {m.topCorrectScores.slice(0, 8).map((cs) => (
                        <div
                          key={`${cs.home}-${cs.away}`}
                          className="px-2.5 py-2 rounded-md bg-[#090B0E] border border-[#232A35] flex items-center justify-between"
                        >
                          <span className="text-zinc-200">
                            {cs.home}–{cs.away}
                          </span>
                          <span className="text-emerald-400 font-medium">
                            {(cs.probability * 100).toFixed(1)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-5 border-t border-[#232A35]">
                <h3 className="text-sm font-semibold text-zinc-200 mb-3">
                  Correct Score Probability Distribution (0–4 Goals Grid)
                </h3>
                <FootballScoreHeatmap
                  matrix={m.scoreMatrix}
                  homeName={match.homeName}
                  awayName={match.awayName}
                />
              </div>
            </div>
          );
        })()}

        {match.sport === 'basketball' && (() => {
          const m = prediction.markets as BasketballMarkets;
          const signedDiff = m.expectedPointDiff >= 0 ? `+${m.expectedPointDiff}` : `${m.expectedPointDiff}`;
          return (
            <div className="space-y-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 mb-2">
                  <span>Match Winner Probabilities</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    Projected Score: {m.expectedHomePoints.toFixed(1)} – {m.expectedAwayPoints.toFixed(1)}
                  </span>
                </div>
                <ProbabilityBar
                  segments={[
                    { label: `${match.homeName} (Home)`, prob: m.homeWinProb, tone: 'emerald' },
                    { label: `${match.awayName} (Away)`, prob: m.awayWinProb, tone: 'zinc' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5 border-t border-[#232A35]">
                <div>
                  <div className="text-xs text-zinc-400">Projected Point Differential</div>
                  <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-400">
                    {signedDiff} pts
                  </div>
                  <div className="text-xs text-zinc-500 font-mono tabular-nums mt-0.5">
                    Spread SD ± {m.spreadStdDev.toFixed(1)} (Home perspective)
                  </div>
                </div>

                <div>
                  <div className="text-xs text-zinc-400">Projected Total Points</div>
                  <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-zinc-100">
                    {m.expectedTotalPoints.toFixed(1)}
                  </div>
                  <div className="text-xs text-zinc-500 font-mono tabular-nums mt-0.5">
                    Reference Line {m.totalLine.toFixed(1)} (± {m.totalStdDev.toFixed(1)} SD)
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs text-zinc-400">Over / Under {m.totalLine} Points</div>
                  <ProbabilityBar
                    segments={[
                      { label: `Over ${m.totalLine}`, prob: m.overProb, tone: 'emerald' },
                      { label: `Under ${m.totalLine}`, prob: m.underProb, tone: 'zinc' },
                    ]}
                  />
                </div>
              </div>
            </div>
          );
        })()}

        {match.sport === 'tennis' && (() => {
          const m = prediction.markets as TennisMarkets;
          return (
            <div className="space-y-6">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 mb-2">
                  <span>Match Winner Probabilities (Best of {match.bestOf ?? 3})</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    Est. Service Hold: {(m.playerAHoldProb * 100).toFixed(1)}% vs {(m.playerBHoldProb * 100).toFixed(1)}%
                  </span>
                </div>
                <ProbabilityBar
                  segments={[
                    { label: match.homeName, prob: m.playerAWinProb, tone: 'emerald' },
                    { label: match.awayName, prob: m.playerBWinProb, tone: 'zinc' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5 border-t border-[#232A35]">
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-zinc-300">Set 1 Winner Probabilities</h3>
                  <ProbabilityBar
                    segments={[
                      { label: match.homeName, prob: m.set1WinnerAProb, tone: 'emerald' },
                      { label: match.awayName, prob: m.set1WinnerBProb, tone: 'zinc' },
                    ]}
                  />
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-zinc-300">Exact Set Score Probabilities</h3>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    {m.setScoreProbabilities.map((s) => (
                      <div
                        key={s.score}
                        className="px-2.5 py-2 rounded-md bg-[#090B0E] border border-[#232A35] flex items-center justify-between"
                      >
                        <span className="text-zinc-300">{s.score}</span>
                        <span className="text-emerald-400 font-medium">{(s.probability * 100).toFixed(1)}%</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-zinc-300">
                    Total Games Over / Under ({m.gamesLine})
                  </h3>
                  <div className="text-xl font-semibold font-mono tabular-nums text-zinc-100">
                    {m.expectedTotalGames.toFixed(1)} projected games
                  </div>
                  <ProbabilityBar
                    segments={[
                      { label: `Over ${m.gamesLine}`, prob: m.overGamesProb, tone: 'emerald' },
                      { label: `Under ${m.gamesLine}`, prob: m.underGamesProb, tone: 'zinc' },
                    ]}
                  />
                </div>
              </div>
            </div>
          );
        })()}
          </>
        )}
      </section>

      {/* Team / Player Statistics & Recent Form + Head-to-Head */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
          <div className="border-b border-[#232A35] pb-3">
            <h2 className="text-base font-semibold text-zinc-100">
              {match.sport === 'tennis' ? 'Player Statistics & Recent Form' : 'Team Statistics & Recent Form'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Database ratings and trailing 5-match form sequence
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <CompetitorStatColumn
              title={match.homeName}
              competitor={homeCompetitor}
              sport={match.sport}
            />
            <CompetitorStatColumn
              title={match.awayName}
              competitor={awayCompetitor}
              sport={match.sport}
            />
          </div>
        </section>

        <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-4">
          <div className="border-b border-[#232A35] pb-3">
            <h2 className="text-base font-semibold text-zinc-100">Head-to-Head Statistics</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Historical direct meetings recorded in the database
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <div className="text-zinc-400">Meetings</div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-100">
                {h2h.totalMeetings}
              </div>
            </div>
            <div>
              <div className="text-zinc-400 truncate">{h2h.competitorAName} Wins</div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-400">
                {h2h.aWins}
              </div>
            </div>
            <div>
              <div className="text-zinc-400 truncate">
                {match.sport === 'football' ? 'Draws' : `${h2h.competitorBName} Wins`}
              </div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-200">
                {match.sport === 'football' ? h2h.draws : h2h.bWins}
              </div>
            </div>
            <div>
              <div className="text-zinc-400">
                {match.sport === 'football' ? `${h2h.competitorBName} Wins` : 'Avg Score'}
              </div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-200">
                {match.sport === 'football'
                  ? h2h.bWins
                  : `${h2h.avgScoreA.toFixed(1)}–${h2h.avgScoreB.toFixed(1)}`}
              </div>
            </div>
          </div>

          {h2h.meetings.length === 0 ? (
            <p className="text-xs text-zinc-500 pt-2 border-t border-[#232A35]">
              No completed head-to-head meetings are currently recorded between {match.homeName} and {match.awayName}.
            </p>
          ) : (
            <div className="divide-y divide-[#232A35] border-t border-[#232A35] max-h-56 overflow-y-auto">
              {h2h.meetings.map((hm) => (
                <div key={hm.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-zinc-200 font-medium truncate">
                      {hm.homeName} vs {hm.awayName}
                    </div>
                    <div className="text-zinc-500 font-mono tabular-nums truncate">
                      {hm.matchDate} · {hm.league}
                      {hm.surface ? ` · ${hm.surface}` : ''}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold text-emerald-400 shrink-0">
                    {hm.homeScore} – {hm.awayScore}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Clear Prediction Explanation (Explainable AI) */}
      <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
        <div className="border-b border-[#232A35] pb-3">
          <h2 className="text-base font-semibold text-zinc-100">Prediction Explanation</h2>
          <p className="text-xs text-zinc-300 mt-1 leading-relaxed">{prediction.explainability.summary}</p>
        </div>

        {!isInsufficient && prediction.explainability.dataQuality.imputedFields.length > 0 && (
          <div className="flex items-start gap-2.5 p-3 rounded-md bg-[#090B0E] border border-amber-800/50 text-xs text-amber-200/90">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-medium">Missing Data Imputed</span> ({prediction.explainability.dataQuality.completenessPct}% completeness):{' '}
              {prediction.explainability.dataQuality.imputedFields.join(', ')}. Confidence reduced by -
              {(prediction.explainability.dataQuality.penaltyApplied * 100).toFixed(1)}%.
            </div>
          </div>
        )}

        {isInsufficient || prediction.explainability.contributions.length === 0 ? (
          <div className="p-4 rounded-md bg-[#090B0E] border border-[#232A35] text-xs text-zinc-400">
            Insufficient Data — Feature attribution waterfall is unavailable until historical match baselines exist prior to this date.
          </div>
        ) : (
          <ExplainabilityWaterfall
            contributions={prediction.explainability.contributions}
            homeLabel={match.homeName}
            awayLabel={match.awayName}
          />
        )}

        {prediction.outcome && (
          <div className="pt-4 border-t border-[#232A35] flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-zinc-400">Realized Result Evaluation:</span>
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
      </section>
    </div>
  );
}
