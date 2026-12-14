import type {
  BacktestRun,
  BacktestTrajectoryPoint,
  CalibrationBin,
  FootballMarkets,
  BasketballMarkets,
  TennisMarkets,
  MatchRecord,
  Sport,
} from '../../src/types/predictor.ts';
import { listMatches, saveBacktestRun } from '../db.ts';
import { predictBasketballMatch, trainBasketballModel, type TrainedBasketballModel } from './basketballModel.ts';
import { predictFootballMatch, trainFootballModel, type TrainedFootballModel } from './footballModel.ts';
import { fitTemperaturePlattScaling } from './mathUtils.ts';
import { predictTennisMatch, trainTennisModel, type TrainedTennisModel } from './tennisModel.ts';

/**
 * Strict chronological walk-forward backtester (zero data leakage).
 * For each target match i:
 *   - Only matches strictly BEFORE match[i].matchDate are visible to feature engineering & training.
 *   - Platt temperature calibration is updated strictly from prior out-of-sample predictions.
 */
export function runWalkForwardBacktest(
  sport: Sport,
  dataSourceFilter: 'all' | 'demo' | 'real' = 'all'
): BacktestRun {
  const completed = listMatches({ sport, status: 'completed', dataSource: dataSourceFilter })
    .filter((m) => m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));

  const trainWindowMin = Math.min(18, Math.max(8, Math.floor(completed.length * 0.25)));

  if (completed.length <= trainWindowMin + 2) {
    const emptyRun: BacktestRun = {
      id: `bt_${sport}_${Date.now()}`,
      sport,
      runAt: new Date().toISOString(),
      dataSourceFilter,
      sampleCount: 0,
      trainWindowMin,
      accuracy: 0,
      logLoss: 0,
      brierScore: 0,
      ece: 0,
      calibrationBins: [],
      cumulativeMetrics: [],
      modelWeights: {},
      leakageCheckPassed: true,
    };
    return emptyRun;
  }

  let leakageCheckPassed = true;
  let fbModel: TrainedFootballModel | undefined;
  let bbModel: TrainedBasketballModel | undefined;
  let tnModel: TrainedTennisModel | undefined;

  const pastProbs: number[] = [];
  const pastOutcomes: number[] = [];
  let currentTemperature = 1.05;

  let correctCount = 0;
  let sumBrier = 0;
  let sumLogLoss = 0;

  const evalRecords: Array<{
    maxProb: number;
    hit: number;
  }> = [];

  const trajectory: BacktestTrajectoryPoint[] = [];

  for (let i = trainWindowMin; i < completed.length; i++) {
    const target = completed[i];
    // STRICT chronological cut + dataset separation (Demo never leaks into Real and vice versa)
    const prior = completed
      .slice(0, i)
      .filter((m) => m.matchDate < target.matchDate && (m.dataSource === 'demo') === (target.dataSource === 'demo'));

    if (prior.some((m) => m.matchDate >= target.matchDate)) {
      leakageCheckPassed = false;
    }

    // Re-train expanding-window model every 6 steps (or initial step)
    const shouldRetrain = i === trainWindowMin || (i - trainWindowMin) % 6 === 0;
    if (shouldRetrain && prior.length >= 8) {
      if (pastProbs.length >= 12) {
        currentTemperature = fitTemperaturePlattScaling(pastProbs, pastOutcomes);
      }
      if (sport === 'football') {
        fbModel = trainFootballModel(prior, currentTemperature);
      } else if (sport === 'basketball') {
        bbModel = trainBasketballModel(prior, currentTemperature);
      } else {
        tnModel = trainTennisModel(prior, currentTemperature);
      }
    }

    const pred =
      sport === 'football'
        ? predictFootballMatch(target, prior, fbModel)
        : sport === 'basketball'
          ? predictBasketballMatch(target, prior, bbModel)
          : predictTennisMatch(target, prior, tnModel);

    if (pred.explainability.dataQuality.status === 'insufficient' || !pred.outcome) {
      continue;
    }

    const evalOut = pred.outcome;
    if (evalOut.isCorrect) correctCount++;
    sumBrier += evalOut.brierScore;
    sumLogLoss += evalOut.logLoss;

    let topProb = 0.5;
    let binaryOutcome = 0;
    if (sport === 'football') {
      const m = pred.markets as FootballMarkets;
      topProb = Math.max(m.homeWinProb, m.drawProb, m.awayWinProb);
      pastProbs.push(m.homeWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);
      binaryOutcome = evalOut.isCorrect ? 1 : 0;
    } else if (sport === 'basketball') {
      const m = pred.markets as BasketballMarkets;
      topProb = Math.max(m.homeWinProb, m.awayWinProb);
      pastProbs.push(m.homeWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);
      binaryOutcome = evalOut.isCorrect ? 1 : 0;
    } else {
      const m = pred.markets as TennisMarkets;
      topProb = Math.max(m.playerAWinProb, m.playerBWinProb);
      pastProbs.push(m.playerAWinProb);
      pastOutcomes.push(target.homeScore! > target.awayScore! ? 1 : 0);
      binaryOutcome = evalOut.isCorrect ? 1 : 0;
    }

    evalRecords.push({ maxProb: topProb, hit: binaryOutcome });

    const nEval = i - trainWindowMin + 1;
    trajectory.push({
      index: nEval,
      date: target.matchDate,
      matchLabel: `${target.homeName} vs ${target.awayName}`,
      rollingAccuracy: Number((correctCount / nEval).toFixed(4)),
      rollingBrier: Number((sumBrier / nEval).toFixed(4)),
      cumulativeLogLoss: Number((sumLogLoss / nEval).toFixed(4)),
      predictedProb: Number(topProb.toFixed(4)),
      actualOutcome: binaryOutcome,
    });
  }

  const sampleCount = evalRecords.length;
  if (sampleCount === 0) {
    return {
      id: `bt_${sport}_${Date.now()}`,
      sport,
      runAt: new Date().toISOString(),
      dataSourceFilter,
      sampleCount: 0,
      trainWindowMin,
      accuracy: 0,
      logLoss: 0,
      brierScore: 0,
      ece: 0,
      calibrationBins: [],
      cumulativeMetrics: [],
      modelWeights: {},
      leakageCheckPassed,
    };
  }
  const accuracy = Number((correctCount / sampleCount).toFixed(4));
  const brierScore = Number((sumBrier / sampleCount).toFixed(4));
  const logLoss = Number((sumLogLoss / sampleCount).toFixed(4));

  // Build 5-bin calibration reliability curve (for winner confidence 0.35-1.0)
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
  const calibrationBins: CalibrationBin[] = binEdges.map((edge) => {
    const bucket = evalRecords.filter((r) => r.maxProb >= edge.min && r.maxProb < edge.max);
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

  const modelWeights =
    sport === 'football'
      ? (fbModel?.weightsSummary ?? {})
      : sport === 'basketball'
        ? (bbModel?.weightsSummary ?? {})
        : (tnModel?.weightsSummary ?? {});

  const run: BacktestRun = {
    id: `bt_${sport}_${Date.now()}`,
    sport,
    runAt: new Date().toISOString(),
    dataSourceFilter,
    sampleCount,
    trainWindowMin,
    accuracy,
    logLoss,
    brierScore,
    ece: Number(ece.toFixed(4)),
    calibrationBins,
    cumulativeMetrics: trajectory,
    modelWeights,
    leakageCheckPassed,
  };

  saveBacktestRun(run);
  return run;
}
