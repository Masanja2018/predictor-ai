import { randomUUID } from 'node:crypto';
import type {
  BasketballMarkets,
  DataSource,
  FootballMarkets,
  HeadToHeadSummary,
  MatchRecord,
  OverviewSummary,
  PredictionRecord,
  Sport,
  TennisMarkets,
} from '../../src/types/predictor.ts';
import { validateAndImportMatches } from './dataManager.ts';
import {
  getLatestBacktest,
  getLatestPredictionForMatch,
  getMatchById,
  insertMatch,
  listCompetitors,
  listMatches,
  listPredictions,
  listPredictionsForMatch,
  savePrediction,
  slugifyId,
  updateMatchResult,
  upsertCompetitor,
} from '../db.ts';
import { runWalkForwardBacktest } from './backtester.ts';
import { getEvaluationSystemReport, refreshEvaluationReports } from './evaluation.ts';
import { evaluateBasketballOutcome, predictBasketballMatch } from './basketballModel.ts';
import { evaluateFootballOutcome, predictFootballMatch } from './footballModel.ts';
import { evaluateTennisOutcome, predictTennisMatch } from './tennisModel.ts';

const RERUN_TTL_MS = 30 * 60 * 1000;
const pendingReruns = new Map<
  string,
  { matchId: string; prediction: PredictionRecord; fingerprint: string; expiresAt: number }
>();

function pruneExpiredReruns(): void {
  const now = Date.now();
  for (const [token, entry] of pendingReruns.entries()) {
    if (entry.expiresAt <= now) {
      pendingReruns.delete(token);
    }
  }
}

export function computeSnapshotFingerprint(pred: PredictionRecord): string {
  return JSON.stringify({
    modelVersion: pred.modelVersion,
    confidenceScore: pred.confidenceScore,
    status: pred.explainability?.dataQuality?.status ?? 'ready',
    markets: pred.markets,
  });
}

export function computePredictionPreview(match: MatchRecord): PredictionRecord {
  // Strictly separate Demo Data from Real Data during feature engineering & training
  const sourceScope = match.dataSource === 'demo' ? 'demo' : 'real';
  const completed = listMatches({ sport: match.sport, status: 'completed', dataSource: sourceScope });
  if (match.sport === 'football') {
    return predictFootballMatch(match, completed);
  }
  if (match.sport === 'basketball') {
    return predictBasketballMatch(match, completed);
  }
  return predictTennisMatch(match, completed);
}

export function generatePredictionForMatch(matchId: string): PredictionRecord {
  const match = getMatchById(matchId);
  if (!match) {
    throw new Error(`Match ${matchId} not found`);
  }

  const pred = computePredictionPreview(match);
  if (pred.explainability.dataQuality.status !== 'insufficient') {
    savePrediction(pred);
  }
  return pred;
}

export function rerunPredictionPreview(matchId: string): {
  prediction: PredictionRecord;
  changedFromLatestSaved: boolean;
  rerunToken: string;
} {
  pruneExpiredReruns();
  const match = getMatchById(matchId);
  if (!match) {
    throw new Error(`Match ${matchId} not found`);
  }

  const pred = computePredictionPreview(match);
  const fingerprint = computeSnapshotFingerprint(pred);
  const latestSaved = getLatestPredictionForMatch(matchId);
  const changedFromLatestSaved = !latestSaved || computeSnapshotFingerprint(latestSaved) !== fingerprint;

  const rerunToken = randomUUID();
  pendingReruns.set(rerunToken, {
    matchId,
    prediction: pred,
    fingerprint,
    expiresAt: Date.now() + RERUN_TTL_MS,
  });

  return {
    prediction: pred,
    changedFromLatestSaved,
    rerunToken,
  };
}

