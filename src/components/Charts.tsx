import type {
  BacktestTrajectoryPoint,
  CalibrationBin,
  FeatureContribution,
  ModelEvaluationSummary,
  VerifiedTrendPoint,
} from '../types/predictor';

export function ProbabilityBar({
  segments,
}: {
  segments: Array<{ label: string; prob: number; tone: 'emerald' | 'zinc' | 'slate' }>;
}) {
  return (
    <div className="space-y-2">
      <div className="flex h-2.5 w-full overflow-hidden rounded-sm bg-[#090B0E] border border-[#232A35]">
        {segments.map((seg, idx) => {
          const widthPct = Math.max(2, Math.round(seg.prob * 1000) / 10);
          const bg =
            seg.tone === 'emerald'
              ? 'bg-emerald-500'
              : seg.tone === 'slate'
                ? 'bg-zinc-500'
                : 'bg-zinc-700';
          return (
            <div
              key={`${seg.label}_${idx}`}
              style={{ width: `${widthPct}%` }}
              className={`${bg} h-full transition-all duration-200 ${idx > 0 ? 'border-l border-[#090B0E]' : ''}`}
              title={`${seg.label}: ${(seg.prob * 100).toFixed(1)}%`}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        {segments.map((seg, idx) => (
          <div key={`${seg.label}_lbl_${idx}`} className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-xs ${
                seg.tone === 'emerald' ? 'bg-emerald-500' : seg.tone === 'slate' ? 'bg-zinc-500' : 'bg-zinc-700'
              }`}
            />
            <span className="text-zinc-400 truncate max-w-[140px]">{seg.label}</span>
            <span className="font-mono tabular-nums font-medium text-zinc-100">
              {(seg.prob * 100).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ExplainabilityWaterfall({
  contributions,
  homeLabel,
  awayLabel,
}: {
  contributions: FeatureContribution[];
  homeLabel: string;
  awayLabel: string;
}) {
  const maxAbs = Math.max(0.25, ...contributions.map((c) => Math.abs(c.impact)));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 items-center gap-2 text-xs text-zinc-400 border-b border-[#232A35] pb-2">
        <span className="truncate">Favors {awayLabel}</span>
        <span className="text-center truncate">
          <span className="sm:hidden">Impact</span>
          <span className="hidden sm:inline">Log-Odds Impact</span>
        </span>
        <span className="text-emerald-400 text-right truncate">Favors {homeLabel}</span>
      </div>

      <div className="space-y-2.5">
        {contributions.map((c) => {
          const pct = Math.min(100, (Math.abs(c.impact) / maxAbs) * 100);
          const favorsHome = c.impact >= 0;
          return (
            <div key={c.feature} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-200 font-medium min-w-0 truncate">{c.label}</span>
                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <span className="text-zinc-400 font-mono tabular-nums">{c.value}</span>
                  <span
                    className={`font-mono tabular-nums w-12 sm:w-14 text-right ${
                      c.impact > 0.02
                        ? 'text-emerald-400'
                        : c.impact < -0.02
                          ? 'text-zinc-300'
                          : 'text-zinc-500'
                    }`}
                  >
                    {c.impact >= 0 ? '+' : ''}
                    {c.impact.toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 h-2 bg-[#090B0E] border border-[#232A35] rounded-xs overflow-hidden">
                <div className="flex justify-end border-r border-[#232A35]">
                  {!favorsHome && (
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full bg-zinc-500 transition-all duration-200"
                    />
                  )}
                </div>
                <div className="flex justify-start">
                  {favorsHome && (
                    <div
                      style={{ width: `${pct}%` }}
                      className="h-full bg-emerald-500 transition-all duration-200"
                    />
                  )}
                </div>
              </div>
              <p className="text-[11px] text-zinc-500">{c.description}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalibrationReliabilityChart({ bins }: { bins: CalibrationBin[] }) {
  const width = 440;
  const height = 220;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minVal = 0.35;
  const maxVal = 1.0;
  const toX = (v: number) => padL + ((v - minVal) / (maxVal - minVal)) * plotW;
  const toY = (v: number) => padT + (1 - (v - minVal) / (maxVal - minVal)) * plotH;

  const activeBins = bins.filter((b) => b.count > 0);
  const pathD = activeBins
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${toX(b.meanPredicted).toFixed(1)} ${toY(b.actualFrequency).toFixed(1)}`)
    .join(' ');

  const ticks = [0.4, 0.55, 0.7, 0.85, 1.0];

  return (
    <div className="w-full overflow-hidden">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={padL}
              y1={toY(t)}
              x2={width - padR}
              y2={toY(t)}
              stroke="#232A35"
              strokeWidth="1"
            />
            <text
              x={padL - 8}
              y={toY(t) + 4}
              textAnchor="end"
              className="fill-zinc-500 text-[10px] font-mono tabular-nums"
            >
              {Math.round(t * 100)}%
            </text>
            <text
              x={toX(t)}
              y={height - 10}
              textAnchor="middle"
              className="fill-zinc-500 text-[10px] font-mono tabular-nums"
            >
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}

        {/* Ideal calibration diagonal */}
        <line
          x1={toX(minVal)}
          y1={toY(minVal)}
          x2={toX(maxVal)}
          y2={toY(maxVal)}
          stroke="#52525b"
          strokeWidth="1.2"
          strokeDasharray="4 4"
        />

        {activeBins.length > 1 && (
          <path d={pathD} fill="none" stroke="#10b981" strokeWidth="2.2" />
        )}

        {activeBins.map((b) => (
          <g key={b.binLabel}>
            <circle
              cx={toX(b.meanPredicted)}
              cy={toY(b.actualFrequency)}
              r={4.5}
              fill="#10b981"
              stroke="#090B0E"
              strokeWidth="1.5"
            />
            <title>
              {`${b.binLabel}: Predicted ${(b.meanPredicted * 100).toFixed(1)}% vs Actual ${(
                b.actualFrequency * 100
              ).toFixed(1)}% (n=${b.count})`}
            </title>
          </g>
        ))}

        <text x={width / 2} y={height - 1} textAnchor="middle" className="fill-zinc-500 text-[10px]">
          Mean Predicted Confidence (Dashed = Ideal)
        </text>
      </svg>
    </div>
  );
}

export function BacktestTrajectoryChart({ points }: { points: BacktestTrajectoryPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-sm text-zinc-500">
        Insufficient historical matches for walk-forward trajectory.
      </div>
    );
  }

  const width = 560;
  const height = 220;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (idx: number) =>
    points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
  const toYAcc = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * plotH;
  const toYBrier = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * plotH;

  const accPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toYAcc(p.rollingAccuracy).toFixed(1)}`)
    .join(' ');
  const brierPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toYBrier(p.rollingBrier).toFixed(1)}`)
    .join(' ');

  const yTicks = [0.2, 0.4, 0.6, 0.8];

  return (
    <div className="w-full overflow-hidden">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={padL} y1={toYAcc(t)} x2={width - padR} y2={toYAcc(t)} stroke="#232A35" strokeWidth="1" />
            <text x={padL - 8} y={toYAcc(t) + 4} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono tabular-nums">
              {t.toFixed(1)}
            </text>
          </g>
        ))}

        <path d={accPath} fill="none" stroke="#10b981" strokeWidth="2.2" />
        <path d={brierPath} fill="none" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="3 3" />

        <text x={padL} y={height - 6} className="fill-zinc-500 text-[10px] font-mono">
          {points[0]?.date}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono">
          {points[points.length - 1]?.date}
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-zinc-400">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-4 bg-emerald-500 inline-block shrink-0" />
          <span>Cumulative Accuracy (higher is better)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-4 border-t border-dashed border-slate-400 inline-block shrink-0" />
          <span>Rolling Brier Score (lower is better)</span>
        </div>
      </div>
    </div>
  );
}

