import type {
  ExplainabilityReport,
  FeatureContribution,
  FootballMarkets,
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
  poissonPmf,
  type TrainedLogisticModel,
  type TrainedRidgeModel,
} from './mathUtils.ts';

export const FOOTBALL_MODEL_VERSION = 'FB-DixonColes-RidgeLogit-v1';

export interface TrainedFootballModel {
  homeWinLogit: TrainedLogisticModel;
  awayWinLogit: TrainedLogisticModel;
  homeGoalsRidge: TrainedRidgeModel;
  awayGoalsRidge: TrainedRidgeModel;
  temperature: number;
  weightsSummary: Record<string, number>;
}

const FEATURE_META = [
  { key: 'eloDiff', label: 'Point-in-Time Elo Gap', unit: 'pts' },
  { key: 'formDiff', label: 'Recent Form Delta (EWMA)', unit: '%' },
  { key: 'attackEdgeH', label: 'Home Attack vs Away Defense', unit: 'g/m' },
  { key: 'attackEdgeA', label: 'Away Attack vs Home Defense', unit: 'g/m' },
  { key: 'restDiff', label: 'Rest Days Advantage', unit: 'days' },
  { key: 'h2hDiff', label: 'Prior Head-to-Head Edge', unit: 'idx' },
] as const;

function snapshotToVector(s: ChronologicalFeatureSnapshot): number[] {
  return [
    s.eloDiff / 100,
    s.formDiff,
    s.attackVsDefenseHome,
    s.attackVsDefenseAway,
    clamp(s.restDiff, -5, 5),
    s.h2hDiff,
  ];
}

export function trainFootballModel(
  trainingMatches: MatchRecord[],
  temperatureOverride?: number
): TrainedFootballModel {
  const sorted = [...trainingMatches]
    .filter((m) => m.sport === 'football' && m.status === 'completed' && m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));

  const X: number[][] = [];
  const yHomeWin: number[] = [];
  const yAwayWin: number[] = [];
  const yHomeGoals: number[] = [];
  const yAwayGoals: number[] = [];

  // Skip earliest 8 matches as Elo/form warmup so training features reflect meaningful priors
  const warmup = Math.min(8, Math.max(0, sorted.length - 10));
  for (let i = warmup; i < sorted.length; i++) {
    const m = sorted[i];
    const snap = buildChronologicalSnapshot(m, sorted);
    X.push(snapshotToVector(snap));
    yHomeWin.push(m.homeScore! > m.awayScore! ? 1 : 0);
    yAwayWin.push(m.awayScore! > m.homeScore! ? 1 : 0);
    yHomeGoals.push(m.homeScore!);
    yAwayGoals.push(m.awayScore!);
  }

  let fittedTemp = temperatureOverride ?? 1.0;
  if (temperatureOverride === undefined && X.length >= 18) {
    const split = Math.floor(X.length * 0.7);
    const valLogit = fitLogisticRegressionGD(X.slice(0, split), yHomeWin.slice(0, split), 0.12, 0.1, 260);
    const valProbs = X.slice(split).map((row) => valLogit.predictProb(row));
    fittedTemp = fitTemperaturePlattScaling(valProbs, yHomeWin.slice(split));
  }

  const homeWinLogit = fitLogisticRegressionGD(X, yHomeWin, 0.12, 0.1, 320);
  const awayWinLogit = fitLogisticRegressionGD(X, yAwayWin, 0.12, 0.1, 320);
  const homeGoalsRidge = fitRidgeRegression(X, yHomeGoals, 4.0, 1.15);
  const awayGoalsRidge = fitRidgeRegression(X, yAwayGoals, 4.0, 1.05);

  const weightsSummary: Record<string, number> = {};
  FEATURE_META.forEach((meta, idx) => {
    weightsSummary[meta.key] = Number((homeWinLogit.weights[idx] ?? 0).toFixed(4));
  });

  return {
    homeWinLogit,
    awayWinLogit,
    homeGoalsRidge,
    awayGoalsRidge,
    temperature: fittedTemp,
    weightsSummary,
  };
}

function dixonColesTau(h: number, a: number, lamH: number, lamA: number, rho = -0.08): number {
  if (h === 0 && a === 0) return 1 - lamH * lamA * rho;
  if (h === 0 && a === 1) return 1 + lamH * rho;
  if (h === 1 && a === 0) return 1 + lamA * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}

