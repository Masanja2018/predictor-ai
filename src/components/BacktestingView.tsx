import { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import type {
  BacktestRun,
  EvaluationSystemReport,
  ModelEvaluationSummary,
  Sport,
  SportEvaluationReport,
} from '../types/predictor';
import { api } from '../lib/api';
import {
  BacktestTrajectoryChart,
  CalibrationReliabilityChart,
  ModelComparisonTrendChart,
  VerifiedLiveTrendChart,
} from './Charts';

function sportLabel(s: Sport): string {
  if (s === 'football') return 'Football';
  if (s === 'basketball') return 'Basketball';
  return 'Tennis';
}

function fmtPct(v: number | null | undefined): string {
  return v === null || v === undefined ? 'Insufficient Data' : `${(v * 100).toFixed(1)}%`;
}

function fmtMetric(v: number | null | undefined, digits = 4): string {
  return v === null || v === undefined ? 'Insufficient Data' : v.toFixed(digits);
}

export function BacktestingView({
  initialSport = 'football',
  dataSourceFilter,
}: {
  initialSport?: Sport;
  dataSourceFilter: 'all' | 'demo' | 'real';
}) {
  const [sport, setSport] = useState<Sport>(initialSport);
  const [tierView, setTierView] = useState<'real' | 'demo'>(
    dataSourceFilter === 'real' ? 'real' : 'demo'
  );
  const [trendMetric, setTrendMetric] = useState<'accuracy' | 'logLoss' | 'brierScore'>('logLoss');

  const [evalReport, setEvalReport] = useState<EvaluationSystemReport | null>(null);
  const [runs, setRuns] = useState<BacktestRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<BacktestRun | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [runningBacktest, setRunningBacktest] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSport(initialSport);
  }, [initialSport]);

  useEffect(() => {
    if (dataSourceFilter === 'real') setTierView('real');
    else if (dataSourceFilter === 'demo') setTierView('demo');
  }, [dataSourceFilter]);

  const loadAll = useCallback(async (s: Sport, tier: 'real' | 'demo') => {
    setLoading(true);
    setError(null);
    try {
      const [ev, btList] = await Promise.all([api.getEvaluationReport(), api.getBacktests(s)]);
      setEvalReport(ev);
      const scoped = btList.filter((r) => r.dataSourceFilter === tier);
      const fallback = btList.filter((r) => r.dataSourceFilter === 'all');
      const visibleRuns = scoped.length > 0 ? scoped : fallback.length > 0 ? fallback : btList;
      setRuns(visibleRuns);
      setSelectedRun(visibleRuns[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load model evaluation report');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll(sport, tierView);
  }, [sport, tierView, loadAll]);

  const handleRunEvaluation = async () => {
    setRunningEval(true);
    setError(null);
    try {
      const updated = await api.runEvaluation();
      setEvalReport(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model evaluation failed');
    } finally {
      setRunningEval(false);
    }
  };

  const handleRunBacktest = async () => {
    setRunningBacktest(true);
    setError(null);
    try {
      const run = await api.runBacktest(sport, tierView);
      setRuns((prev) => [run, ...prev]);
      setSelectedRun(run);
      const updated = await api.getEvaluationReport();
      setEvalReport(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Walk-forward audit failed');
    } finally {
      setRunningBacktest(false);
    }
  };

  const sports: Sport[] = ['football', 'basketball', 'tennis'];
  const activeSportReport: SportEvaluationReport | null = evalReport
    ? evalReport[tierView][sport]
    : null;
  const bestModel: ModelEvaluationSummary | null =
    activeSportReport?.models.find((m) => m.isBestModel) ?? null;

  return (
    <div className="space-y-8">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232A35] pb-4">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">
            Model Evaluation &amp; Performance Tracking
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Strict verified-result scoring, zero-leakage chronological evaluation, and Real vs Demo separation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Dataset Tier Selector (Explicitly separates Real vs Demo) */}
          <div className="flex items-center gap-1 p-1 bg-[#11151B] border border-[#232A35] rounded-lg">
            {([
              { id: 'real', label: 'Real Data' },
              { id: 'demo', label: 'Demo Dataset' },
            ] as const).map((tier) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => setTierView(tier.id)}
                className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-md cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  tierView === tier.id
                    ? 'bg-emerald-600 text-zinc-950 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {tier.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRunEvaluation}
            disabled={runningEval}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${runningEval ? 'animate-spin' : ''}`} />
            {runningEval ? 'Evaluating Models...' : 'Re-Evaluate All Sports'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
          {error}
        </div>
      )}

      {loading && !evalReport ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-44 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
            ))}
          </div>
          <div className="h-72 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
        </div>
      ) : (
        evalReport && (
          <>
            {/* SECTION 1: Cross-Sport Performance Matrix (Football, Basketball, Tennis — Real vs Demo Separated) */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">
                  Separate Sport Reports (Real Data vs Demo Data)
                </h3>
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  Evaluated {evalReport.generatedAt.slice(0, 19).replace('T', ' ')} UTC
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {sports.map((sp) => {
                  const realRep = evalReport.real[sp];
                  const demoRep = evalReport.demo[sp];
                  const realBest = realRep.models.find((m) => m.isBestModel);
                  const demoBest = demoRep.models.find((m) => m.isBestModel);
                  const isActive = sport === sp;

                  return (
                    <div
                      key={sp}
                      className={`bg-[#11151B] border rounded-lg p-5 space-y-4 transition-colors ${
                        isActive ? 'border-emerald-500/60' : 'border-[#232A35]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-zinc-100">{sportLabel(sp)}</div>
                          <div className="text-[11px] text-zinc-400">
                            {isActive
                              ? `Showing ${tierView === 'real' ? 'Real Data' : 'Demo Dataset'} details below`
                              : 'Select to inspect full metrics'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSport(sp)}
                          className={`px-3 py-2 min-h-[40px] text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap shrink-0 ${
                            isActive
                              ? 'bg-emerald-600 text-zinc-950 border-emerald-500 font-semibold'
                              : 'bg-[#090B0E] text-zinc-300 border-[#232A35] hover:border-emerald-500/50'
                          }`}
                        >
                          {isActive ? 'Active' : `Inspect ${sportLabel(sp)}`}
                        </button>
                      </div>

                      {/* Real Data Block */}
                      <div className="pt-3 border-t border-[#1D232D] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-emerald-400 font-medium">Real Data Performance</span>
                          <span className="font-mono tabular-nums text-zinc-400 text-[11px]">
                            {realRep.verifiedLive.evaluatedCount} verified / {realRep.verifiedLive.pendingCount} pending
                          </span>
                        </div>
                        {realRep.verifiedLive.status === 'ready' ? (
                          <div className="font-mono tabular-nums text-zinc-200 text-[11px]">
                            Verified: {fmtPct(realRep.verifiedLive.accuracy)} Acc · Brier{' '}
                            {fmtMetric(realRep.verifiedLive.brierScore)} · LogLoss{' '}
                            {fmtMetric(realRep.verifiedLive.logLoss)}
                          </div>
                        ) : realBest ? (
                          <div className="font-mono tabular-nums text-zinc-200 text-[11px]">
                            Walk-Forward ({realBest.sampleCount}): {fmtPct(realBest.accuracy)} Acc · LogLoss{' '}
                            {fmtMetric(realBest.logLoss)}
                          </div>
                        ) : (
                          <div className="text-amber-300/90 text-[11px]">
                            Insufficient Data ({realRep.completedMatchesInScope} completed real matches)
                          </div>
                        )}
                      </div>

                      {/* Demo Data Block */}
                      <div className="pt-3 border-t border-[#1D232D] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-amber-300 font-medium">Demo Dataset Performance</span>
                          <span className="font-mono tabular-nums text-zinc-400 text-[11px]">
                            {demoRep.verifiedLive.evaluatedCount} verified / {demoRep.verifiedLive.pendingCount} pending
                          </span>
                        </div>
                        {demoBest ? (
                          <>
                            <div className="text-[11px] text-zinc-300 truncate">
                              Best: <span className="text-emerald-400 font-medium">{demoBest.modelName}</span>
                            </div>
                            <div className="font-mono tabular-nums text-zinc-300 text-[11px]">
                              {fmtPct(demoBest.accuracy)} Acc · Brier {fmtMetric(demoBest.brierScore)} · LogLoss{' '}
                              {fmtMetric(demoBest.logLoss)} · n={demoBest.sampleCount}
                            </div>
                          </>
                        ) : (
                          <div className="text-amber-300/90 text-[11px]">
                            Insufficient Data ({demoRep.completedMatchesInScope} completed demo matches)
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Active Sport Selector Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#232A35]">
              <div className="flex flex-wrap items-center gap-2">
                {sports.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSport(s)}
                    className={`px-3.5 py-2 min-h-[44px] text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                      sport === s
                        ? 'bg-[#171C24] border-emerald-500/60 text-emerald-400'
                        : 'bg-[#11151B] border-[#232A35] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {sportLabel(s)} Evaluation
                  </button>
                ))}
              </div>

              <div className="text-xs text-zinc-400 font-mono tabular-nums">
                Active Report: {sportLabel(sport)} · {tierView === 'real' ? 'Real Data Only' : 'Demo Dataset Only'} ·{' '}
                {activeSportReport?.completedMatchesInScope ?? 0} completed /{' '}
                {activeSportReport?.scheduledMatchesInScope ?? 0} scheduled
              </div>
            </div>

            {activeSportReport && (
              <>
                {/* SECTION 2: Verified Live Prediction Performance (Only Verified Results) */}
                <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232A35] pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        Verified Live Prediction Tracking ({sportLabel(sport)} ·{' '}
                        {tierView === 'real' ? 'Real Data' : 'Demo Dataset'})
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Scores only predictions with verified final match results. Pending or unverified predictions are never counted as correct or incorrect.
                      </p>
                    </div>
                    <div className="text-xs font-mono tabular-nums text-zinc-300">
                      {activeSportReport.verifiedLive.evaluatedCount} verified ·{' '}
                      {activeSportReport.verifiedLive.pendingCount} pending
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-4">
                      <div className="text-xs text-zinc-400">Verified Sample Size</div>
                      <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-zinc-100">
                        {activeSportReport.verifiedLive.evaluatedCount}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500 font-mono tabular-nums">
                        {activeSportReport.verifiedLive.pendingCount} pending excluded
                      </div>
                    </div>

                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-4">
                      <div className="text-xs text-zinc-400">Verified Accuracy</div>
                      <div
                        className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                          activeSportReport.verifiedLive.accuracy !== null
                            ? 'text-emerald-400'
                            : 'text-amber-300/90 text-sm font-sans'
                        }`}
                      >
                        {fmtPct(activeSportReport.verifiedLive.accuracy)}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500 font-mono tabular-nums">
                        {activeSportReport.verifiedLive.correctCount} /{' '}
                        {activeSportReport.verifiedLive.evaluatedCount} hits
                      </div>
                    </div>

                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-4">
                      <div className="text-xs text-zinc-400">Verified Brier Score</div>
                      <div
                        className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                          activeSportReport.verifiedLive.brierScore !== null
                            ? 'text-zinc-100'
                            : 'text-amber-300/90 text-sm font-sans'
                        }`}
                      >
                        {fmtMetric(activeSportReport.verifiedLive.brierScore)}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500">Lower is better (0.000 ideal)</div>
                    </div>

                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-4">
                      <div className="text-xs text-zinc-400">Verified Log Loss</div>
                      <div
                        className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                          activeSportReport.verifiedLive.logLoss !== null
                            ? 'text-zinc-100'
                            : 'text-amber-300/90 text-sm font-sans'
                        }`}
                      >
                        {fmtMetric(activeSportReport.verifiedLive.logLoss)}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500">Strict proper scoring rule</div>
                    </div>

                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-4">
                      <div className="text-xs text-zinc-400">Live Calibration (ECE)</div>
                      <div
                        className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                          activeSportReport.verifiedLive.ece !== null
                            ? 'text-zinc-100'
                            : 'text-amber-300/90 text-sm font-sans'
                        }`}
                      >
                        {activeSportReport.verifiedLive.ece !== null
                          ? `${(activeSportReport.verifiedLive.ece * 100).toFixed(2)}%`
                          : 'Insufficient Data'}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-500">Min 5 verified results</div>
                    </div>
                  </div>

                  {activeSportReport.verifiedLive.insufficientReason && (
                    <div className="text-xs text-amber-300/90">
                      {activeSportReport.verifiedLive.insufficientReason}
                    </div>
                  )}

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 pt-2">
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-zinc-300">
                        Historical Verified Prediction Performance Trend
                      </div>
                      <VerifiedLiveTrendChart points={activeSportReport.verifiedLive.trend} />
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs font-medium text-zinc-300">
                        Verified Prediction Calibration Reliability
                      </div>
                      {activeSportReport.verifiedLive.calibrationStatus === 'ready' ? (
                        <CalibrationReliabilityChart
                          bins={activeSportReport.verifiedLive.calibrationBins}
                        />
                      ) : (
                        <div className="h-44 flex items-center justify-center text-xs text-amber-300/90 text-center px-4">
                          Insufficient Data — Calibration reliability requires at least 5 verified saved predictions.
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* SECTION 3: Multi-Model Comparison & Best Model Identification */}
                <section className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232A35] pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        Model Comparison &amp; Best Model Selection ({sportLabel(sport)} ·{' '}
                        {tierView === 'real' ? 'Real Data' : 'Demo Dataset'})
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Chronological out-of-sample evaluation across independent statistical models ({activeSportReport.bestModelCriterion})
                      </p>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <ShieldCheck
                        className={`w-4 h-4 ${
                          activeSportReport.leakageAuditPassed ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      />
                      <span
                        className={
                          activeSportReport.leakageAuditPassed ? 'text-emerald-400' : 'text-red-300'
                        }
                      >
                        {activeSportReport.leakageAuditPassed
                          ? 'Zero-Leakage Audit Passed (Train Date < Match Date)'
                          : 'Leakage Check Flagged'}
                      </span>
                    </div>
                  </div>

                  {activeSportReport.walkForwardStatus === 'insufficient' || !bestModel ? (
                    <div className="py-10 text-center space-y-2">
                      <div className="text-sm font-semibold text-amber-300/90">Insufficient Data</div>
                      <p className="text-xs text-zinc-400 max-w-xl mx-auto">
                        {activeSportReport.insufficientReason ??
                          `Insufficient historical completed matches in ${tierView} scope for chronological model comparison.`}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Best Performing Model Callout (No thick left border, clean unboxed border) */}
                      <div className="bg-[#090B0E] border border-emerald-600/40 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 text-xs text-emerald-400 font-medium">
                            <Award className="w-4 h-4 shrink-0" />
                            <span>Best Performing {sportLabel(sport)} Model</span>
                          </div>
                          <div className="text-base font-semibold text-zinc-100">{bestModel.modelName}</div>
                          <div className="text-xs text-zinc-400">{bestModel.methodology}</div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 w-full sm:w-auto text-xs font-mono tabular-nums">
                          <div>
                            <div className="text-zinc-500 font-sans">Accuracy</div>
                            <div className="text-emerald-400 font-semibold text-sm mt-0.5">
                              {fmtPct(bestModel.accuracy)}
                            </div>
                          </div>
                          <div>
                            <div className="text-zinc-500 font-sans">Log Loss</div>
                            <div className="text-zinc-100 font-semibold text-sm mt-0.5">
                              {fmtMetric(bestModel.logLoss)}
                            </div>
                          </div>
                          <div>
                            <div className="text-zinc-500 font-sans">Brier Score</div>
                            <div className="text-zinc-100 font-semibold text-sm mt-0.5">
                              {fmtMetric(bestModel.brierScore)}
                            </div>
                          </div>
                          <div>
                            <div className="text-zinc-500 font-sans">Sample Size</div>
                            <div className="text-zinc-100 font-semibold text-sm mt-0.5">
                              n = {bestModel.sampleCount}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Mobile Multi-Model Comparison Cards */}
                      <div className="md:hidden divide-y divide-[#1D232D] border-t border-b border-[#232A35]">
                        {activeSportReport.models.map((m) => (
                          <div key={m.modelId} className="py-3.5 space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-medium text-zinc-100">{m.modelName}</div>
                                <div className="text-[11px] text-zinc-500">{m.methodology}</div>
                              </div>
                              {m.isBestModel ? (
                                <span className="inline-flex items-center gap-1 text-emerald-400 font-medium shrink-0">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Best
                                </span>
                              ) : m.status === 'insufficient' ? (
                                <span className="text-amber-300 shrink-0">Insufficient Data</span>
                              ) : (
                                <span className="text-zinc-400 shrink-0">Benchmark</span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px] bg-[#090B0E] border border-[#1E242E] rounded p-2.5">
                              <div>Acc: <span className="text-emerald-400">{fmtPct(m.accuracy)}</span></div>
                              <div>LogLoss: <span className="text-zinc-200">{fmtMetric(m.logLoss)}</span></div>
                              <div>Brier: <span className="text-zinc-200">{fmtMetric(m.brierScore)}</span></div>
                              <div>ECE: <span className="text-zinc-200">{m.ece !== null ? `${(m.ece * 100).toFixed(2)}%` : 'Insufficient Data'}</span></div>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Desktop Multi-Model Comparison Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-[#232A35] text-zinc-500">
                            <tr>
                              <th className="py-2.5 pr-4 font-medium">Statistical Model</th>
                              <th className="py-2.5 pr-4 font-medium text-right">Samples</th>
                              <th className="py-2.5 pr-4 font-medium text-right">Accuracy</th>
                              <th className="py-2.5 pr-4 font-medium text-right">Brier Score</th>
                              <th className="py-2.5 pr-4 font-medium text-right">Log Loss</th>
                              <th className="py-2.5 pr-4 font-medium text-right">ECE</th>
                              <th className="py-2.5 font-medium text-right">Standing</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1D232D]">
                            {activeSportReport.models.map((m) => (
                              <tr key={m.modelId} className="text-zinc-300">
                                <td className="py-3 pr-4">
                                  <div className="font-medium text-zinc-100">{m.modelName}</div>
                                  <div className="text-[11px] text-zinc-500">{m.methodology}</div>
                                </td>
                                <td className="py-3 pr-4 text-right font-mono tabular-nums">{m.sampleCount}</td>
                                <td className="py-3 pr-4 text-right font-mono tabular-nums text-emerald-400">
                                  {fmtPct(m.accuracy)}
                                </td>
                                <td className="py-3 pr-4 text-right font-mono tabular-nums">
                                  {fmtMetric(m.brierScore)}
                                </td>
                                <td className="py-3 pr-4 text-right font-mono tabular-nums">
                                  {fmtMetric(m.logLoss)}
                                </td>
                                <td className="py-3 pr-4 text-right font-mono tabular-nums">
                                  {m.ece !== null ? `${(m.ece * 100).toFixed(2)}%` : 'Insufficient Data'}
                                </td>
                                <td className="py-3 text-right whitespace-nowrap">
                                  {m.isBestModel ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Best Model
                                    </span>
                                  ) : m.status === 'insufficient' ? (
                                    <span className="text-amber-300">Insufficient Data</span>
                                  ) : (
                                    <span className="text-zinc-400">Benchmark</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Market-Level Accuracy Breakdown for Best Model */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                        {Object.entries(bestModel.marketAccuracy).map(([key, stat]) => (
                          <div key={key} className="bg-[#090B0E] border border-[#1E242E] rounded-md p-3.5">
                            <div className="text-[11px] text-zinc-400">{stat.label}</div>
                            <div className="mt-1 text-base font-mono tabular-nums font-semibold text-zinc-100">
                              {fmtPct(stat.rate)}
                            </div>
                            <div className="mt-0.5 text-[11px] font-mono tabular-nums text-zinc-500">
                              {stat.hits} / {stat.total} out-of-sample hits
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Historical Model Comparison Trend Chart + Calibration */}
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 pt-3 border-t border-[#232A35]">
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-xs font-semibold text-zinc-200">
                              Historical Model Comparison Trend
                            </h4>
                            <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
                              {([
                                { id: 'logLoss', label: 'Log Loss' },
                                { id: 'brierScore', label: 'Brier' },
                                { id: 'accuracy', label: 'Accuracy' },
                              ] as const).map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => setTrendMetric(m.id)}
                                  className={`px-3 py-1.5 min-h-[38px] text-[11px] rounded-sm cursor-pointer whitespace-nowrap ${
                                    trendMetric === m.id
                                      ? 'bg-emerald-600 text-zinc-950 font-semibold'
                                      : 'text-zinc-400 hover:text-zinc-200'
                                  }`}
                                >
                                  {m.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          <ModelComparisonTrendChart
                            models={activeSportReport.models}
                            metric={trendMetric}
                          />
                        </div>

                        <div className="space-y-3">
                          <h4 className="text-xs font-semibold text-zinc-200">
                            Out-of-Sample Calibration Reliability ({bestModel.modelName})
                          </h4>
                          <CalibrationReliabilityChart bins={bestModel.calibrationBins} />
                        </div>
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
          </>
        )
      )}

      {/* SECTION 4: Walk-Forward Audit Runs & Learned Feature Weights (Preserved) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232A35] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Walk-Forward Backtest Audit Log &amp; Feature Weights ({sportLabel(sport)})
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Expanding-window audit snapshots with learned L2-regularized coefficients
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunBacktest}
            disabled={runningBacktest}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] disabled:opacity-50 text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5 text-emerald-400" />
            {runningBacktest ? 'Running Audit...' : `Run ${sportLabel(sport)} Audit (${tierView})`}
          </button>
        </div>

        {!selectedRun || selectedRun.sampleCount === 0 ? (
          <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-8 text-center space-y-2">
            <p className="text-sm font-medium text-amber-300/90">
              Insufficient Data — No walk-forward audit snapshot with at least 12 completed {sport} matches in &ldquo;{tierView}&rdquo; scope.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-4">
              <div className="border-b border-[#232A35] pb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-zinc-200">
                  Selected Audit Trajectory (n = {selectedRun.sampleCount})
                </h4>
                <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                  {selectedRun.leakageCheckPassed ? 'Zero Leakage' : 'Check Failed'}
                </span>
              </div>
              <BacktestTrajectoryChart points={selectedRun.cumulativeMetrics} />

              <div className="pt-2 border-t border-[#232A35]">
                <h5 className="text-xs font-semibold text-zinc-300 mb-2">
                  Learned L2-Regularized Feature Weights (Final Window)
                </h5>
                <div className="divide-y divide-[#232A35]/70 text-xs">
                  {Object.entries(selectedRun.modelWeights).map(([k, v]) => (
                    <div key={k} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="text-zinc-300 font-mono truncate">{k}</span>
                      <span
                        className={`font-mono tabular-nums font-medium shrink-0 ${
                          v >= 0 ? 'text-emerald-400' : 'text-zinc-400'
                        }`}
                      >
                        {v >= 0 ? '+' : ''}
                        {v.toFixed(4)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-3">
              <h4 className="text-xs font-semibold text-zinc-200 border-b border-[#232A35] pb-2">
                Recent Walk-Forward Audit Runs
              </h4>
              <div className="divide-y divide-[#232A35]/70 text-xs">
                {runs.slice(0, 8).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRun(r)}
                    className={`w-full py-2.5 px-2 min-h-[44px] flex items-center justify-between gap-3 text-left rounded-sm cursor-pointer ${
                      selectedRun.id === r.id ? 'bg-[#171C24]' : 'hover:bg-[#141920]'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-zinc-200 font-mono tabular-nums truncate">
                        {r.runAt.slice(0, 19).replace('T', ' ')} · Scope: {r.dataSourceFilter}
                      </div>
                      <div className="text-zinc-500 font-mono tabular-nums">
                        n={r.sampleCount} · Brier {r.brierScore.toFixed(4)} · LogLoss {r.logLoss.toFixed(4)} · ECE{' '}
                        {(r.ece * 100).toFixed(1)}%
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-emerald-400 font-semibold shrink-0">
                      {(r.accuracy * 100).toFixed(1)}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
