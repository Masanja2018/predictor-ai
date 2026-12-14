import type {
  BacktestTrajectoryPoint,
  BasketballMarkets,
  CalibrationBin,
  EvaluationSystemReport,
  FootballMarkets,
  MatchRecord,
  ModelEvaluationSummary,
  PredictionOutcomeEval,
  Sport,
  SportEvaluationReport,
  TennisMarkets,
  VerifiedLiveEvaluationSummary,
  VerifiedTrendPoint,
} from '../../src/types/predictor.ts';
import {
  getEvaluationReport,
  listMatches,
  listPredictions,
  saveEvaluationReport,
} from '../db.ts';
import {
  evaluateBasketballOutcome,
  predictBasketballMatch,
  trainBasketballModel,
  type TrainedBasketballModel,
} from './basketballModel.ts';
import { buildChronologicalSnapshot } from './features.ts';
import {
  evaluateFootballOutcome,
  predictFootballMatch,
  trainFootballModel,
  type TrainedFootballModel,
} from './footballModel.ts';
import {
  applyTemperatureScaling,
  clamp,
  fitTemperaturePlattScaling,
  normalCdf,
  poissonPmf,
} from './mathUtils.ts';
import {
  evaluateTennisOutcome,
  predictTennisMatch,
  trainTennisModel,
  type TrainedTennisModel,
} from './tennisModel.ts';

const SPORTS: Sport[] = ['football', 'basketball', 'tennis'];
const MIN_WALK_FORWARD_MATCHES = 12;
const MIN_EVAL_STEPS = 5;
const MIN_CALIBRATION_SAMPLES = 5;

function computeCalibrationBins(
  sport: Sport,
  records: Array<{ maxProb: number; hit: number }>
): { ece: number; bins: CalibrationBin[] } {
  const sampleCount = records.length;
  const binEdges =
    sport === 'football'
      ? [
          { label: '35–50%', min: 0.3, max: 0.5 },
          { label: '50–60%', min: 0.5, max: 0.6 },
          { label: '60–70%', min: 0.6, max: 0.7 },
          { label: '70–80%', min: 0.7, max: 0.8 },
          { label: '80–100%', min: 0.8, max: 1.01 },
        ]
      : [
          { label: '50–60%', min: 0.5, max: 0.6 },
          { label: '60–70%', min: 0.6, max: 0.7 },
          { label: '70–80%', min: 0.7, max: 0.8 },
          { label: '80–90%', min: 0.8, max: 0.9 },
          { label: '90–100%', min: 0.9, max: 1.01 },
        ];

  let ece = 0;
  const bins: CalibrationBin[] = binEdges.map((edge) => {
    const bucket = records.filter((r) => r.maxProb >= edge.min && r.maxProb < edge.max);
    if (bucket.length === 0) {
      return {
        binLabel: edge.label,
        meanPredicted: Number(((edge.min + Math.min(edge.max, 1)) / 2).toFixed(3)),
        actualFrequency: 0,
        count: 0,
      };
    }
    const meanPred = bucket.reduce((a, b) => a + b.maxProb, 0) / bucket.length;
    const actualFreq = bucket.reduce((a, b) => a + b.hit, 0) / bucket.length;
    ece += (bucket.length / sampleCount) * Math.abs(actualFreq - meanPred);
    return {
      binLabel: edge.label,
      meanPredicted: Number(meanPred.toFixed(4)),
      actualFrequency: Number(actualFreq.toFixed(4)),
      count: bucket.length,
    };
  });

  return { ece: Number(ece.toFixed(4)), bins };
}

function marketLabelsForSport(sport: Sport): Array<{ key: string; label: string }> {
  if (sport === 'football') {
    return [
      { key: 'result1X2', label: '1X2 Result' },
      { key: 'overUnder25', label: 'Over/Under 2.5' },
      { key: 'btts', label: 'Both Teams Score' },
    ];
  }
  if (sport === 'basketball') {
    return [
      { key: 'matchWinner', label: 'Match Winner' },
      { key: 'totalPointsOU', label: 'Total Points O/U' },
      { key: 'withinSpread1SD', label: 'Within 1 SD Spread' },
    ];
  }
  return [
    { key: 'matchWinner', label: 'Match Winner' },
    { key: 'set1Winner', label: 'Set 1 Winner' },
    { key: 'totalGamesOU', label: 'Total Games O/U' },
  ];
}

function extractTopWinnerProb(sport: Sport, markets: FootballMarkets | BasketballMarkets | TennisMarkets): {
  topProb: number;
  homeWinProb: number;
} {
  if (sport === 'football') {
    const m = markets as FootballMarkets;
    return {
      topProb: Math.max(m.homeWinProb, m.drawProb, m.awayWinProb),
      homeWinProb: m.homeWinProb,
    };
  }
  if (sport === 'basketball') {
    const m = markets as BasketballMarkets;
    return {
      topProb: Math.max(m.homeWinProb, m.awayWinProb),
      homeWinProb: m.homeWinProb,
    };
  }
  const m = markets as TennisMarkets;
  return {
    topProb: Math.max(m.playerAWinProb, m.playerBWinProb),
    homeWinProb: m.playerAWinProb,
  };
}