export function predictFootballMatch(
  targetMatch: MatchRecord,
  allCompletedMatches: MatchRecord[],
  trainedModel?: TrainedFootballModel
): PredictionRecord {
  const priorMatches = allCompletedMatches.filter(
    (m) =>
      m.sport === 'football' &&
      m.status === 'completed' &&
      m.matchDate < targetMatch.matchDate &&
      (m.dataSource === 'demo') === (targetMatch.dataSource === 'demo')
  );

  const snap = buildChronologicalSnapshot(targetMatch, priorMatches);
  const isInsufficient =
    priorMatches.length < 5 || (snap.homePriorMatches === 0 && snap.awayPriorMatches === 0);

  if (isInsufficient) {
    const emptyMatrix = Array.from({ length: 7 }, () => new Array(7).fill(0));
    const reason =
      priorMatches.length < 5
        ? `Insufficient Data: Only ${priorMatches.length} prior completed ${targetMatch.dataSource === 'demo' ? 'demo' : 'real'} football matches exist before ${targetMatch.matchDate} (minimum 5 required).`
        : `Insufficient Data: Neither ${targetMatch.homeName} nor ${targetMatch.awayName} has prior completed matches before ${targetMatch.matchDate}.`;

    return {
      id: `pred_${targetMatch.id}`,
      matchId: targetMatch.id,
      sport: 'football',
      modelVersion: FOOTBALL_MODEL_VERSION,
      generatedAt: new Date().toISOString(),
      dataSource: targetMatch.dataSource,
      confidenceScore: 0,
      calibrationApplied: false,
      markets: {
        homeWinProb: 0,
        drawProb: 0,
        awayWinProb: 0,
        expectedHomeGoals: 0,
        expectedAwayGoals: 0,
        overUnder: {
          line15: { over: 0, under: 0 },
          line25: { over: 0, under: 0 },
          line35: { over: 0, under: 0 },
        },
        btts: { yes: 0, no: 0 },
        topCorrectScores: [],
        scoreMatrix: emptyMatrix,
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

  const model = trainedModel ?? trainFootballModel(priorMatches);
  const vec = snapshotToVector(snap);

  // Expected goals (anchored safely within realistic football bounds)
  const rawLamH = model.homeGoalsRidge.predict(vec);
  const rawLamA = model.awayGoalsRidge.predict(vec);
  const baselineLamH = (snap.homeAttack + snap.awayDefense) / 2 * 1.08;
  const baselineLamA = (snap.awayAttack + snap.homeDefense) / 2 * 0.94;

  const expectedHomeGoals = Number(clamp(0.55 * rawLamH + 0.45 * baselineLamH, 0.45, 3.45).toFixed(2));
  const expectedAwayGoals = Number(clamp(0.55 * rawLamA + 0.45 * baselineLamA, 0.35, 3.15).toFixed(2));

  // Build 7x7 Poisson + Dixon-Coles score matrix (0..6 goals)
  const maxG = 6;
  const matrix: number[][] = [];
  let matrixSum = 0;
  for (let h = 0; h <= maxG; h++) {
    const row: number[] = [];
    for (let a = 0; a <= maxG; a++) {
      const p =
        poissonPmf(h, expectedHomeGoals) *
        poissonPmf(a, expectedAwayGoals) *
        Math.max(0.05, dixonColesTau(h, a, expectedHomeGoals, expectedAwayGoals));
      row.push(p);
      matrixSum += p;
    }
    matrix.push(row);
  }

  let poisHome = 0;
  let poisDraw = 0;
  let poisAway = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsYes = 0;

  const scoreCandidates: Array<{ home: number; away: number; probability: number }> = [];

  for (let h = 0; h <= maxG; h++) {
    for (let a = 0; a <= maxG; a++) {
      const p = matrix[h][a] / matrixSum;
      matrix[h][a] = Number(p.toFixed(4));
      scoreCandidates.push({ home: h, away: a, probability: Number(p.toFixed(4)) });

      if (h > a) poisHome += p;
      else if (h === a) poisDraw += p;
      else poisAway += p;

      const tot = h + a;
      if (tot >= 2) over15 += p;
      if (tot >= 3) over25 += p;
      if (tot >= 4) over35 += p;
      if (h >= 1 && a >= 1) bttsYes += p;
    }
  }

  // Blend Poisson 1X2 with Logistic regression probabilities + apply Platt temperature calibration
  const logH = model.homeWinLogit.predictProb(vec);
  const logA = model.awayWinLogit.predictProb(vec);
  const rawHome = applyTemperatureScaling(0.55 * poisHome + 0.45 * logH, model.temperature);
  const rawAway = applyTemperatureScaling(0.55 * poisAway + 0.45 * logA, model.temperature);
  const rawDraw = clamp(poisDraw, 0.14, 0.36);

  const sum1x2 = rawHome + rawDraw + rawAway;
  const homeWinProb = Number((rawHome / sum1x2).toFixed(4));
  const drawProb = Number((rawDraw / sum1x2).toFixed(4));
  const awayWinProb = Number(Math.max(0.02, 1 - homeWinProb - drawProb).toFixed(4));

  scoreCandidates.sort((a, b) => b.probability - a.probability);

  const markets: FootballMarkets = {
    homeWinProb,
    drawProb,
    awayWinProb,
    expectedHomeGoals,
    expectedAwayGoals,
    overUnder: {
      line15: { over: Number(over15.toFixed(4)), under: Number((1 - over15).toFixed(4)) },
      line25: { over: Number(over25.toFixed(4)), under: Number((1 - over25).toFixed(4)) },
      line35: { over: Number(over35.toFixed(4)), under: Number((1 - over35).toFixed(4)) },
    },
    btts: {
      yes: Number(bttsYes.toFixed(4)),
      no: Number((1 - bttsYes).toFixed(4)),
    },
    topCorrectScores: scoreCandidates.slice(0, 8),
    scoreMatrix: matrix,
  };

  // Explainability via standardized feature contributions
  const zVec = model.homeWinLogit.standardize(vec);
  const contributions: FeatureContribution[] = [
    {
      feature: 'eloDiff',
      label: 'Point-in-Time Elo Gap',
      value: `${snap.eloDiff >= 0 ? '+' : ''}${Math.round(snap.eloDiff)} Elo`,
      impact: Number(((model.homeWinLogit.weights[0] || 0.35) * zVec[0]).toFixed(3)),
      direction: snap.eloDiff > 15 ? 'home' : snap.eloDiff < -15 ? 'away' : 'neutral',
      description: `${targetMatch.homeName} (${Math.round(snap.homeElo)}) vs ${targetMatch.awayName} (${Math.round(snap.awayElo)})`,
    },
    {
      feature: 'formDiff',
      label: 'Recent Form Delta',
      value: `${Math.round(snap.homeForm * 100)}% vs ${Math.round(snap.awayForm * 100)}%`,
      impact: Number(((model.homeWinLogit.weights[1] || 0.2) * zVec[1]).toFixed(3)),
      direction: snap.formDiff > 0.06 ? 'home' : snap.formDiff < -0.06 ? 'away' : 'neutral',
      description: 'Exponentially weighted win/draw rate over prior matches',
    },
    {
      feature: 'attackEdgeH',
      label: 'Attack vs Defense Matchup',
      value: `${snap.homeAttack.toFixed(2)} vs ${snap.awayDefense.toFixed(2)} xG/g`,
      impact: Number(((model.homeWinLogit.weights[2] || 0.2) * zVec[2]).toFixed(3)),
      direction: snap.attackVsDefenseHome > 0.15 ? 'home' : snap.attackVsDefenseHome < -0.15 ? 'away' : 'neutral',
      description: `${targetMatch.homeName} attacking output vs ${targetMatch.awayName} defensive concession`,
    },
    {
      feature: 'attackEdgeA',
      label: 'Defensive Resistance',
      value: `${snap.awayAttack.toFixed(2)} vs ${snap.homeDefense.toFixed(2)} xG/g`,
      impact: Number(((model.homeWinLogit.weights[3] || -0.2) * zVec[3]).toFixed(3)),
      direction: snap.attackVsDefenseAway < -0.1 ? 'home' : snap.attackVsDefenseAway > 0.15 ? 'away' : 'neutral',
      description: `${targetMatch.awayName} attacking output vs ${targetMatch.homeName} defensive baseline`,
    },
    {
      feature: 'restDiff',
      label: 'Rest Recovery Differential',
      value: `${snap.homeRestDays}d vs ${snap.awayRestDays}d`,
      impact: Number(((model.homeWinLogit.weights[4] || 0.08) * zVec[4]).toFixed(3)),
      direction: snap.restDiff > 0 ? 'home' : snap.restDiff < 0 ? 'away' : 'neutral',
      description: 'Days between previous match and kickoff',
    },
    {
      feature: 'h2hDiff',
      label: 'Head-to-Head History',
      value: snap.h2hMeetings > 0 ? `${snap.h2hMeetings} prior meetings` : 'No prior meetings',
      impact: Number(((model.homeWinLogit.weights[5] || 0.08) * zVec[5]).toFixed(3)),
      direction: snap.h2hDiff > 0.1 ? 'home' : snap.h2hDiff < -0.1 ? 'away' : 'neutral',
      description: 'Historical direct matchup win differential before match date',
    },
  ];

  const missingPenalty = (100 - snap.completenessPct) * 0.002;
  const maxProb = Math.max(homeWinProb, drawProb, awayWinProb);
  const confidenceScore = Number(clamp(maxProb - missingPenalty, 0.34, 0.94).toFixed(4));

  const sortedDrivers = [...contributions].sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  const topDriver = sortedDrivers[0];
  const favName =
    homeWinProb >= awayWinProb && homeWinProb >= drawProb
      ? targetMatch.homeName
      : awayWinProb >= homeWinProb && awayWinProb >= drawProb
        ? targetMatch.awayName
        : 'Draw';

  const dataStatus =
    snap.homePriorMatches < 2 || snap.awayPriorMatches < 2 || snap.imputedFields.length > 0
      ? 'limited'
      : 'ready';

  const explainability: ExplainabilityReport = {
    baselineProb: 0.44,
    contributions,
    summary: `Model projects ${favName} (${Math.round(maxProb * 100)}%) with expected goals ${expectedHomeGoals}–${expectedAwayGoals}. Primary quantitative driver: ${topDriver.label} (${topDriver.value}).`,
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
    outcome = evaluateFootballOutcome(markets, targetMatch.homeScore, targetMatch.awayScore);
  }

  return {
    id: `pred_${targetMatch.id}`,
    matchId: targetMatch.id,
    sport: 'football',
    modelVersion: FOOTBALL_MODEL_VERSION,
    generatedAt: new Date().toISOString(),
    dataSource: targetMatch.dataSource,
    confidenceScore,
    calibrationApplied: true,
    markets,
    explainability,
    outcome,
  };
}

export function evaluateFootballOutcome(
  markets: FootballMarkets,
  homeGoals: number,
  awayGoals: number
): PredictionOutcomeEval {
  const actualWinner: 'home' | 'away' | 'draw' =
    homeGoals > awayGoals ? 'home' : homeGoals < awayGoals ? 'away' : 'draw';

  const predictedWinner: 'home' | 'away' | 'draw' =
    markets.homeWinProb >= markets.drawProb && markets.homeWinProb >= markets.awayWinProb
      ? 'home'
      : markets.awayWinProb >= markets.homeWinProb && markets.awayWinProb >= markets.drawProb
        ? 'away'
        : 'draw';

  const yH = actualWinner === 'home' ? 1 : 0;
  const yD = actualWinner === 'draw' ? 1 : 0;
  const yA = actualWinner === 'away' ? 1 : 0;

  // Multi-class Brier score
  const brierScore = Number(
    ((markets.homeWinProb - yH) ** 2 + (markets.drawProb - yD) ** 2 + (markets.awayWinProb - yA) ** 2).toFixed(4)
  );
  const pActual =
    actualWinner === 'home' ? markets.homeWinProb : actualWinner === 'draw' ? markets.drawProb : markets.awayWinProb;
  const logLoss = Number((-Math.log(clamp(pActual, 1e-6, 1))).toFixed(4));

  const totalGoals = homeGoals + awayGoals;
  const bothScored = homeGoals > 0 && awayGoals > 0;
  const topScore = markets.topCorrectScores[0];

  return {
    actualWinner,
    predictedWinner,
    isCorrect: actualWinner === predictedWinner,
    brierScore,
    logLoss,
    marketHits: {
      result1X2: actualWinner === predictedWinner,
      overUnder25: (markets.overUnder.line25.over >= 0.5) === (totalGoals >= 3),
      btts: (markets.btts.yes >= 0.5) === bothScored,
      topCorrectScore: topScore ? topScore.home === homeGoals && topScore.away === awayGoals : false,
    },
  };
}
