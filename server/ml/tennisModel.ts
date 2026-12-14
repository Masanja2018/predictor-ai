import type {
  ExplainabilityReport,
  FeatureContribution,
  MatchRecord,
  PredictionOutcomeEval,
  PredictionRecord,
  TennisMarkets,
} from '../../src/types/predictor.ts';
import { buildChronologicalSnapshot, type ChronologicalFeatureSnapshot } from './features.ts';
import {
  applyTemperatureScaling,
  clamp,
  fitLogisticRegressionGD,
  fitRidgeRegression,
  fitTemperaturePlattScaling,
  normalCdf,
  type TrainedLogisticModel,
  type TrainedRidgeModel,
} from './mathUtils.ts';

export const TENNIS_MODEL_VERSION = 'TN-SurfaceElo-MarkovSet-v1';

export interface TrainedTennisModel {
  matchLogit: TrainedLogisticModel;
  totalGamesRidge: TrainedRidgeModel;
  temperature: number;
  weightsSummary: Record<string, number>;
}

const FEATURE_META = [
  { key: 'surfaceEloDiff', label: 'Surface-Specific Elo Gap' },
  { key: 'eloDiff', label: 'Overall Tour Elo Gap' },
  { key: 'gameShareEdge', label: 'Game-Win Efficiency Delta' },
  { key: 'formDiff', label: 'Recent Form Differential' },
  { key: 'h2hDiff', label: 'Head-to-Head Edge' },
] as const;

function snapshotToVector(s: ChronologicalFeatureSnapshot): number[] {
  const gameShareEdge = s.homeAttack - s.awayAttack;
  return [
    s.surfaceEloDiff / 100,
    s.eloDiff / 100,
    gameShareEdge,
    s.formDiff,
    s.h2hDiff,
  ];
}

/**
 * Computes Best-of-3 or Best-of-5 match win probability and exact set score distribution
 * from single-set win probability `pSet`.
 */
function markovSetBreakdown(pSet: number, bestOf: number): {
  matchProb: number;
  scores: Array<{ score: string; probability: number }>;
} {
  const p = clamp(pSet, 0.08, 0.92);
  const q = 1 - p;

  if (bestOf === 5) {
    const p30 = p ** 3;
    const p31 = 3 * p ** 3 * q;
    const p32 = 6 * p ** 3 * q ** 2;
    const p03 = q ** 3;
    const p13 = 3 * q ** 3 * p;
    const p23 = 6 * q ** 3 * p ** 2;
    return {
      matchProb: p30 + p31 + p32,
      scores: [
        { score: '3-0', probability: Number(p30.toFixed(4)) },
        { score: '3-1', probability: Number(p31.toFixed(4)) },
        { score: '3-2', probability: Number(p32.toFixed(4)) },
        { score: '2-3', probability: Number(p23.toFixed(4)) },
        { score: '1-3', probability: Number(p13.toFixed(4)) },
        { score: '0-3', probability: Number(p03.toFixed(4)) },
      ],
    };
  }

  const p20 = p * p;
  const p21 = 2 * p * p * q;
  const p02 = q * q;
  const p12 = 2 * q * q * p;
  return {
    matchProb: p20 + p21,
    scores: [
      { score: '2-0', probability: Number(p20.toFixed(4)) },
      { score: '2-1', probability: Number(p21.toFixed(4)) },
      { score: '1-2', probability: Number(p12.toFixed(4)) },
      { score: '0-2', probability: Number(p02.toFixed(4)) },
    ],
  };
}

export function trainTennisModel(
  trainingMatches: MatchRecord[],
  temperatureOverride?: number
): TrainedTennisModel {
  const sorted = [...trainingMatches]
    .filter((m) => m.sport === 'tennis' && m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));

  const X: number[][] = [];
  const yWin: number[] = [];
  const yGames: number[] = [];

  const warmup = Math.min(8, Math.max(0, sorted.length - 10));
  for (let i = warmup; i < sorted.length; i++) {
    const m = sorted[i];
    const snap = buildChronologicalSnapshot(m, sorted);
    X.push(snapshotToVector(snap));
    yWin.push(m.homeScore! > m.awayScore! ? 1 : 0);
    const totalG =
      m.extra.homeTotalGames !== null &&
      m.extra.homeTotalGames !== undefined &&
      m.extra.awayTotalGames !== null &&
      m.extra.awayTotalGames !== undefined
        ? m.extra.homeTotalGames + m.extra.awayTotalGames
        : (m.homeScore! + m.awayScore!) * 9.6;
    yGames.push(totalG);
  }

  let fittedTemp = temperatureOverride ?? 1.0;
  if (temperatureOverride === undefined && X.length >= 18) {
    const split = Math.floor(X.length * 0.7);
    const valLogit = fitLogisticRegressionGD(X.slice(0, split), yWin.slice(0, split), 0.14, 0.1, 260);
    const valProbs = X.slice(split).map((row) => valLogit.predictProb(row));
    fittedTemp = fitTemperaturePlattScaling(valProbs, yWin.slice(split));
  }

  const matchLogit = fitLogisticRegressionGD(X, yWin, 0.14, 0.1, 320);
  const totalGamesRidge = fitRidgeRegression(X, yGames, 5.0, 4.2);

  const weightsSummary: Record<string, number> = {};
  FEATURE_META.forEach((meta, idx) => {
    weightsSummary[meta.key] = Number((matchLogit.weights[idx] ?? 0).toFixed(4));
  });

  return {
    matchLogit,
    totalGamesRidge,
    temperature: fittedTemp,
    weightsSummary,
  };
}

