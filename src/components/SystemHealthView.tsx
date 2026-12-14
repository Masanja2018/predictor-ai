import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Play,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import type { QaCheckStatus, SystemHealthReport } from '../types/predictor';
import { api } from '../lib/api';

function StatusLabel({ status }: { status: QaCheckStatus }) {
  if (status === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        PASS
      </span>
    );
  }
  if (status === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-red-400 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        FAIL
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-amber-300 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" />
      NOT TESTED
    </span>
  );
}

async function executeLiveResponsiveDomCheck(): Promise<{
  passed: boolean;
  assertionsPassed: number;
  assertionsTotal: number;
  details: string;
  evidence: string;
  durationMs: number;
}> {
  const t0 = performance.now();
  const failures: string[] = [];
  let assertionsPassed = 0;
  const assertionsTotal = 4;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isMobileViewport = vw < 1024;

  // Assertion 1: Zero horizontal page overflow at active viewport width
  const overflowPx = Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflowPx <= 1) {
    assertionsPassed++;
  } else {
    failures.push(`Horizontal overflow detected (${overflowPx}px at ${vw}x${vh})`);
  }

  // Assertion 2: Mobile drawer trigger exists & desktop/mobile header stays bounded
  const openDrawerBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Open navigation"]');
  const headerEl = document.querySelector<HTMLElement>('header');
  const headerFits = headerEl ? headerEl.getBoundingClientRect().width <= vw + 1 : false;
  if (openDrawerBtn && headerFits) {
    assertionsPassed++;
  } else {
    failures.push('Responsive header or mobile navigation toggle failed bounds check');
  }

  // Assertion 3: Interactive navigation drawer (mobile) OR full desktop sidebar routes (desktop)
  if (isMobileViewport && openDrawerBtn) {
    openDrawerBtn.click();
    await new Promise((r) => setTimeout(r, 60));
    const closeDrawerBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Close navigation"]');
    const drawerNavBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"][aria-label="Mobile navigation"] nav button'));
    const allDrawerTallEnough = drawerNavBtns.length >= 8 && drawerNavBtns.every((b) => b.getBoundingClientRect().height >= 40);
    if (closeDrawerBtn && allDrawerTallEnough) {
      assertionsPassed++;
    } else {
      failures.push(`Mobile drawer nav check failed (${drawerNavBtns.length} routes rendered)`);
    }
    if (closeDrawerBtn) {
      closeDrawerBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    }
  } else {
    const sidebarButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('aside nav button'));
    const allTallEnough =
      sidebarButtons.length >= 8 &&
      sidebarButtons.every((b) => b.getBoundingClientRect().height >= 40);
    if (allTallEnough) {
      assertionsPassed++;
    } else {
      failures.push(`Desktop sidebar nav height/count check failed (count=${sidebarButtons.length})`);
    }
  }

  // Assertion 4: All visible header/main buttons meet touch-friendly height (>=36px) & never clip viewport edge
  const visibleButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('header button, main button')).filter(
    (btn) => {
      const rect = btn.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }
  );
  const undersized = visibleButtons.filter((btn) => btn.getBoundingClientRect().height < 36);
  const clipped = visibleButtons.filter((btn) => btn.getBoundingClientRect().right > vw + 2);
  if (undersized.length === 0 && clipped.length === 0 && visibleButtons.length > 0) {
    assertionsPassed++;
  } else {
    failures.push(
      `Control bounds/touch check: ${undersized.length} undersized (<36px), ${clipped.length} clipped buttons`
    );
  }

  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  const passed = assertionsPassed === assertionsTotal;

  return {
    passed,
    assertionsPassed,
    assertionsTotal,
    details: passed
      ? `Verified zero horizontal overflow (${overflowPx}px), responsive navigation controls, and ${visibleButtons.length} visible controls on live ${vw}x${vh} DOM.`
      : failures.join('; '),
    evidence: `Viewport ${vw}x${vh} (${isMobileViewport ? 'Mobile' : 'Desktop'}) · Overflow ${overflowPx}px · ${visibleButtons.length} controls checked`,
    durationMs,
  };
}