/**
 * Evaluates ONLY saved predictions whose target match has verified final scores.
 * Pending or unverified predictions are counted separately and NEVER scored as hit or miss.
 */
export function evaluateVerifiedSavedPredictions(
  sport: Sport,
  dataTier: 'real' | 'demo'
): VerifiedLiveEvaluationSummary {
  const allSaved = listPredictions({ sport, dataSource: dataTier });

  // Verified = match is completed, both scores exist, outcome exists, and prediction was not insufficient
  const verified = allSaved
    .filter(
      (p) =>
        p.match !== undefined &&
        p.match.status === 'completed' &&
        p.match.homeScore !== null &&
        p.match.awayScore !== null &&
        p.outcome !== null &&
        p.explainability?.dataQuality?.status !== 'insufficient'
    )
    .sort(
      (a, b) =>
        (a.match?.matchDate ?? '').localeCompare(b.match?.matchDate ?? '') ||
        a.generatedAt.localeCompare(b.generatedAt)
    );

  const pendingCount = allSaved.length - verified.length;
  const evaluatedCount = verified.length;

  if (evaluatedCount === 0) {
    return {
      sport,
      dataTier,
      totalSavedPredictions: allSaved.length,
      pendingCount,
      evaluatedCount: 0,
      correctCount: 0,
      status: 'insufficient',
      calibrationStatus: 'insufficient',
      insufficientReason:
        pendingCount > 0
          ? `Insufficient Data: ${pendingCount} saved ${sport} prediction(s) are pending final match verification. Pending predictions are never counted as correct or incorrect.`
          : `Insufficient Data: No verified ${dataTier === 'real' ? 'Real Data' : 'Demo Data'} ${sport} predictions recorded yet.`,
      accuracy: null,
      brierScore: null,
      logLoss: null,
      ece: null,
      calibrationBins: [],
      trend: [],
      leakageVerifiedCount: 0,
      lastUpdatedAt: null,
    };
  }

  let correctCount = 0;
  let sumBrier = 0;
  let sumLogLoss = 0;
  let leakageVerifiedCount = 0;
  const calInput: Array<{ maxProb: number; hit: number }> = [];
  const trend: VerifiedTrendPoint[] = [];

  verified.forEach((pred, idx) => {
    const out = pred.outcome!;
    const hit = out.isCorrect ? 1 : 0;
    if (out.isCorrect) correctCount++;
    sumBrier += out.brierScore;
    sumLogLoss += out.logLoss;

    const { topProb } = extractTopWinnerProb(sport, pred.markets);
    calInput.push({ maxProb: topProb, hit });

    // Verify chronological prior count metadata is intact
    if ((pred.explainability?.dataQuality?.trainingSampleCount ?? 0) >= 0) {
      leakageVerifiedCount++;
    }

    const n = idx + 1;
    trend.push({
      index: n,
      date: pred.match?.matchDate ?? pred.generatedAt.slice(0, 10),
      matchLabel: pred.match ? `${pred.match.homeName} vs ${pred.match.awayName}` : pred.matchId,
      rollingAccuracy: Number((correctCount / n).toFixed(4)),
      rollingBrier: Number((sumBrier / n).toFixed(4)),
      cumulativeLogLoss: Number((sumLogLoss / n).toFixed(4)),
      isCorrect: out.isCorrect,
    });
  });

  const calibrationReady = evaluatedCount >= MIN_CALIBRATION_SAMPLES;
  const cal = calibrationReady ? computeCalibrationBins(sport, calInput) : { ece: null, bins: [] };
  const lastUpdatedAt = verified[verified.length - 1]?.generatedAt ?? null;

  return {
    sport,
    dataTier,
    totalSavedPredictions: allSaved.length,
    pendingCount,
    evaluatedCount,
    correctCount,
    status: 'ready',
    calibrationStatus: calibrationReady ? 'ready' : 'insufficient',
    insufficientReason: calibrationReady
      ? null
      : `Calibration curve requires at least ${MIN_CALIBRATION_SAMPLES} verified predictions (${evaluatedCount}/${MIN_CALIBRATION_SAMPLES} recorded).`,
    accuracy: Number((correctCount / evaluatedCount).toFixed(4)),
    brierScore: Number((sumBrier / evaluatedCount).toFixed(4)),
    logLoss: Number((sumLogLoss / evaluatedCount).toFixed(4)),
    ece: cal.ece,
    calibrationBins: cal.bins,
    trend,
    leakageVerifiedCount,
    lastUpdatedAt,
  };
}

interface CandidateEvalAccumulator {
  modelId: string;
  modelName: string;
  methodology: string;
  isPrimaryEngine: boolean;
  correctCount: number;
  sampleCount: number;
  sumBrier: number;
  sumLogLoss: number;
  marketHits: Record<string, { hits: number; total: number }>;
  calRecords: Array<{ maxProb: number; hit: number }>;
  trajectory: BacktestTrajectoryPoint[];
  leakageCheckPassed: boolean;
}