export function predictTennisMatch(
  targetMatch: MatchRecord,
  allCompletedMatches: MatchRecord[],
  trainedModel?: TrainedTennisModel
): PredictionRecord {
  const priorMatches = allCompletedMatches.filter(
    (m) =>
      m.sport === 'tennis' &&
      m.status === 'completed' &&
      m.matchDate < targetMatch.matchDate &&
      (m.dataSource === 'demo') === (targetMatch.dataSource === 'demo')
  );

  const snap = buildChronologicalSnapshot(targetMatch, priorMatches);
  const isInsufficient =
    priorMatches.length < 5 || (snap.homePriorMatches === 0 && snap.awayPriorMatches === 0);

  if (isInsufficient) {
    const reason =
      priorMatches.length < 5
        ? `Insufficient Data: Only ${priorMatches.length} prior completed ${targetMatch.dataSource === 'demo' ? 'demo' : 'real'} tennis matches exist before ${targetMatch.matchDate} (minimum 5 required).`
        : `Insufficient Data: Neither ${targetMatch.homeName} nor ${targetMatch.awayName} has prior completed matches before ${targetMatch.matchDate}.`;

    return {
      id: `pred_${targetMatch.id}`,
      matchId: targetMatch.id,
      sport: 'tennis',
      modelVersion: TENNIS_MODEL_VERSION,
      generatedAt: new Date().toISOString(),
      dataSource: targetMatch.dataSource,
      confidenceScore: 0,
      calibrationApplied: false,
      markets: {
        playerAWinProb: 0,
        playerBWinProb: 0,
        set1WinnerAProb: 0,
        set1WinnerBProb: 0,
        setScoreProbabilities: [],
        expectedTotalGames: 0,
        gamesLine: targetMatch.extra.totalGamesLine ?? 0,
        overGamesProb: 0,
        underGamesProb: 0,
        playerAHoldProb: 0,
        playerBHoldProb: 0,
      },
      explainability: {
        baselineProb: 0,
        contributions: [],
        summary: reason,
        dataQuality: {
          completenessPct: snap.completenessPct,
          imputedFields: snap.imputedFields,
          penaltyApplied: 0,
          status: 'insufficient',
          insufficientReason: reason,
          trainingSampleCount: priorMatches.length,
        },
      },
      outcome: null,
    };
  }

  const model = trainedModel ?? trainTennisModel(priorMatches);
  const vec = snapshotToVector(snap);

  // Blend surface-weighted Elo probability and L2 Logistic Regression probability
  const combinedEloDiff = 0.62 * snap.surfaceEloDiff + 0.38 * snap.eloDiff;
  const eloProbA = 1 / (1 + Math.pow(10, -combinedEloDiff / 400));
  const logitProbA = model.matchLogit.predictProb(vec);

  const blendedMatchProb = applyTemperatureScaling(0.55 * eloProbA + 0.45 * logitProbA, model.temperature);
  const bestOf = targetMatch.bestOf ?? 3;

  // Invert match probability roughly to single-set win probability for Markov set score distribution
  // Using bisection on markovSetBreakdown so exact set scores sum cleanly to matchProb!
  let lo = 0.08;
  let hi = 0.92;
  for (let iter = 0; iter < 22; iter++) {
    const mid = (lo + hi) / 2;
    const mProb = markovSetBreakdown(mid, bestOf).matchProb;
    if (mProb < blendedMatchProb) lo = mid;
    else hi = mid;
  }
  const pSetA = (lo + hi) / 2;
  const breakdown = markovSetBreakdown(pSetA, bestOf);

  const playerAWinProb = Number(clamp(breakdown.matchProb, 0.04, 0.96).toFixed(4));
  const playerBWinProb = Number((1 - playerAWinProb).toFixed(4));

  const set1WinnerAProb = Number(clamp(pSetA, 0.06, 0.94).toFixed(4));
  const set1WinnerBProb = Number((1 - set1WinnerAProb).toFixed(4));

  // Estimate hold probabilities from surface + game efficiency
  const surfaceFactor = targetMatch.surface === 'Grass' ? 0.04 : targetMatch.surface === 'Clay' ? -0.04 : 0.01;
  const playerAHoldProb = Number(clamp(0.77 + surfaceFactor + (snap.homeAttack - 0.5) * 0.45, 0.58, 0.92).toFixed(4));
  const playerBHoldProb = Number(clamp(0.77 + surfaceFactor + (snap.awayAttack - 0.5) * 0.45, 0.58, 0.92).toFixed(4));

  // Expected total games (closer matches & higher hold % yield longer sets + 3rd set probability)
  const pDecider =
    bestOf === 3
      ? breakdown.scores.filter((s) => s.score === '2-1' || s.score === '1-2').reduce((a, b) => a + b.probability, 0)
      : breakdown.scores
          .filter((s) => s.score === '3-2' || s.score === '2-3')
          .reduce((a, b) => a + b.probability, 0);

  const expectedSets = bestOf === 3 ? 2 + pDecider : 3 + (breakdown.scores[1].probability + breakdown.scores[4].probability) + 2 * pDecider;
  const avgGamesPerSet = 9.45 + (playerAHoldProb + playerBHoldProb - 1.54) * 5.2;
  const markovExpectedGames = expectedSets * avgGamesPerSet;
  const ridgeGames = model.totalGamesRidge.predict(vec);
  const expectedTotalGames = Number(
    clamp(0.6 * markovExpectedGames + 0.4 * ridgeGames, bestOf === 3 ? 17.5 : 28.0, bestOf === 3 ? 29.5 : 46.0).toFixed(1)
  );

  const gamesLine = targetMatch.extra.totalGamesLine ?? (bestOf === 3 ? 22.5 : 36.5);
  const gamesStd = clamp(model.totalGamesRidge.residualStd, 3.4, 5.8);
  const overGamesProb = Number(clamp(1 - normalCdf((gamesLine - expectedTotalGames) / gamesStd), 0.06, 0.94).toFixed(4));
  const underGamesProb = Number((1 - overGamesProb).toFixed(4));

  const markets: TennisMarkets = {
    playerAWinProb,
    playerBWinProb,
    set1WinnerAProb,
    set1WinnerBProb,
    setScoreProbabilities: breakdown.scores.sort((a, b) => b.probability - a.probability),
    expectedTotalGames,
    gamesLine,
    overGamesProb,
    underGamesProb,
    playerAHoldProb,
    playerBHoldProb,
  };

  const zVec = model.matchLogit.standardize(vec);
  const surfLabel = targetMatch.surface ?? 'Hard';
  const contributions: FeatureContribution[] = [
    {
      feature: 'surfaceEloDiff',
      label: `${surfLabel} Court Elo Gap`,
      value: `${snap.surfaceEloDiff >= 0 ? '+' : ''}${Math.round(snap.surfaceEloDiff)} Elo`,
      impact: Number(((model.matchLogit.weights[0] || 0.4) * zVec[0]).toFixed(3)),
      direction: snap.surfaceEloDiff > 15 ? 'home' : snap.surfaceEloDiff < -15 ? 'away' : 'neutral',
      description: `${surfLabel}-surface point-in-time Elo differential`,
    },
    {
      feature: 'eloDiff',
      label: 'Overall Tour Elo Gap',
      value: `${snap.eloDiff >= 0 ? '+' : ''}${Math.round(snap.eloDiff)} Elo`,
      impact: Number(((model.matchLogit.weights[1] || 0.28) * zVec[1]).toFixed(3)),
      direction: snap.eloDiff > 15 ? 'home' : snap.eloDiff < -15 ? 'away' : 'neutral',
      description: `${targetMatch.homeName} (${Math.round(snap.homeElo)}) vs ${targetMatch.awayName} (${Math.round(snap.awayElo)})`,
    },
    {
      feature: 'gameShareEdge',
      label: 'Game-Win Efficiency',
      value: `${(snap.homeAttack * 100).toFixed(1)}% vs ${(snap.awayAttack * 100).toFixed(1)}%`,
      impact: Number(((model.matchLogit.weights[2] || 0.22) * zVec[2]).toFixed(3)),
      direction: snap.homeAttack - snap.awayAttack > 0.02 ? 'home' : snap.homeAttack - snap.awayAttack < -0.02 ? 'away' : 'neutral',
      description: 'Rolling percentage of total games won in prior tour matches',
    },
    {
      feature: 'formDiff',
      label: 'Recent Match Form',
      value: `${Math.round(snap.homeForm * 100)}% vs ${Math.round(snap.awayForm * 100)}%`,
      impact: Number(((model.matchLogit.weights[3] || 0.14) * zVec[3]).toFixed(3)),
      direction: snap.formDiff > 0.06 ? 'home' : snap.formDiff < -0.06 ? 'away' : 'neutral',
      description: 'Exponentially weighted win rate across recent events',
    },
    {
      feature: 'h2hDiff',
      label: 'Head-to-Head Series',
      value: snap.h2hMeetings > 0 ? `${snap.h2hMeetings} prior matches` : 'No prior meetings',
      impact: Number(((model.matchLogit.weights[4] || 0.08) * zVec[4]).toFixed(3)),
      direction: snap.h2hDiff > 0.1 ? 'home' : snap.h2hDiff < -0.1 ? 'away' : 'neutral',
      description: 'Prior direct tour matchups before match date',
    },
  ];

  const missingPenalty = (100 - snap.completenessPct) * 0.002;
  const maxProb = Math.max(playerAWinProb, playerBWinProb);
  const confidenceScore = Number(clamp(maxProb - missingPenalty, 0.5, 0.96).toFixed(4));

  const topDriver = [...contributions].sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))[0];
  const favName = playerAWinProb >= playerBWinProb ? targetMatch.homeName : targetMatch.awayName;
  const topSetScore = markets.setScoreProbabilities[0];

  const dataStatus =
    snap.homePriorMatches < 2 || snap.awayPriorMatches < 2 || snap.imputedFields.length > 0
      ? 'limited'
      : 'ready';

  const explainability: ExplainabilityReport = {
    baselineProb: 0.5,
    contributions,
    summary: `Markov set model projects ${favName} (${Math.round(maxProb * 100)}%) on ${surfLabel} court, most likely score ${topSetScore.score} (${Math.round(topSetScore.probability * 100)}%), ~${expectedTotalGames} total games. Top driver: ${topDriver.label} (${topDriver.value}).`,
    dataQuality: {
      completenessPct: snap.completenessPct,
      imputedFields: snap.imputedFields,
      penaltyApplied: Number(missingPenalty.toFixed(4)),
      status: dataStatus,
      insufficientReason: null,
      trainingSampleCount: priorMatches.length,
    },
  };

  let outcome: PredictionOutcomeEval | null = null;
  if (targetMatch.status === 'completed' && targetMatch.homeScore !== null && targetMatch.awayScore !== null) {
    outcome = evaluateTennisOutcome(markets, targetMatch);
  }

  return {
    id: `pred_${targetMatch.id}`,
    matchId: targetMatch.id,
    sport: 'tennis',
    modelVersion: TENNIS_MODEL_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource: targetMatch.dataSource,
    confidenceScore,
    calibrationApplied: true,
    markets,
    explainability,
    outcome,
  };
}