export function savePredictionToHistory(
  matchId: string,
  options?: { rerunToken?: string }
): {
  prediction: PredictionRecord;
  isSavedInHistory: boolean;
  savedSnapshotsCount: number;
  latestSavedAt: string;
} {
  pruneExpiredReruns();
  const match = getMatchById(matchId);
  if (!match) {
    throw new Error(`Match ${matchId} not found`);
  }

  const existingSnapshots = listPredictionsForMatch(matchId);
  const latestSaved = existingSnapshots[0] ?? null;
  let pred: PredictionRecord;

  if (options?.rerunToken) {
    const entry = pendingReruns.get(options.rerunToken);
    if (!entry || entry.matchId !== matchId) {
      throw new Error(
        'This prediction snapshot has already been saved or expired. Re-run the model to save a new snapshot.'
      );
    }
    pred = {
      ...entry.prediction,
      generatedAt: new Date().toISOString(),
    };
    if (pred.explainability.dataQuality.status === 'insufficient') {
      throw new Error(pred.explainability.dataQuality.insufficientReason ?? 'Insufficient Data to save prediction.');
    }
    // Consume one-time rerun token immediately so double-clicks or retries cannot save duplicates
    pendingReruns.delete(options.rerunToken);
  } else {
    pred = computePredictionPreview(match);
    if (pred.explainability.dataQuality.status === 'insufficient') {
      throw new Error(pred.explainability.dataQuality.insufficientReason ?? 'Insufficient Data to save prediction.');
    }
    if (latestSaved && computeSnapshotFingerprint(pred) === computeSnapshotFingerprint(latestSaved)) {
      throw new Error(
        'Duplicate snapshot prevented: this exact prediction is already saved in Prediction History. Re-run the model or update match history to save a new snapshot.'
      );
    }
  }

  // Always preserve existing saved records using a unique timestamped snapshot ID
  pred.id =
    existingSnapshots.length === 0
      ? `pred_${matchId}`
      : `pred_${matchId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  savePrediction(pred);
  refreshEvaluationReports(match.sport, match.dataSource === 'demo' ? 'demo' : 'real');
  return {
    prediction: pred,
    isSavedInHistory: true,
    savedSnapshotsCount: existingSnapshots.length + 1,
    latestSavedAt: pred.generatedAt,
  };
}

export function getMatchAnalysis(matchId: string) {
  const match = getMatchById(matchId);
  if (!match) {
    throw new Error(`Match ${matchId} not found`);
  }

  const savedSnapshots = listPredictionsForMatch(matchId);
  const latestSaved = savedSnapshots[0] ?? null;
  const livePreview = computePredictionPreview(match);

  const isSameAsLatestSaved =
    latestSaved !== null &&
    computeSnapshotFingerprint(livePreview) === computeSnapshotFingerprint(latestSaved);

  const prediction = isSameAsLatestSaved && latestSaved ? latestSaved : livePreview;
  const hasPredictionChanged = latestSaved !== null && !isSameAsLatestSaved;

  const sourceScope = match.dataSource === 'demo' ? 'demo' : 'real';
  const competitors = listCompetitors(match.sport, sourceScope);
  const homeCompetitor = competitors.find((c) => c.id === match.homeId) ?? null;
  const awayCompetitor = competitors.find((c) => c.id === match.awayId) ?? null;
  const h2h = getHeadToHeadSummary(match.sport, match.homeId, match.awayId);

  return {
    match,
    prediction,
    isSavedInHistory: savedSnapshots.length > 0,
    isCurrentSnapshotSaved: isSameAsLatestSaved,
    hasPredictionChanged,
    savedSnapshotsCount: savedSnapshots.length,
    latestSavedAt: latestSaved?.generatedAt ?? null,
    homeCompetitor,
    awayCompetitor,
    h2h,
  };
}

export function recordResultAndEvaluate(
  matchId: string,
  homeScore: number,
  awayScore: number,
  extraUpdates?: { setScores?: string; homeTotalGames?: number; awayTotalGames?: number }
): { match: MatchRecord; prediction: PredictionRecord | null } {
  const updatedMatch = updateMatchResult(matchId, homeScore, awayScore, extraUpdates);
  if (!updatedMatch) {
    throw new Error(`Match ${matchId} not found`);
  }

  const savedList = listPredictionsForMatch(matchId);
  if (savedList.length === 0) {
    // Generate prediction strictly using prior matches if none saved yet
    const generated = computePredictionPreview(updatedMatch);
    if (generated.explainability.dataQuality.status !== 'insufficient') {
      savePrediction(generated);
    }
    refreshEvaluationReports(updatedMatch.sport, updatedMatch.dataSource === 'demo' ? 'demo' : 'real');
    return { match: updatedMatch, prediction: generated };
  }

  // Evaluate ALL saved timestamped predictions for this match against verified final result
  // without altering original prediction probabilities or generatedAt timestamp
  for (const pred of savedList) {
    if (pred.explainability.dataQuality.status === 'insufficient') continue;
    if (updatedMatch.sport === 'football') {
      pred.outcome = evaluateFootballOutcome(pred.markets as FootballMarkets, homeScore, awayScore);
    } else if (updatedMatch.sport === 'basketball') {
      pred.outcome = evaluateBasketballOutcome(pred.markets as BasketballMarkets, homeScore, awayScore);
    } else {
      pred.outcome = evaluateTennisOutcome(pred.markets as TennisMarkets, updatedMatch);
    }
    savePrediction(pred);
  }

  refreshEvaluationReports(updatedMatch.sport, updatedMatch.dataSource === 'demo' ? 'demo' : 'real');
  return { match: updatedMatch, prediction: savedList[0] ?? null };
}

export function seedInitialPredictionsAndBacktests(): void {
  const sports: Sport[] = ['football', 'basketball', 'tennis'];
  for (const sport of sports) {
    const scheduled = listMatches({ sport, status: 'scheduled' });
    for (const m of scheduled) {
      const existing = getLatestPredictionForMatch(m.id);
      if (!existing || (m.dataSource === 'demo' && !existing.explainability?.dataQuality?.status)) {
        generatePredictionForMatch(m.id);
      }
    }
    if (!getLatestBacktest(sport)) {
      runWalkForwardBacktest(sport, 'all');
    }
  }
  getEvaluationSystemReport();
}

export function getHeadToHeadSummary(sport: Sport, aId: string, bId: string): HeadToHeadSummary {
  const allCompleted = listMatches({ sport, status: 'completed' });
  const meetings = allCompleted
    .filter((m) => (m.homeId === aId && m.awayId === bId) || (m.homeId === bId && m.awayId === aId))
    .sort((a, b) => b.matchDate.localeCompare(a.matchDate));

  const competitors = listCompetitors(sport);
  const compA = competitors.find((c) => c.id === aId);
  const compB = competitors.find((c) => c.id === bId);

  let aWins = 0;
  let draws = 0;
  let bWins = 0;
  let sumA = 0;
  let sumB = 0;

  for (const m of meetings) {
    if (m.homeScore === null || m.awayScore === null) continue;
    const scoreA = m.homeId === aId ? m.homeScore : m.awayScore;
    const scoreB = m.homeId === aId ? m.awayScore : m.homeScore;
    sumA += scoreA;
    sumB += scoreB;
    if (scoreA > scoreB) aWins++;
    else if (scoreA < scoreB) bWins++;
    else draws++;
  }

  const n = meetings.length;
  return {
    competitorAId: aId,
    competitorAName: compA?.name ?? aId,
    competitorBId: bId,
    competitorBName: compB?.name ?? bId,
    totalMeetings: n,
    aWins,
    draws,
    bWins,
    avgScoreA: n > 0 ? Number((sumA / n).toFixed(2)) : 0,
    avgScoreB: n > 0 ? Number((sumB / n).toFixed(2)) : 0,
    meetings,
  };
}

export function buildOverviewSummary(dataSourceFilter: 'all' | 'demo' | 'real' = 'all'): OverviewSummary {
  const sports: Sport[] = ['football', 'basketball', 'tennis'];
  const countsBySport: OverviewSummary['countsBySport'] = {
    football: { total: 0, completed: 0, scheduled: 0, demo: 0, real: 0 },
    basketball: { total: 0, completed: 0, scheduled: 0, demo: 0, real: 0 },
    tennis: { total: 0, completed: 0, scheduled: 0, demo: 0, real: 0 },
  };

  for (const sport of sports) {
    const matches = listMatches({ sport, dataSource: dataSourceFilter });
    countsBySport[sport].total = matches.length;
    countsBySport[sport].completed = matches.filter((m) => m.status === 'completed').length;
    countsBySport[sport].scheduled = matches.filter((m) => m.status === 'scheduled').length;
    countsBySport[sport].demo = matches.filter((m) => m.dataSource === 'demo').length;
    countsBySport[sport].real = matches.filter((m) => m.dataSource !== 'demo').length;
  }

  const allPredictions = listPredictions({ dataSource: dataSourceFilter });
  const evaluated = allPredictions.filter((p) => p.outcome !== null);

  let overallAccuracy: number | null = null;
  let overallBrier: number | null = null;
  let overallLogLoss: number | null = null;

  if (evaluated.length > 0) {
    const hits = evaluated.filter((p) => p.outcome!.isCorrect).length;
    overallAccuracy = Number((hits / evaluated.length).toFixed(4));
    overallBrier = Number(
      (evaluated.reduce((acc, p) => acc + p.outcome!.brierScore, 0) / evaluated.length).toFixed(4)
    );
    overallLogLoss = Number(
      (evaluated.reduce((acc, p) => acc + p.outcome!.logLoss, 0) / evaluated.length).toFixed(4)
    );
  }

  const latestBacktests: OverviewSummary['latestBacktests'] = {};
  for (const sport of sports) {
    const bt = getLatestBacktest(sport);
    if (bt) latestBacktests[sport] = bt;
  }

  const upcomingRaw = listMatches({ status: 'scheduled', dataSource: dataSourceFilter })
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate))
    .slice(0, 9);

  const upcomingMatches = upcomingRaw.map((m) => ({
    ...m,
    latestPrediction: getLatestPredictionForMatch(m.id),
  }));

  return {
    countsBySport,
    predictionsCount: allPredictions.length,
    evaluatedCount: evaluated.length,
    overallAccuracy,
    overallBrier,
    overallLogLoss,
    latestBacktests,
    upcomingMatches,
    recentEvaluations: evaluated.slice(0, 8),
  };
}

export interface ImportRowInput {
  sport: string;
  league?: string;
  matchDate: string;
  homeName: string;
  awayName: string;
  homeScore?: number | string | null;
  awayScore?: number | string | null;
  surface?: string | null;
  bestOf?: number | string | null;
  season?: string;
  venue?: string | null;
  homeXg?: number | string | null;
  awayXg?: number | string | null;
  homeRestDays?: number | string | null;
  awayRestDays?: number | string | null;
  totalPointsLine?: number | string | null;
  totalGoalsLine?: number | string | null;
  totalGamesLine?: number | string | null;
  setScores?: string | null;
}

export function importHistoricalMatches(
  rows: ImportRowInput[],
  sourceLabel: DataSource = 'imported'
) {
  return validateAndImportMatches(rows, { sourceLabel });
}
