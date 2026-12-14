import type {
  BasketballMarkets,
  ExplainabilityReport,
  FeatureContribution,
  MatchRecord,
  PredictionOutcomeEval,
  PredictionRecord,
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

export const BASKETBALL_MODEL_VERSION = 'BB-RidgeMargin-CalibratedLogit-v1';

export interface TrainedBasketballModel {
  winLogit: TrainedLogisticModel;
  diffRidge: TrainedRidgeModel;
  totalRidge: TrainedRidgeModel;
  temperature: number;
  weightsSummary: Record<string, number>;
}

const FEATURE_META = [
  { key: 'eloDiff', label: 'Point-in-Time Elo Gap' },
  { key: 'formDiff', label: 'Recent Form Delta' },
  { key: 'netEdge', label: 'Offensive vs Defensive Margin' },
  { key: 'tempoAvg', label: 'Combined Scoring Tempo' },
  { key: 'restDiff', label: 'Rest & Back-to-Back Edge' },
  { key: 'h2hDiff', label: 'Head-to-Head Edge' },
] as const;

function snapshotToVector(s: ChronologicalFeatureSnapshot): number[] {
  const netEdge = s.attackVsDefenseHome - s.attackVsDefenseAway;
  const tempoAvg = (s.homePaceOrTempo + s.awayPaceOrTempo) / 2;
  return [
    s.eloDiff / 100,
    s.formDiff,
    netEdge,
    tempoAvg,
    clamp(s.restDiff, -4, 4),
    s.h2hDiff,
  ];
}

export function trainBasketballModel(
  trainingMatches: MatchRecord[],
  temperatureOverride?: number
): TrainedBasketballModel {
  const sorted = [...trainingMatches]
    .filter((m) => m.sport === 'basketball' && m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));

  const X: number[][] = [];
  const yWin: number[] = [];
  const yDiff: number[] = [];
  const yTotal: number[] = [];

  const warmup = Math.min(8, Math.max(0, sorted.length - 10));
  for (let i = warmup; i < sorted.length; i++) {
    const m = sorted[i];
    const snap = buildChronologicalSnapshot(m, sorted);
    X.push(snapshotToVector(snap));
    yWin.push(m.homeScore! > m.awayScore! ? 1 : 0);
    yDiff.push(m.homeScore! - m.awayScore!);
    yTotal.push(m.homeScore! + m.awayScore!);
  }

  let fittedTemp = temperatureOverride ?? 1.0;
  if (temperatureOverride === undefined && X.length >= 18) {
    const split = Math.floor(X.length * 0.7);
    const valLogit = fitLogisticRegressionGD(X.slice(0, split), yWin.slice(0, split), 0.14, 0.1, 260);
    const valProbs = X.slice(split).map((row) => valLogit.predictProb(row));
    fittedTemp = fitTemperaturePlattScaling(valProbs, yWin.slice(split));
  }

  const winLogit = fitLogisticRegressionGD(X, yWin, 0.14, 0.1, 320);
  const diffRidge = fitRidgeRegression(X, yDiff, 5.0, 11.5);
  const totalRidge = fitRidgeRegression(X, yTotal, 6.0, 15.5);

  const weightsSummary: Record<string, number> = {};
  FEATURE_META.forEach((meta, idx) => {
    weightsSummary[meta.key] = Number((winLogit.weights[idx] ?? 0).toFixed(4));
  });

  return {
    winLogit,
    diffRidge,
    totalRidge,
    temperature: fittedTemp,
    weightsSummary,
  };
}