export function evaluateTennisOutcome(markets: TennisMarkets, match: MatchRecord): PredictionOutcomeEval {
  const sA = match.homeScore ?? 0;
  const sB = match.awayScore ?? 0;
  const actualWinner: 'home' | 'away' = sA >= sB ? 'home' : 'away';
  const predictedWinner: 'home' | 'away' = markets.playerAWinProb >= markets.playerBWinProb ? 'home' : 'away';
  const y = actualWinner === 'home' ? 1 : 0;

  const brierScore = Number(((markets.playerAWinProb - y) ** 2).toFixed(4));
  const pActual = actualWinner === 'home' ? markets.playerAWinProb : markets.playerBWinProb;
  const logLoss = Number((-Math.log(clamp(pActual, 1e-6, 1))).toFixed(4));

  const actualTotalGames =
    (match.extra.homeTotalGames ?? sA * 6 + 3) + (match.extra.awayTotalGames ?? sB * 6 + 3);
  const actualSetScore = `${sA}-${sB}`;
  const topSetScore = markets.setScoreProbabilities[0]?.score;

  // Check Set 1 winner if setScores string is present (e.g. "6-4, 3-6, 7-5")
  let set1Hit = actualWinner === predictedWinner;
  if (match.extra.setScores) {
    const firstSet = match.extra.setScores.split(',')[0]?.trim();
    const parts = firstSet?.split('-').map((n) => Number(n));
    if (parts && parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      const actualSet1A = parts[0] > parts[1];
      set1Hit = (markets.set1WinnerAProb >= 0.5) === actualSet1A;
    }
  }

  return {
    actualWinner,
    predictedWinner,
    isCorrect: actualWinner === predictedWinner,
    brierScore,
    logLoss,
    marketHits: {
      matchWinner: actualWinner === predictedWinner,
      set1Winner: set1Hit,
      exactSetScore: topSetScore === actualSetScore,
      totalGamesOU: (markets.overGamesProb >= 0.5) === (actualTotalGames > markets.gamesLine),
    },
  };
}