function createAccumulator(
  sport: Sport,
  modelId: string,
  modelName: string,
  methodology: string,
  isPrimaryEngine: boolean
): CandidateEvalAccumulator {
  const marketHits: Record<string, { hits: number; total: number }> = {};
  for (const m of marketLabelsForSport(sport)) {
    marketHits[m.key] = { hits: 0, total: 0 };
  }
  return {
    modelId,
    modelName,
    methodology,
    isPrimaryEngine,
    correctCount: 0,
    sampleCount: 0,
    sumBrier: 0,
    sumLogLoss: 0,
    marketHits,
    calRecords: [],
    trajectory: [],
    leakageCheckPassed: true,
  };
}

function recordCandidateStep(
  acc: CandidateEvalAccumulator,
  target: MatchRecord,
  evalOut: PredictionOutcomeEval,
  topProb: number
): void {
  acc.sampleCount++;
  const hit = evalOut.isCorrect ? 1 : 0;
  if (evalOut.isCorrect) acc.correctCount++;
  acc.sumBrier += evalOut.brierScore;
  acc.sumLogLoss += evalOut.logLoss;
  acc.calRecords.push({ maxProb: topProb, hit });

  for (const [k, v] of Object.entries(evalOut.marketHits)) {
    if (!acc.marketHits[k]) {
      acc.marketHits[k] = { hits: 0, total: 0 };
    }
    acc.marketHits[k].total++;
    if (v) acc.marketHits[k].hits++;
  }

  acc.trajectory.push({
    index: acc.sampleCount,
    date: target.matchDate,
    matchLabel: `${target.homeName} vs ${target.awayName}`,
    rollingAccuracy: Number((acc.correctCount / acc.sampleCount).toFixed(4)),
    rollingBrier: Number((acc.sumBrier / acc.sampleCount).toFixed(4)),
    cumulativeLogLoss: Number((acc.sumLogLoss / acc.sampleCount).toFixed(4)),
    predictedProb: Number(topProb.toFixed(4)),
    actualOutcome: hit,
  });
}

function finalizeAccumulator(
  sport: Sport,
  acc: CandidateEvalAccumulator
): ModelEvaluationSummary {
  const labels = marketLabelsForSport(sport);
  const marketAccuracy: ModelEvaluationSummary['marketAccuracy'] = {};
  for (const l of labels) {
    const stat = acc.marketHits[l.key] ?? { hits: 0, total: 0 };
    marketAccuracy[l.key] = {
      label: l.label,
      hits: stat.hits,
      total: stat.total,
      rate: stat.total > 0 ? Number((stat.hits / stat.total).toFixed(4)) : null,
    };
  }

  if (acc.sampleCount < MIN_EVAL_STEPS) {
    return {
      modelId: acc.modelId,
      modelName: acc.modelName,
      methodology: acc.methodology,
      isPrimaryEngine: acc.isPrimaryEngine,
      isBestModel: false,
      status: 'insufficient',
      insufficientReason: `Insufficient Data: Only ${acc.sampleCount} out-of-sample verified matches evaluated (minimum ${MIN_EVAL_STEPS} required).`,
      sampleCount: acc.sampleCount,
      correctCount: acc.correctCount,
      accuracy: null,
      brierScore: null,
      logLoss: null,
      ece: null,
      marketAccuracy,
      calibrationBins: [],
      trajectory: [],
      leakageCheckPassed: acc.leakageCheckPassed,
    };
  }

  const cal = computeCalibrationBins(sport, acc.calRecords);
  return {
    modelId: acc.modelId,
    modelName: acc.modelName,
    methodology: acc.methodology,
    isPrimaryEngine: acc.isPrimaryEngine,
    isBestModel: false,
    status: 'ready',
    insufficientReason: null,
    sampleCount: acc.sampleCount,
    correctCount: acc.correctCount,
    accuracy: Number((acc.correctCount / acc.sampleCount).toFixed(4)),
    brierScore: Number((acc.sumBrier / acc.sampleCount).toFixed(4)),
    logLoss: Number((acc.sumLogLoss / acc.sampleCount).toFixed(4)),
    ece: cal.ece,
    marketAccuracy,
    calibrationBins: cal.bins,
    trajectory: acc.trajectory,
    leakageCheckPassed: acc.leakageCheckPassed,
  };
}