export function predictBasketballMatch(
  targetMatch: MatchRecord,
  allCompletedMatches: MatchRecord[],
  trainedModel?: TrainedBasketballModel
): PredictionRecord {
  const priorMatches = allCompletedMatches.filter(
    (m) =>
      m.sport === 'basketball' &&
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
        ? `Insufficient Data: Only ${priorMatches.length} prior completed ${targetMatch.dataSource === 'demo' ? 'demo' : 'real'} basketball games exist before ${targetMatch.matchDate} (minimum 5 required).`
        : `Insufficient Data: Neither ${targetMatch.homeName} nor ${targetMatch.awayName} has prior completed games before ${targetMatch.matchDate}.`;

    return {
      id: `pred_${targetMatch.id}`,
      matchId: targetMatch.id,
      sport: 'basketball',
      modelVersion: BASKETBALL_MODEL_VERSION,
      generatedAt: new Date().toISOString(),
      dataSource: targetMatch.dataSource,
      confidenceScore: 0,
      calibrationApplied: false,
      markets: {
        homeWinProb: 0,
        awayWinProb: 0,
        expectedHomePoints: 0,
        expectedAwayPoints: 0,
        expectedTotalPoints: 0,
        expectedPointDiff: 0,
        totalLine: targetMatch.extra.totalPointsLine ?? 0,
        overProb: 0,
        underProb: 0,
        spreadStdDev: 0,
        totalStdDev: 0,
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

  const model = trainedModel ?? trainBasketballModel(priorMatches);
  const vec = snapshotToVector(snap);

  const spreadStdDev = Number(clamp(model.diffRidge.residualStd, 9.0, 15.5).toFixed(2));
  const totalStdDev = Number(clamp(model.totalRidge.residualStd, 11.5, 20.0).toFixed(2));

  const rawDiff = model.diffRidge.predict(vec);
  const eloBasedDiff = snap.eloDiff / 28 + 2.6 + clamp(snap.restDiff, -2, 2) * 0.7;
  const expectedPointDiff = Number(clamp(0.55 * rawDiff + 0.45 * eloBasedDiff, -24, 24).toFixed(1));

  const rawTotal = model.totalRidge.predict(vec);
  const paceBaselineTotal = clamp((snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2, 195, 252);
  const expectedTotalPoints = Number(clamp(0.55 * rawTotal + 0.45 * paceBaselineTotal, 192, 256).toFixed(1));

  const expectedHomePoints = Number(((expectedTotalPoints + expectedPointDiff) / 2).toFixed(1));
  const expectedAwayPoints = Number(((expectedTotalPoints - expectedPointDiff) / 2).toFixed(1));

  const normWinProb = normalCdf(expectedPointDiff / spreadStdDev);
  const logitWinProb = model.winLogit.predictProb(vec);
  const blendedWinProb = applyTemperatureScaling(0.55 * normWinProb + 0.45 * logitWinProb, model.temperature);

  const homeWinProb = Number(clamp(blendedWinProb, 0.04, 0.96).toFixed(4));
  const awayWinProb = Number((1 - homeWinProb).toFixed(4));

  const totalLine = targetMatch.extra.totalPointsLine ?? Math.round(paceBaselineTotal * 2) / 2;
  const overProb = Number(clamp(1 - normalCdf((totalLine - expectedTotalPoints) / totalStdDev), 0.05, 0.95).toFixed(4));
  const underProb = Number((1 - overProb).toFixed(4));

  const markets: BasketballMarkets = {
    homeWinProb,
    awayWinProb,
    expectedHomePoints,
    expectedAwayPoints,
    expectedTotalPoints,
    expectedPointDiff,
    totalLine,
    overProb,
    underProb,
    spreadStdDev,
    totalStdDev,
  };

  const zVec = model.winLogit.standardize(vec);
  const netEdgeVal = snap.attackVsDefenseHome - snap.attackVsDefenseAway;
  const contributions: FeatureContribution[] = [
    {
      feature: 'eloDiff',
      label: 'Point-in-Time Elo Gap',
      value: `${snap.eloDiff >= 0 ? '+' : ''}${Math.round(snap.eloDiff)} Elo`,
      impact: Number(((model.winLogit.weights[0] || 0.38) * zVec[0]).toFixed(3)),
      direction: snap.eloDiff > 15 ? 'home' : snap.eloDiff < -15 ? 'away' : 'neutral',
      description: `${targetMatch.homeName} (${Math.round(snap.homeElo)}) vs ${targetMatch.awayName} (${Math.round(snap.awayElo)})`,
    },
    {
      feature: 'netEdge',
      label: 'Offense vs Defense Margin',
      value: `${netEdgeVal >= 0 ? '+' : ''}${netEdgeVal.toFixed(1)} pts/g`,
      impact: Number(((model.winLogit.weights[2] || 0.25) * zVec[2]).toFixed(3)),
      direction: netEdgeVal > 1.5 ? 'home' : netEdgeVal < -1.5 ? 'away' : 'neutral',
      description: 'Rolling scoring output adjusted for opponent points allowed',
    },
    {
      feature: 'formDiff',
      label: 'Recent Form Differential',
      value: `${Math.round(snap.homeForm * 100)}% vs ${Math.round(snap.awayForm * 100)}%`,
      impact: Number(((model.winLogit.weights[1] || 0.18) * zVec[1]).toFixed(3)),
      direction: snap.formDiff > 0.06 ? 'home' : snap.formDiff < -0.06 ? 'away' : 'neutral',
      description: 'Exponentially weighted win rate in prior games',
    },
    {
      feature: 'restDiff',
      label: 'Rest & Fatigue Advantage',
      value: `${snap.homeRestDays}d vs ${snap.awayRestDays}d`,
      impact: Number(((model.winLogit.weights[4] || 0.1) * zVec[4]).toFixed(3)),
      direction: snap.restDiff > 0 ? 'home' : snap.restDiff < 0 ? 'away' : 'neutral',
      description: 'Back-to-back fatigue and schedule recovery differential',
    },
    {
      feature: 'tempoAvg',
      label: 'Projected Game Tempo',
      value: `${((snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2).toFixed(1)} pts`,
      impact: Number(((model.winLogit.weights[3] || 0.05) * zVec[3]).toFixed(3)),
      direction: 'neutral',
      description: 'Combined scoring pace influencing total points distribution',
    },
    {
      feature: 'h2hDiff',
      label: 'Head-to-Head History',
      value: snap.h2hMeetings > 0 ? `${snap.h2hMeetings} prior games` : 'No prior games',
      impact: Number(((model.winLogit.weights[5] || 0.07) * zVec[5]).toFixed(3)),
      direction: snap.h2hDiff > 0.1 ? 'home' : snap.h2hDiff < -0.1 ? 'away' : 'neutral',
      description: 'Prior direct series record before game date',
    },
  ];

  const missingPenalty = (100 - snap.completenessPct) * 0.002;
  const maxProb = Math.max(homeWinProb, awayWinProb);
  const confidenceScore = Number(clamp(maxProb - missingPenalty, 0.5, 0.96).toFixed(4));

  const topDriver = [...contributions].sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact))[0];
  const favName = homeWinProb >= awayWinProb ? targetMatch.homeName : targetMatch.awayName;
  const signedMargin = expectedPointDiff >= 0 ? `+${expectedPointDiff}` : `${expectedPointDiff}`;

  const dataStatus =
    snap.homePriorMatches < 2 || snap.awayPriorMatches < 2 || snap.imputedFields.length > 0
      ? 'limited'
      : 'ready';

  const explainability: ExplainabilityReport = {
    baselineProb: 0.56,
    contributions,
    summary: `Model favors ${favName} (${Math.round(maxProb * 100)}%) with projected margin ${signedMargin} (${expectedHomePoints}–${expectedAwayPoints}, total ${expectedTotalPoints}). Key factor: ${topDriver.label} (${topDriver.value}).`,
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
    outcome = evaluateBasketballOutcome(markets, targetMatch.homeScore, targetMatch.awayScore);
  }

  return {
    id: `pred_${targetMatch.id}`,
    matchId: targetMatch.id,
    sport: 'basketball',
    modelVersion: BASKETBALL_MODEL_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource: targetMatch.dataSource,
    confidenceScore,
    calibrationApplied: true,
    markets,
    explainability,
    outcome,
  };
}

export function evaluateBasketballOutcome(
  markets: BasketballMarkets,
  homePoints: number,
  awayPoints: number
): PredictionOutcomeEval {
  const actualWinner: 'home' | 'away' = homePoints >= awayPoints ? 'home' : 'away';
  const predictedWinner: 'home' | 'away' = markets.homeWinProb >= markets.awayWinProb ? 'home' : 'away';
  const y = actualWinner === 'home' ? 1 : 0;

  const brierScore = Number(((markets.homeWinProb - y) ** 2).toFixed(4));
  const pActual = actualWinner === 'home' ? markets.homeWinProb : markets.awayWinProb;
  const logLoss = Number((-Math.log(clamp(pActual, 1e-6, 1))).toFixed(4));

  const actualTotal = homePoints + awayPoints;
  const actualDiff = homePoints - awayPoints;

  return {
    actualWinner,
    predictedWinner,
    isCorrect: actualWinner === predictedWinner,
    brierScore,
    logLoss,
    marketHits: {
      matchWinner: actualWinner === predictedWinner,
      totalPointsOU: (markets.overProb >= 0.5) === (actualTotal > markets.totalLine),
      withinSpread1SD: Math.abs(actualDiff - markets.expectedPointDiff) <= markets.spreadStdDev,
    },
  };
}