export function FootballScoreHeatmap({
  matrix,
  homeName,
  awayName,
}: {
  matrix: number[][];
  homeName: string;
  awayName: string;
}) {
  const maxGoals = 4;
  let peak = 0.01;
  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      peak = Math.max(peak, matrix[h]?.[a] ?? 0);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-zinc-400">
        <span className="truncate">Rows: {homeName} · Cols: {awayName}</span>
        <span className="font-mono shrink-0">0–4 Score Grid</span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-6 gap-1 min-w-[270px] text-xs font-mono tabular-nums">
          <div className="h-8 flex items-center justify-center text-zinc-500">H \ A</div>
          {[0, 1, 2, 3, 4].map((a) => (
            <div key={`col_${a}`} className="h-8 flex items-center justify-center text-zinc-400 font-medium">
              {a}
            </div>
          ))}

          {[0, 1, 2, 3, 4].map((h) => (
            <div key={`row_wrap_${h}`} className="contents">
              <div className="h-9 flex items-center justify-center text-zinc-400 font-medium">{h}</div>
              {[0, 1, 2, 3, 4].map((a) => {
                const p = matrix[h]?.[a] ?? 0;
                const alpha = Math.min(0.85, Math.max(0.06, (p / peak) * 0.78));
                return (
                  <div
                    key={`cell_${h}_${a}`}
                    style={{ backgroundColor: `rgba(16, 185, 129, ${alpha.toFixed(2)})` }}
                    className="h-9 rounded-xs border border-[#232A35] flex items-center justify-center text-zinc-100 text-[10px] sm:text-[11px]"
                    title={`${homeName} ${h} - ${a} ${awayName}: ${(p * 100).toFixed(1)}%`}
                  >
                    {(p * 100).toFixed(1)}%
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const MODEL_LINE_COLORS = ['#10b981', '#94a3b8', '#f59e0b'];

export function ModelComparisonTrendChart({
  models,
  metric,
}: {
  models: ModelEvaluationSummary[];
  metric: 'accuracy' | 'logLoss' | 'brierScore';
}) {
  const ready = models.filter((m) => m.status === 'ready' && m.trajectory.length > 0);
  if (ready.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-amber-300/90">
        Insufficient Data — At least 12 completed historical matches are required to plot model trends.
      </div>
    );
  }

  const width = 560;
  const height = 230;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const getValue = (pt: BacktestTrajectoryPoint) =>
    metric === 'accuracy' ? pt.rollingAccuracy : metric === 'logLoss' ? pt.cumulativeLogLoss : pt.rollingBrier;

  const allVals = ready.flatMap((m) => m.trajectory.map(getValue));
  const rawMin = metric === 'accuracy' ? Math.max(0, Math.min(...allVals) - 0.08) : Math.max(0, Math.min(...allVals) - 0.05);
  const rawMax =
    metric === 'accuracy'
      ? Math.min(1, Math.max(...allVals) + 0.08)
      : Math.max(rawMin + 0.2, Math.max(...allVals) + 0.08);

  const maxLen = Math.max(...ready.map((m) => m.trajectory.length));
  const toX = (idx: number) => (maxLen <= 1 ? padL + plotW / 2 : padL + (idx / (maxLen - 1)) * plotW);
  const toY = (v: number) => {
    const norm = (v - rawMin) / Math.max(1e-4, rawMax - rawMin);
    return padT + (1 - Math.max(0, Math.min(1, norm))) * plotH;
  };

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => rawMin + t * (rawMax - rawMin));
  const refPts = ready[0].trajectory;

  return (
    <div className="space-y-3 overflow-hidden">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {ticks.map((val, idx) => (
          <g key={idx}>
            <line x1={padL} y1={toY(val)} x2={width - padR} y2={toY(val)} stroke="#232A35" strokeWidth="1" />
            <text
              x={padL - 8}
              y={toY(val) + 4}
              textAnchor="end"
              className="fill-zinc-500 text-[10px] font-mono tabular-nums"
            >
              {metric === 'accuracy' ? `${Math.round(val * 100)}%` : val.toFixed(2)}
            </text>
          </g>
        ))}

        {ready.map((m, mIdx) => {
          const stroke = MODEL_LINE_COLORS[mIdx % MODEL_LINE_COLORS.length];
          const path = m.trajectory
            .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(getValue(pt)).toFixed(1)}`)
            .join(' ');
          return (
            <path
              key={m.modelId}
              d={path}
              fill="none"
              stroke={stroke}
              strokeWidth={m.isBestModel ? 2.4 : 1.7}
              strokeDasharray={mIdx === 2 ? '4 3' : undefined}
            />
          );
        })}

        <text x={padL} y={height - 6} className="fill-zinc-500 text-[10px] font-mono">
          {refPts[0]?.date}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono">
          {refPts[refPts.length - 1]?.date}
        </text>
      </svg>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        {ready.map((m, mIdx) => {
          const color = MODEL_LINE_COLORS[mIdx % MODEL_LINE_COLORS.length];
          const val =
            metric === 'accuracy'
              ? `${((m.accuracy ?? 0) * 100).toFixed(1)}%`
              : metric === 'logLoss'
                ? (m.logLoss ?? 0).toFixed(4)
                : (m.brierScore ?? 0).toFixed(4);
          return (
            <div key={m.modelId} className="flex items-center gap-2 text-zinc-300">
              <span className="h-0.5 w-4 inline-block" style={{ backgroundColor: color }} />
              <span className={m.isBestModel ? 'text-emerald-400 font-medium' : 'text-zinc-300'}>
                {m.modelName}
              </span>
              <span className="font-mono tabular-nums text-zinc-400">{val}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function VerifiedLiveTrendChart({ points }: { points: VerifiedTrendPoint[] }) {
  if (points.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-amber-300/90 text-center px-4">
        Insufficient Data — Record verified final results on matches with saved predictions to plot live performance trends.
      </div>
    );
  }

  const width = 520;
  const height = 200;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (idx: number) => (points.length === 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW);
  const toY = (v: number) => padT + (1 - Math.max(0, Math.min(1, v))) * plotH;

  const accPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.rollingAccuracy).toFixed(1)}`)
    .join(' ');
  const brierPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.rollingBrier).toFixed(1)}`)
    .join(' ');

  return (
    <div className="space-y-2 overflow-hidden">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {[0.25, 0.5, 0.75, 1.0].map((t) => (
          <g key={t}>
            <line x1={padL} y1={toY(t)} x2={width - padR} y2={toY(t)} stroke="#232A35" strokeWidth="1" />
            <text x={padL - 8} y={toY(t) + 4} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono tabular-nums">
              {t.toFixed(2)}
            </text>
          </g>
        ))}

        {points.length > 1 && (
          <>
            <path d={accPath} fill="none" stroke="#10b981" strokeWidth="2.2" />
            <path d={brierPath} fill="none" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="3 3" />
          </>
        )}

        {points.map((p, idx) => (
          <circle
            key={`${p.index}_${idx}`}
            cx={toX(idx)}
            cy={toY(p.rollingAccuracy)}
            r={4}
            fill={p.isCorrect ? '#10b981' : '#f59e0b'}
            stroke="#090B0E"
            strokeWidth="1.5"
          >
            <title>{`${p.date} ${p.matchLabel}: ${p.isCorrect ? 'Hit' : 'Miss'} (Cumul Acc ${(p.rollingAccuracy * 100).toFixed(1)}%)`}</title>
          </circle>
        ))}

        <text x={padL} y={height - 6} className="fill-zinc-500 text-[10px] font-mono">
          {points[0]?.date}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono">
          {points[points.length - 1]?.date}
        </text>
      </svg>

      <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-400">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-4 bg-emerald-500 inline-block" />
          <span>Verified Cumulative Accuracy</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-4 border-t border-dashed border-slate-400 inline-block" />
          <span>Verified Rolling Brier Score</span>
        </div>
      </div>
    </div>
  );
}