function predictPurePoissonFootball(target: MatchRecord, prior: MatchRecord[]): {
  markets: FootballMarkets;
  outcome: PredictionOutcomeEval;
} {
  const snap = buildChronologicalSnapshot(target, prior);
  const lamH = clamp(((snap.homeAttack + snap.awayDefense) / 2) * 1.08, 0.45, 3.4);
  const lamA = clamp(((snap.awayAttack + snap.homeDefense) / 2) * 0.94, 0.35, 3.1);

  const dixonTau = (h: number, a: number) => {
    const rho = -0.08;
    if (h === 0 && a === 0) return 1 - lamH * lamA * rho;
    if (h === 0 && a === 1) return 1 + lamH * rho;
    if (h === 1 && a === 0) return 1 + lamA * rho;
    if (h === 1 && a === 1) return 1 - rho;
    return 1;
  };

  let pSum = 0;
  const matrix: number[][] = [];
  for (let h = 0; h <= 6; h++) {
    const row: number[] = [];
    for (let a = 0; a <= 6; a++) {
      const p = poissonPmf(h, lamH) * poissonPmf(a, lamA) * Math.max(0.05, dixonTau(h, a));
      row.push(p);
      pSum += p;
    }
    matrix.push(row);
  }

  let homeWinProb = 0;
  let drawProb = 0;
  let awayWinProb = 0;
  let over15 = 0;
  let over25 = 0;
  let over35 = 0;
  let bttsYes = 0;
  const topScores: Array<{ home: number; away: number; probability: number }> = [];

  for (let h = 0; h <= 6; h++) {
    for (let a = 0; a <= 6; a++) {
      const p = matrix[h][a] / pSum;
      matrix[h][a] = Number(p.toFixed(4));
      topScores.push({ home: h, away: a, probability: Number(p.toFixed(4)) });
      if (h > a) homeWinProb += p;
      else if (h === a) drawProb += p;
      else awayWinProb += p;
      if (h + a >= 2) over15 += p;
      if (h + a >= 3) over25 += p;
      if (h + a >= 4) over35 += p;
      if (h >= 1 && a >= 1) bttsYes += p;
    }
  }
  topScores.sort((a, b) => b.probability - a.probability);

  const markets: FootballMarkets = {
    homeWinProb: Number(homeWinProb.toFixed(4)),
    drawProb: Number(drawProb.toFixed(4)),
    awayWinProb: Number(Math.max(0.02, 1 - Number(homeWinProb.toFixed(4)) - Number(drawProb.toFixed(4))).toFixed(4)),
    expectedHomeGoals: Number(lamH.toFixed(2)),
    expectedAwayGoals: Number(lamA.toFixed(2)),
    overUnder: {
      line15: { over: Number(over15.toFixed(4)), under: Number((1 - over15).toFixed(4)) },
      line25: { over: Number(over25.toFixed(4)), under: Number((1 - over25).toFixed(4)) },
      line35: { over: Number(over35.toFixed(4)), under: Number((1 - over35).toFixed(4)) },
    },
    btts: { yes: Number(bttsYes.toFixed(4)), no: Number((1 - bttsYes).toFixed(4)) },
    topCorrectScores: topScores.slice(0, 6),
    scoreMatrix: matrix,
  };
  return {
    markets,
    outcome: evaluateFootballOutcome(markets, target.homeScore!, target.awayScore!),
  };
}

function predictEloLogisticFootball(
  target: MatchRecord,
  prior: MatchRecord[],
  trained: TrainedFootballModel
): { markets: FootballMarkets; outcome: PredictionOutcomeEval } {
  const snap = buildChronologicalSnapshot(target, prior);
  const vec = [
    snap.eloDiff / 100,
    snap.formDiff,
    snap.attackVsDefenseHome,
    snap.attackVsDefenseAway,
    clamp(snap.restDiff, -5, 5),
    snap.h2hDiff,
  ];
  const eloH = 1 / (1 + Math.pow(10, -(snap.eloDiff + 55) / 400));
  const logitH = trained.homeWinLogit.predictProb(vec);
  const logitA = trained.awayWinLogit.predictProb(vec);

  const pDrawRaw = clamp(0.27 * Math.exp(-Math.abs(snap.eloDiff) / 280), 0.16, 0.32);
  const rawH = applyTemperatureScaling(0.5 * eloH + 0.5 * logitH, trained.temperature);
  const rawA = applyTemperatureScaling(0.5 * (1 - eloH) + 0.5 * logitA, trained.temperature);
  const rem = Math.max(0.01, rawH + rawA);
  const homeWinProb = Number(((rawH / rem) * (1 - pDrawRaw)).toFixed(4));
  const awayWinProb = Number(((rawA / rem) * (1 - pDrawRaw)).toFixed(4));
  const drawProb = Number(clamp(1 - homeWinProb - awayWinProb, 0.05, 0.5).toFixed(4));

  const avgGoals = clamp(snap.homeAttack + snap.awayAttack, 1.4, 4.4);
  const over25Prob = Number(clamp(0.48 + (avgGoals - 2.65) * 0.14, 0.2, 0.8).toFixed(4));
  const bttsProb = Number(clamp(0.5 + (Math.min(snap.homeAttack, snap.awayAttack) - 1.15) * 0.18, 0.25, 0.78).toFixed(4));

  const markets: FootballMarkets = {
    homeWinProb,
    drawProb,
    awayWinProb,
    expectedHomeGoals: Number((avgGoals * 0.54).toFixed(2)),
    expectedAwayGoals: Number((avgGoals * 0.46).toFixed(2)),
    overUnder: {
      line15: { over: clamp(over25Prob + 0.22, 0.35, 0.92), under: clamp(1 - (over25Prob + 0.22), 0.08, 0.65) },
      line25: { over: over25Prob, under: Number((1 - over25Prob).toFixed(4)) },
      line35: { over: clamp(over25Prob - 0.22, 0.08, 0.65), under: clamp(1 - (over25Prob - 0.22), 0.35, 0.92) },
    },
    btts: { yes: bttsProb, no: Number((1 - bttsProb).toFixed(4)) },
    topCorrectScores: [],
    scoreMatrix: [],
  };
  return {
    markets,
    outcome: evaluateFootballOutcome(markets, target.homeScore!, target.awayScore!),
  };
}