export function SystemHealthView() {
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningServerQa, setRunningServerQa] = useState(false);
  const [runningMobileQa, setRunningMobileQa] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getSystemHealth();
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load System Health report');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReport();
  }, []);

  const handleRunFullQa = async () => {
    if (runningServerQa || runningMobileQa) return;
    setRunningServerQa(true);
    setError(null);
    try {
      await api.runSystemQa();
      const responsiveResult = await executeLiveResponsiveDomCheck();
      const updated = await api.reportMobileQaCheck(responsiveResult);
      setReport(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'QA execution failed');
    } finally {
      setRunningServerQa(false);
    }
  };

  const handleRunResponsiveCheckOnly = async () => {
    if (runningServerQa || runningMobileQa) return;
    setRunningMobileQa(true);
    setError(null);
    try {
      const responsiveResult = await executeLiveResponsiveDomCheck();
      const updated = await api.reportMobileQaCheck(responsiveResult);
      setReport(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Responsive DOM check failed');
    } finally {
      setRunningMobileQa(false);
    }
  };

  if (loading && !report) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
        <div className="h-72 bg-[#11151B] border border-[#232A35] rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#232A35] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-xl font-semibold text-zinc-100">System Health &amp; 12-Point QA Matrix</h2>
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Individual and connected workflow verification across all 3 sports, Real/Demo isolation, imports, external feeds, evaluation, SQLite durability, and responsive DOM layout.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRunResponsiveCheckOnly}
            disabled={runningServerQa || runningMobileQa}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] text-zinc-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />
            {runningMobileQa ? 'Checking DOM...' : 'Run Responsive DOM Check'}
          </button>

          <button
            type="button"
            onClick={handleRunFullQa}
            disabled={runningServerQa || runningMobileQa}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-emerald-600 hover:bg-emerald-500 text-zinc-950 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-4 h-4 shrink-0" />
            {runningServerQa ? 'Running 12-Point QA...' : 'Run Full QA Suite'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
              <div className="text-xs text-zinc-400">Features Passed</div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-400">
                {report.summary.pass} / {report.summary.total}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono tabular-nums">
                Mode:{' '}
                {report.lastRunMode === 'server_and_browser'
                  ? 'Server + Browser'
                  : report.lastRunMode === 'server_only'
                    ? 'Server E2E Only'
                    : 'Not Run Yet'}
              </div>
            </div>

            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
              <div className="text-xs text-zinc-400">Features Failed</div>
              <div
                className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
                  report.summary.fail > 0 ? 'text-red-400' : 'text-zinc-100'
                }`}
              >
                {report.summary.fail}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {report.summary.fail === 0 ? 'Zero reproducible failures' : 'Action required'}
              </div>
            </div>

            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
              <div className="text-xs text-zinc-400">Not Tested</div>
              <div
                className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
                  report.summary.notTested > 0 ? 'text-amber-300' : 'text-zinc-100'
                }`}
              >
                {report.summary.notTested}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1">
                {report.summary.notTested > 0
                  ? 'Never marked PASS without test execution'
                  : 'All 12 QA checks executed'}
              </div>
            </div>

            <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4">
              <div className="text-xs text-zinc-400">Data Integrity Preserved</div>
              <div
                className={`mt-1 text-lg font-semibold ${
                  report.dataIntegrityPreserved ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {report.dataIntegrityPreserved ? 'Verified Intact' : 'Mismatch Detected'}
              </div>
              <div className="text-[11px] text-zinc-500 mt-1 font-mono tabular-nums">
                {report.dbSnapshot.matches} matches · {report.dbSnapshot.predictions} preds ·{' '}
                {report.dbSnapshot.competitors} competitors
              </div>
            </div>
          </div>

          <div className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232A35] pb-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">Feature Verification Matrix (12 Checks)</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Status reflects actual executed assertions only. QA test fixtures are isolated and cleaned up after each run.
                </p>
              </div>
              <div className="text-xs text-zinc-400 font-mono tabular-nums">
                {report.generatedAt
                  ? `Last Run: ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC`
                  : 'Last Run: Never'}
              </div>
            </div>

            {/* Responsive Table on md+ / Clean Stacked List on Mobile */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#232A35] text-zinc-400">
                  <tr>
                    <th className="py-2.5 pr-4 font-medium">Feature</th>
                    <th className="py-2.5 pr-4 font-medium">Category</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Assertions</th>
                    <th className="py-2.5 pr-4 font-medium text-right">Duration</th>
                    <th className="py-2.5 font-medium">Verification Details &amp; Evidence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#232A35]/70">
                  {report.checks.map((c) => (
                    <tr key={c.id} className="hover:bg-[#171C24]/60 align-top">
                      <td className="py-3.5 pr-4 font-medium text-zinc-100 whitespace-nowrap">
                        {c.feature}
                      </td>
                      <td className="py-3.5 pr-4 text-zinc-400 whitespace-nowrap">{c.category}</td>
                      <td className="py-3.5 pr-4">
                        <StatusLabel status={c.status} />
                      </td>
                      <td className="py-3.5 pr-4 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                        {c.assertionsPassed} / {c.assertionsTotal}
                      </td>
                      <td className="py-3.5 pr-4 text-right font-mono tabular-nums text-zinc-400 whitespace-nowrap">
                        {c.durationMs !== null ? `${c.durationMs} ms` : '—'}
                      </td>
                      <td className="py-3.5 text-zinc-300 space-y-1">
                        <div>{c.details}</div>
                        {c.evidence && (
                          <div className="text-[11px] font-mono tabular-nums text-emerald-400/90">
                            {c.evidence}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-[#232A35]">
              {report.checks.map((c) => (
                <div key={c.id} className="py-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-zinc-100">{c.feature}</div>
                      <div className="text-[11px] text-zinc-500">{c.category}</div>
                    </div>
                    <StatusLabel status={c.status} />
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">{c.details}</p>
                  {c.evidence && (
                    <div className="text-[11px] font-mono tabular-nums text-emerald-400/90">
                      {c.evidence}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 font-mono tabular-nums pt-1">
                    <span>
                      Assertions: {c.assertionsPassed} / {c.assertionsTotal}
                    </span>
                    <span>{c.durationMs !== null ? `${c.durationMs} ms` : 'Not Run'}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