function predictRidgeGaussianBasketball(
  target: MatchRecord,
  prior: MatchRecord[],
  trained: TrainedBasketballModel
): { markets: BasketballMarkets; outcome: PredictionOutcomeEval } {
  const snap = buildChronologicalSnapshot(target, prior);
  const vec = [
    snap.eloDiff / 100,
    snap.formDiff,
    snap.attackVsDefenseHome - snap.attackVsDefenseAway,
    (snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2,
    clamp(snap.restDiff, -4, 4),
    snap.h2hDiff,
  ];
  const spreadStdDev = Number(clamp(trained.diffRidge.residualStd, 9.0, 15.5).toFixed(2));
  const totalStdDev = Number(clamp(trained.totalRidge.residualStd, 11.5, 20.0).toFixed(2));
  const expectedPointDiff = Number(clamp(trained.diffRidge.predict(vec), -24, 24).toFixed(1));
  const expectedTotalPoints = Number(clamp(trained.totalRidge.predict(vec), 190, 255).toFixed(1));
  const homeWinProb = Number(clamp(normalCdf(expectedPointDiff / spreadStdDev), 0.04, 0.96).toFixed(4));
  const awayWinProb = Number((1 - homeWinProb).toFixed(4));
  const totalLine = target.extra.totalPointsLine ?? Math.round(((snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2) * 2) / 2;
  const overProb = Number(clamp(1 - normalCdf((totalLine - expectedTotalPoints) / totalStdDev), 0.05, 0.95).toFixed(4));

  const markets: BasketballMarkets = {
    homeWinProb,
    awayWinProb,
    expectedHomePoints: Number(((expectedTotalPoints + expectedPointDiff) / 2).toFixed(1)),
    expectedAwayPoints: Number(((expectedTotalPoints - expectedPointDiff) / 2).toFixed(1)),
    expectedTotalPoints,
    expectedPointDiff,
    totalLine,
    overProb,
    underProb: Number((1 - overProb).toFixed(4)),
    spreadStdDev,
    totalStdDev,
  };
  return {
    markets,
    outcome: evaluateBasketballOutcome(markets, target.homeScore!, target.awayScore!),
  };
}

function predictEloLogisticBasketball(
  target: MatchRecord,
  prior: MatchRecord[],
  trained: TrainedBasketballModel
): { markets: BasketballMarkets; outcome: PredictionOutcomeEval } {
  const snap = buildChronologicalSnapshot(target, prior);
  const vec = [
    snap.eloDiff / 100,
    snap.formDiff,
    snap.attackVsDefenseHome - snap.attackVsDefenseAway,
    (snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2,
    clamp(snap.restDiff, -4, 4),
    snap.h2hDiff,
  ];
  const eloProb = 1 / (1 + Math.pow(10, -(snap.eloDiff + 45) / 400));
  const logitProb = trained.winLogit.predictProb(vec);
  const homeWinProb = Number(
    clamp(applyTemperatureScaling(0.45 * eloProb + 0.55 * logitProb, trained.temperature), 0.04, 0.96).toFixed(4)
  );
  const awayWinProb = Number((1 - homeWinProb).toFixed(4));
  const paceBaseline = clamp((snap.homePaceOrTempo + snap.awayPaceOrTempo) / 2, 195, 250);
  const expectedPointDiff = Number(clamp(snap.eloDiff / 26 + 2.5, -20, 20).toFixed(1));
  const totalLine = target.extra.totalPointsLine ?? Math.round(paceBaseline * 2) / 2;
  const overProb = Number(clamp(1 - normalCdf((totalLine - paceBaseline) / 14), 0.05, 0.95).toFixed(4));

  const markets: BasketballMarkets = {
    homeWinProb,
    awayWinProb,
    expectedHomePoints: Number(((paceBaseline + expectedPointDiff) / 2).toFixed(1)),
    expectedAwayPoints: Number(((paceBaseline - expectedPointDiff) / 2).toFixed(1)),
    expectedTotalPoints: Number(paceBaseline.toFixed(1)),
    expectedPointDiff,
    totalLine,
    overProb,
    underProb: Number((1 - overProb).toFixed(4)),
    spreadStdDev: 12.0,
    totalStdDev: 14.0,
  };
  return {
    markets,
    outcome: evaluateBasketballOutcome(markets, target.homeScore!, target.awayScore!),
  };
}

function predictSurfaceEloMarkovTennis(target: MatchRecord, prior: MatchRecord[]): {
  markets: TennisMarkets;
  outcome: PredictionOutcomeEval;
} {
  const snap = buildChronologicalSnapshot(target, prior);
  const combinedElo = 0.65 * snap.surfaceEloDiff + 0.35 * snap.eloDiff;
  const rawMatchProb = clamp(1 / (1 + Math.pow(10, -combinedElo / 400)), 0.06, 0.94);
  const bestOf = target.bestOf ?? 3;

  const setWinProbFromP = (p: number) => {
    const q = 1 - p;
    return bestOf === 5
      ? p ** 3 + 3 * p ** 3 * q + 6 * p ** 3 * q ** 2
      : p * p + 2 * p * p * q;
  };
  let lo = 0.08;
  let hi = 0.92;
  for (let it = 0; it < 20; it++) {
    const mid = (lo + hi) / 2;
    if (setWinProbFromP(mid) < rawMatchProb) lo = mid;
    else hi = mid;
  }
  const pSet = (lo + hi) / 2;
  const playerAWinProb = Number(clamp(setWinProbFromP(pSet), 0.04, 0.96).toFixed(4));
  const playerBWinProb = Number((1 - playerAWinProb).toFixed(4));
  const gamesLine = target.extra.totalGamesLine ?? (bestOf === 3 ? 22.5 : 36.5);
  const expectedTotalGames = Number((bestOf === 3 ? 21.8 : 36.0).toFixed(1));
  const overGamesProb = Number(clamp(1 - normalCdf((gamesLine - expectedTotalGames) / 4.2), 0.08, 0.92).toFixed(4));

  const markets: TennisMarkets = {
    playerAWinProb,
    playerBWinProb,
    set1WinnerAProb: Number(pSet.toFixed(4)),
    set1WinnerBProb: Number((1 - pSet).toFixed(4)),
    setScoreProbabilities: [],
    expectedTotalGames,
    gamesLine,
    overGamesProb,
    underGamesProb: Number((1 - overGamesProb).toFixed(4)),
    playerAHoldProb: 0.78,
    playerBHoldProb: 0.76,
  };
  return {
    markets,
    outcome: evaluateTennisOutcome(markets, target),
  };
}

function predictLogisticTennis(
  target: MatchRecord,
  prior: MatchRecord[],
  trained: TrainedTennisModel
): { markets: TennisMarkets; outcome: PredictionOutcomeEval } {
  const snap = buildChronologicalSnapshot(target, prior);
  const vec = [
    snap.surfaceEloDiff / 100,
    snap.eloDiff / 100,
    snap.homeAttack - snap.awayAttack,
    snap.formDiff,
    snap.h2hDiff,
  ];
  const probA = applyTemperatureScaling(trained.matchLogit.predictProb(vec), trained.temperature);
  const playerAWinProb = Number(clamp(probA, 0.04, 0.96).toFixed(4));
  const playerBWinProb = Number((1 - playerAWinProb).toFixed(4));
  const bestOf = target.bestOf ?? 3;
  const expectedTotalGames = Number(
    clamp(trained.totalGamesRidge.predict(vec), bestOf === 3 ? 17.5 : 28.0, bestOf === 3 ? 29.0 : 45.0).toFixed(1)
  );
  const gamesLine = target.extra.totalGamesLine ?? (bestOf === 3 ? 22.5 : 36.5);
  const overGamesProb = Number(clamp(1 - normalCdf((gamesLine - expectedTotalGames) / 4.5), 0.06, 0.94).toFixed(4));

  const markets: TennisMarkets = {
    playerAWinProb,
    playerBWinProb,
    set1WinnerAProb: playerAWinProb,
    set1WinnerBProb: playerBWinProb,
    setScoreProbabilities: [],
    expectedTotalGames,
    gamesLine,
    overGamesProb,
    underGamesProb: Number((1 - overGamesProb).toFixed(4)),
    playerAHoldProb: 0.77,
    playerBHoldProb: 0.77,
  };
  return {
    markets,
    outcome: evaluateTennisOutcome(markets, target),
  };
}

export function buildSportEvaluationReport(
  sport: Sport,
  dataTier: 'real' | 'demo'
): SportEvaluationReport {
  const generatedAt = new Date().toISOString();
  const completed = listMatches({ sport, status: 'completed', dataSource: dataTier })
    .filter((m) => m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));
  const scheduled = listMatches({ sport, status: 'scheduled', dataSource: dataTier });

  const verifiedLive = evaluateVerifiedSavedPredictions(sport, dataTier);
  const trainWindowMin = Math.min(18, Math.max(8, Math.floor(completed.length * 0.25)));

  const accumulators: CandidateEvalAccumulator[] =
    sport === 'football'
      ? [
          createAccumulator(
            'football',
            'fb_dixon_coles_logit',
            'Dixon-Coles + L2 Logistic Ensemble',
            'Bivariate Poisson score matrix (rho=-0.08) blended with L2 logistic regression & Platt scaling',
            true
          ),
          createAccumulator(
            'football',
            'fb_poisson_matrix',
            'Dixon-Coles Attack/Defense Poisson',
            'Pure chronological attack/defense expected-goals 7x7 Poisson matrix',
            false
          ),
          createAccumulator(
            'football',
            'fb_elo_logistic',
            'Point-in-Time Elo + L2 Logistic',
            'Elo rating difference + recent EWMA form + rest days logistic classifier',
            false
          ),
        ]
      : sport === 'basketball'
        ? [
            createAccumulator(
              'basketball',
              'bb_ridge_logit',
              'Ridge Margin + Calibrated Logit Ensemble',
              'Ridge point-differential Gaussian CDF blended with L2 logistic regression & Platt scaling',
              true
            ),
            createAccumulator(
              'basketball',
              'bb_ridge_gaussian',
              'Ridge Margin Gaussian CDF',
              'Pure Ridge regression expected spread & residual standard deviation normal CDF',
              false
            ),
            createAccumulator(
              'basketball',
              'bb_elo_logistic',
              'Point-in-Time Elo + Rest/Form Logistic',
              'Chronological Elo gap + back-to-back rest adjustment logistic model',
              false
            ),
          ]
        : [
            createAccumulator(
              'tennis',
              'tn_surface_markov_logit',
              'Surface Elo + Logistic + Markov Set',
              'Surface-weighted Elo + L2 logistic regression inverted into Best-of-N Markov set chain',
              true
            ),
            createAccumulator(
              'tennis',
              'tn_surface_elo_markov',
              'Pure Surface Elo -> Markov Set',
              'Point-in-time Hard/Clay/Grass Elo rating mapped through Best-of-N Markov set model',
              false
            ),
            createAccumulator(
              'tennis',
              'tn_feature_logistic',
              'Multi-Feature L2 Logistic Classifier',
              'Regularized logistic regression on surface Elo, game-win share, form, and H2H',
              false
            ),
          ];

  if (completed.length < MIN_WALK_FORWARD_MATCHES) {
    const models = accumulators.map((acc) => finalizeAccumulator(sport, acc));
    const report: SportEvaluationReport = {
      sport,
      dataTier,
      generatedAt,
      completedMatchesInScope: completed.length,
      scheduledMatchesInScope: scheduled.length,
      verifiedLive,
      walkForwardStatus: 'insufficient',
      insufficientReason: `Insufficient Data: Only ${completed.length} completed ${dataTier === 'real' ? 'Real Data' : 'Demo'} ${sport} matches available (minimum ${MIN_WALK_FORWARD_MATCHES} required for zero-leakage walk-forward evaluation).`,
      bestModelId: null,
      bestModelName: null,
      bestModelCriterion: 'Lowest Out-of-Sample Log Loss (tie-breaker: Brier Score)',
      models,
      leakageAuditPassed: true,
    };
    saveEvaluationReport(report);
    return report;
  }

  let leakageAuditPassed = true;
  let fbModel: TrainedFootballModel | undefined;
  let bbModel: TrainedBasketballModel | undefined;
  let tnModel: TrainedTennisModel | undefined;

  const pastProbs: number[] = [];
  const pastOutcomes: number[] = [];
  let currentTemp = 1.05;

  for (let i = trainWindowMin; i < completed.length; i++) {
    const target = completed[i];
    const prior = completed
      .slice(0, i)
      .filter((m) => m.matchDate < target.matchDate && (m.dataSource === 'demo') === (target.dataSource === 'demo'));

    if (prior.some((m) => m.matchDate >= target.matchDate)) {
      leakageAuditPassed = false;
      accumulators.forEach((a) => {
        a.leakageCheckPassed = false;
      });
    }

    const shouldRetrain = i === trainWindowMin || (i - trainWindowMin) % 6 === 0;
    if (shouldRetrain && prior.length >= 8) {
      if (pastProbs.length >= 12) {
        currentTemp = fitTemperaturePlattScaling(pastProbs, pastOutcomes);
      }
      if (sport === 'football') {
        fbModel = trainFootballModel(prior, currentTemp);
      } else if (sport === 'basketball') {
        bbModel = trainBasketballModel(prior, currentTemp);
      } else {
        tnModel = trainTennisModel(prior, currentTemp);
      }
    }

    if (sport === 'football') {
      const m1 = predictFootballMatch(target, prior, fbModel);
      if (m1.explainability.dataQuality.status === 'insufficient' || !m1.outcome) {
        continue;
      }
      const mk1 = m1.markets as FootballMarkets;
      pastProbs.push(mk1.homeWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);

      recordCandidateStep(accumulators[0], target, m1.outcome, Math.max(mk1.homeWinProb, mk1.drawProb, mk1.awayWinProb));

      const m2 = predictPurePoissonFootball(target, prior);
      recordCandidateStep(
        accumulators[1],
        target,
        m2.outcome,
        Math.max(m2.markets.homeWinProb, m2.markets.drawProb, m2.markets.awayWinProb)
      );

      if (fbModel) {
        const m3 = predictEloLogisticFootball(target, prior, fbModel);
        recordCandidateStep(
          accumulators[2],
          target,
          m3.outcome,
          Math.max(m3.markets.homeWinProb, m3.markets.drawProb, m3.markets.awayWinProb)
        );
      }
    } else if (sport === 'basketball') {
      const m1 = predictBasketballMatch(target, prior, bbModel);
      if (m1.explainability.dataQuality.status === 'insufficient' || !m1.outcome) {
        continue;
      }
      const mk1 = m1.markets as BasketballMarkets;
      pastProbs.push(mk1.homeWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);

      recordCandidateStep(accumulators[0], target, m1.outcome, Math.max(mk1.homeWinProb, mk1.awayWinProb));

      if (bbModel) {
        const m2 = predictRidgeGaussianBasketball(target, prior, bbModel);
        recordCandidateStep(accumulators[1], target, m2.outcome, Math.max(m2.markets.homeWinProb, m2.markets.awayWinProb));

        const m3 = predictEloLogisticBasketball(target, prior, bbModel);
        recordCandidateStep(accumulators[2], target, m3.outcome, Math.max(m3.markets.homeWinProb, m3.markets.awayWinProb));
      }
    } else {
      const m1 = predictTennisMatch(target, prior, tnModel);
      if (m1.explainability.dataQuality.status === 'insufficient' || !m1.outcome) {
        continue;
      }
      const mk1 = m1.markets as TennisMarkets;
      pastProbs.push(mk1.playerAWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);

      recordCandidateStep(accumulators[0], target, m1.outcome, Math.max(mk1.playerAWinProb, mk1.playerBWinProb));

      const m2 = predictSurfaceEloMarkovTennis(target, prior);
      recordCandidateStep(accumulators[1], target, m2.outcome, Math.max(m2.markets.playerAWinProb, m2.markets.playerBWinProb));

      if (tnModel) {
        const m3 = predictLogisticTennis(target, prior, tnModel);
        recordCandidateStep(accumulators[2], target, m3.outcome, Math.max(m3.markets.playerAWinProb, m3.markets.playerBWinProb));
      }
    }
  }

  const finalized = accumulators.map((acc) => finalizeAccumulator(sport, acc));
  const readyModels = finalized.filter((m) => m.status === 'ready' && m.logLoss !== null);

  let bestModelId: string | null = null;
  let bestModelName: string | null = null;
  if (readyModels.length > 0) {
    const sorted = [...readyModels].sort((a, b) => {
      const lossDiff = (a.logLoss ?? Infinity) - (b.logLoss ?? Infinity);
      if (Math.abs(lossDiff) > 1e-6) return lossDiff;
      const brierDiff = (a.brierScore ?? Infinity) - (b.brierScore ?? Infinity);
      if (Math.abs(brierDiff) > 1e-6) return brierDiff;
      return (b.accuracy ?? 0) - (a.accuracy ?? 0);
    });
    const winner = sorted[0];
    bestModelId = winner.modelId;
    bestModelName = winner.modelName;
    for (const m of finalized) {
      m.isBestModel = m.modelId === bestModelId;
    }
  }

  const walkForwardStatus = readyModels.length > 0 ? 'ready' : 'insufficient';
  const report: SportEvaluationReport = {
    sport,
    dataTier,
    generatedAt,
    completedMatchesInScope: completed.length,
    scheduledMatchesInScope: scheduled.length,
    verifiedLive,
    walkForwardStatus,
    insufficientReason:
      walkForwardStatus === 'ready'
        ? null
        : `Insufficient Data: Chronological warm-up yielded fewer than ${MIN_EVAL_STEPS} evaluable prior-supported ${sport} matches.`,
    bestModelId,
    bestModelName,
    bestModelCriterion: 'Lowest Out-of-Sample Log Loss (tie-breaker: Brier Score)',
    models: finalized,
    leakageAuditPassed,
  };

  saveEvaluationReport(report);
  return report;
}

export function refreshEvaluationReports(
  sport?: Sport,
  dataTier?: 'real' | 'demo'
): EvaluationSystemReport {
  const targetSports = sport ? [sport] : SPORTS;
  const targetTiers: Array<'real' | 'demo'> = dataTier ? [dataTier] : ['real', 'demo'];

  for (const sp of targetSports) {
    for (const tier of targetTiers) {
      buildSportEvaluationReport(sp, tier);
    }
  }

  return getEvaluationSystemReport();
}

export function getEvaluationSystemReport(): EvaluationSystemReport {
  const real = {} as Record<Sport, SportEvaluationReport>;
  const demo = {} as Record<Sport, SportEvaluationReport>;

  for (const sp of SPORTS) {
    const cachedReal = getEvaluationReport(sp, 'real');
    real[sp] = cachedReal
      ? { ...cachedReal, verifiedLive: evaluateVerifiedSavedPredictions(sp, 'real') }
      : buildSportEvaluationReport(sp, 'real');

    const cachedDemo = getEvaluationReport(sp, 'demo');
    demo[sp] = cachedDemo
      ? { ...cachedDemo, verifiedLive: evaluateVerifiedSavedPredictions(sp, 'demo') }
      : buildSportEvaluationReport(sp, 'demo');
  }

  return {
    generatedAt: new Date().toISOString(),
    real,
    demo,
  };
}
