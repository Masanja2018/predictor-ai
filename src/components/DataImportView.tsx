import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileCheck2,
  FileUp,
  Globe,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  DataQualityReport,
  DatasetSourceLog,
  ExternalProviderInfo,
  ImportReport,
  MatchRecord,
  Sport,
  SportDatasetSummary,
} from '../types/predictor';
import { api } from '../lib/api';
import { BackupRestorePanel } from './BackupRestorePanel';

const SAMPLE_CSV_FOOTBALL = `sport,league,matchDate,homeName,awayName,homeScore,awayScore,homeXg,awayXg,homeRestDays,awayRestDays
football,La Liga,2026-11-10,Real Madrid,FC Barcelona,2,1,1.95,1.35,4,4
football,La Liga,2026-11-17,Atletico Madrid,Real Madrid,1,1,1.18,1.42,5,3
football,La Liga,2026-11-24,FC Barcelona,Atletico Madrid,3,1,2.45,0.92,6,4
football,La Liga,2026-12-20,Real Madrid,Atletico Madrid,,,,,5,4`;

const SAMPLE_CSV_BASKETBALL = `sport,league,matchDate,homeName,awayName,homeScore,awayScore,homeRestDays,awayRestDays,totalPointsLine
basketball,EuroLeague,2026-11-12,Olympiacos,Real Madrid Baloncesto,84,79,3,2,162.5
basketball,EuroLeague,2026-11-19,Fenerbahce,Olympiacos,76,81,2,3,160.5
basketball,EuroLeague,2026-12-21,Real Madrid Baloncesto,Fenerbahce,,,2,2,164.5`;

const SAMPLE_CSV_TENNIS = `sport,league,matchDate,homeName,awayName,homeScore,awayScore,surface,bestOf,setScores,totalGamesLine
tennis,ATP Challenger,2026-11-15,Matteo Berrettini,Lorenzo Musetti,2,1,Hard,3,"6-4, 4-6, 6-3",22.5
tennis,ATP Challenger,2026-12-21,Lorenzo Musetti,Matteo Berrettini,,,Clay,3,,22.5`;

const SAMPLE_JSON_BY_SPORT: Record<Sport, string> = {
  football: JSON.stringify(
    [
      {
        sport: 'football',
        league: 'Serie A',
        matchDate: '2026-11-08',
        homeName: 'Inter Milan',
        awayName: 'AC Milan',
        homeScore: 2,
        awayScore: 1,
        homeXg: 1.88,
        awayXg: 1.04,
        homeRestDays: 5,
        awayRestDays: 4,
      },
      {
        sport: 'football',
        league: 'Serie A',
        matchDate: '2026-12-22',
        homeName: 'AC Milan',
        awayName: 'Inter Milan',
        homeScore: null,
        awayScore: null,
        homeRestDays: 4,
        awayRestDays: 4,
      },
    ],
    null,
    2
  ),
  basketball: JSON.stringify(
    [
      {
        sport: 'basketball',
        league: 'NBA',
        matchDate: '2026-11-14',
        homeName: 'Boston Celtics',
        awayName: 'New York Knicks',
        homeScore: 118,
        awayScore: 109,
        homeRestDays: 2,
        awayRestDays: 2,
        totalPointsLine: 223.5,
      },
      {
        sport: 'basketball',
        league: 'NBA',
        matchDate: '2026-12-23',
        homeName: 'New York Knicks',
        awayName: 'Boston Celtics',
        homeScore: null,
        awayScore: null,
        homeRestDays: 1,
        awayRestDays: 2,
        totalPointsLine: 224.5,
      },
    ],
    null,
    2
  ),
  tennis: JSON.stringify(
    [
      {
        sport: 'tennis',
        league: 'ATP 500',
        matchDate: '2026-11-16',
        homeName: 'Jannik Sinner',
        awayName: 'Alexander Zverev',
        homeScore: 2,
        awayScore: 0,
        surface: 'Hard',
        bestOf: 3,
        setScores: '6-4, 6-3',
        totalGamesLine: 21.5,
      },
      {
        sport: 'tennis',
        league: 'ATP 500',
        matchDate: '2026-12-24',
        homeName: 'Alexander Zverev',
        awayName: 'Jannik Sinner',
        homeScore: null,
        awayScore: null,
        surface: 'Hard',
        bestOf: 3,
        totalGamesLine: 22.5,
      },
    ],
    null,
    2
  ),
};

function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  return `${normalized.slice(0, 19).replace('T', ' ')} UTC`;
}

function readinessTone(readiness: SportDatasetSummary['real']['readiness']): string {
  if (readiness === 'ready') return 'text-emerald-400';
  if (readiness === 'baseline_ready') return 'text-amber-300';
  return 'text-zinc-400';
}

export function DataImportView({ onDataChanged }: { onDataChanged: () => void }) {
  const [activeSport, setActiveSport] = useState<Sport>('football');
  const [datasetTierFilter, setDatasetTierFilter] = useState<'all' | 'real' | 'demo'>('all');

  // Quality report + separate sport dataset records
  const [qualityReport, setQualityReport] = useState<DataQualityReport | null>(null);
  const [qualityLoading, setQualityLoading] = useState(true);
  const [qualityError, setQualityError] = useState<string | null>(null);
  const [sportMatches, setSportMatches] = useState<MatchRecord[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(false);

  // External free sports data providers
  const [providers, setProviders] = useState<ExternalProviderInfo[]>([]);
  const [selectedFeeds, setSelectedFeeds] = useState<Record<string, string>>({});
  const [syncingProviderId, setSyncingProviderId] = useState<string | null>(null);
  const [providerMessage, setProviderMessage] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);

  // Import state
  const [format, setFormat] = useState<'csv' | 'json'>('csv');
  const [defaultSport, setDefaultSport] = useState<Sport | 'auto'>('auto');
  const [sourceLabel, setSourceLabel] = useState('');
  const [payload, setPayload] = useState(SAMPLE_CSV_FOOTBALL);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportReport | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Manual single match state
  const [sport, setSport] = useState<Sport>('football');
  const [league, setLeague] = useState('Custom Competition');
  const [matchDate, setMatchDate] = useState('2026-12-20');
  const [homeName, setHomeName] = useState('');
  const [awayName, setAwayName] = useState('');
  const [homeScore, setHomeScore] = useState('');
  const [awayScore, setAwayScore] = useState('');
  const [surface, setSurface] = useState<'Hard' | 'Clay' | 'Grass'>('Hard');
  const [bestOf, setBestOf] = useState('3');
  const [manualMessage, setManualMessage] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [savingManual, setSavingManual] = useState(false);

  const [demoActionMsg, setDemoActionMsg] = useState<string | null>(null);

  const loadQualityAndProviders = useCallback(async () => {
    setQualityLoading(true);
    setQualityError(null);
    try {
      const [report, providerList] = await Promise.all([
        api.getDataQualityReport(),
        api.getExternalProviders(),
      ]);
      setQualityReport(report);
      setProviders(providerList);
      setSelectedFeeds((prev) => {
        const next = { ...prev };
        for (const p of providerList) {
          if (!next[p.id] && p.feeds.length > 0) {
            next[p.id] = p.feeds[0].id;
          }
        }
        return next;
      });
    } catch (err) {
      setQualityError(err instanceof Error ? err.message : 'Failed to load data quality report');
    } finally {
      setQualityLoading(false);
    }
  }, []);

  const loadSportMatches = useCallback(async () => {
    setMatchesLoading(true);
    try {
      const rows = await api.getMatches({
        sport: activeSport,
        dataSource: datasetTierFilter,
      });
      setSportMatches(rows);
    } catch {
      setSportMatches([]);
    } finally {
      setMatchesLoading(false);
    }
  }, [activeSport, datasetTierFilter]);

  useEffect(() => {
    loadQualityAndProviders();
  }, [loadQualityAndProviders]);

  useEffect(() => {
    loadSportMatches();
  }, [loadSportMatches]);

  const refreshAll = async () => {
    await Promise.all([loadQualityAndProviders(), loadSportMatches()]);
    onDataChanged();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.json')) {
      setFormat('json');
    } else {
      setFormat('csv');
    }
    if (!sourceLabel.trim()) {
      setSourceLabel(`File Upload: ${file.name}`);
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPayload(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const runImport = async (dryRun: boolean) => {
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const res = await api.importData(format, payload, {
        dryRun,
        defaultSport: defaultSport === 'auto' ? undefined : defaultSport,
        sourceDetail: sourceLabel.trim() || undefined,
      });
      setImportResult(res);
      if (!dryRun && res.importedCount > 0) {
        await refreshAll();
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Import validation failed');
    } finally {
      setImporting(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runImport(false);
  };

  const handleSyncProvider = async (providerId: string) => {
    const feedId = selectedFeeds[providerId];
    if (!feedId) return;
    setSyncingProviderId(providerId);
    setProviderError(null);
    setProviderMessage(null);
    try {
      const res = await api.syncExternalProvider(providerId, feedId);
      setProviderMessage(
        `${res.provider.name} (${res.feed.league}): ${res.report.importedCount} imported, ${res.report.duplicateCount} duplicates skipped, ${res.report.invalidCount} validation issues rejected.`
      );
      await refreshAll();
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Provider sync failed');
      await loadQualityAndProviders();
    } finally {
      setSyncingProviderId(null);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingManual(true);
    setManualError(null);
    setManualMessage(null);
    try {
      const res = await api.createMatch({
        sport,
        league,
        matchDate,
        homeName,
        awayName,
        homeScore: homeScore === '' ? null : Number(homeScore),
        awayScore: awayScore === '' ? null : Number(awayScore),
        surface: sport === 'tennis' ? surface : null,
        bestOf: sport === 'tennis' ? Number(bestOf) : null,
        dataSource: 'manual',
      });
      setManualMessage(
        `Saved Real Entry (${res.match.homeName} vs ${res.match.awayName}) and generated statistical prediction.`
      );
      setHomeName('');
      setAwayName('');
      setHomeScore('');
      setAwayScore('');
      await refreshAll();
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Failed to create match');
    } finally {
      setSavingManual(false);
    }
  };

  const handleResetDemo = async () => {
    setDemoActionMsg(null);
    setQualityError(null);
    try {
      const res = await api.resetDemo();
      setDemoActionMsg(`Demo dataset restored (${res.insertedMatches} matches). Imported real records preserved.`);
      await refreshAll();
    } catch (err) {
      setQualityError(err instanceof Error ? err.message : 'Failed to reset demo dataset');
    }
  };

  const handleClearDemo = async () => {
    setDemoActionMsg(null);
    setQualityError(null);
    try {
      await api.clearDemo();
      setDemoActionMsg('Demo dataset removed. Only imported and manual real records remain.');
      await refreshAll();
    } catch (err) {
      setQualityError(err instanceof Error ? err.message : 'Failed to clear demo dataset');
    }
  };

  const sportList: Sport[] = ['football', 'basketball', 'tennis'];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-[#232A35] pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-zinc-100">
            Data Management, Quality Report &amp; External Providers
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Separate Football, Basketball, and Tennis datasets with strict validation, duplicate rejection, provenance tracking, and zero-cost open feeds
          </p>
        </div>

        <button
          type="button"
          onClick={refreshAll}
          className="inline-flex items-center gap-2 px-3 py-2 min-h-[44px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] text-zinc-200 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${qualityLoading ? 'animate-spin' : ''}`} />
          Refresh Quality Report
        </button>
      </div>

      {/* Backup, Restore & Storage Architecture Audit */}
      <BackupRestorePanel onRestored={refreshAll} />

      {/* SECTION 1: Data Quality Report per Sport */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Sport Data Quality &amp; Usable Historical Coverage Report
            </h3>
          </div>
          {qualityReport && (
            <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
              Report generated {formatUtcTimestamp(qualityReport.generatedAt)}
            </span>
          )}
        </div>

        {qualityError && (
          <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
            {qualityError}
          </div>
        )}

        {qualityReport && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {sportList.map((sp) => {
              const summary = qualityReport.sports[sp];
              const isSelected = activeSport === sp;
              return (
                <div
                  key={sp}
                  className={`bg-[#11151B] border rounded-lg p-5 space-y-4 transition-colors ${
                    isSelected ? 'border-emerald-500/60' : 'border-[#232A35]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">{summary.label} Dataset</div>
                      <div className={`text-xs font-medium mt-0.5 ${readinessTone(summary.real.readiness)}`}>
                        {summary.real.readinessLabel}
                      </div>
                    </div>
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setActiveSport(sp)}
                      className={`px-3 py-2 min-h-[40px] text-xs rounded-md border cursor-pointer whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-emerald-600 text-zinc-950 border-emerald-500 font-semibold'
                          : 'bg-[#090B0E] text-zinc-300 border-[#232A35] hover:border-emerald-500/50'
                      }`}
                    >
                      {isSelected ? 'Active Sport' : 'Inspect'}
                    </button>
                  </div>

                  {/* Real vs Demo separation */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#1D232D] text-xs">
                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-2.5">
                      <div className="text-[11px] text-emerald-400 font-medium">Real Data (Usable)</div>
                      <div className="text-lg font-mono font-semibold text-zinc-100 tabular-nums mt-0.5">
                        {summary.real.completedUsable}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono tabular-nums">
                        {summary.real.scheduledUpcoming} scheduled · {summary.real.competitorsCount} teams/players
                      </div>
                    </div>

                    <div className="bg-[#090B0E] border border-[#1E242E] rounded-md p-2.5">
                      <div className="text-[11px] text-amber-300 font-medium">Demo Data (Isolated)</div>
                      <div className="text-lg font-mono font-semibold text-zinc-100 tabular-nums mt-0.5">
                        {summary.demo.completedUsable}
                      </div>
                      <div className="text-[11px] text-zinc-400 font-mono tabular-nums">
                        {summary.demo.scheduledUpcoming} scheduled · {summary.demo.competitorsCount} teams/players
                      </div>
                    </div>
                  </div>

                  {/* Optional feature coverage for Real Data */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-400">Real Core Completeness</span>
                      <span className="font-mono text-zinc-200 tabular-nums">{summary.real.completenessPct}%</span>
                    </div>
                    {summary.real.optionalCoverage.map((cov) => (
                      <div key={cov.field} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>{cov.label}</span>
                          <span className="font-mono tabular-nums">
                            {cov.populated}/{cov.total} ({cov.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#090B0E] rounded-sm overflow-hidden">
                          <div
                            className="h-full bg-emerald-500/80"
                            style={{ width: `${cov.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Provenance & Last Updated */}
                  <div className="pt-2 border-t border-[#1D232D] text-[11px] text-zinc-400 space-y-1">
                    <div className="flex justify-between gap-2">
                      <span>Real Date Span</span>
                      <span className="font-mono text-zinc-300 tabular-nums">
                        {summary.real.earliestDate && summary.real.latestDate
                          ? `${summary.real.earliestDate} to ${summary.real.latestDate}`
                          : 'No real matches yet'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span>Real Last Update</span>
                      <span className="font-mono text-zinc-300 tabular-nums">
                        {formatUtcTimestamp(summary.real.lastUpdatedAt)}
                      </span>
                    </div>
                    <div className="pt-1 text-zinc-400">
                      <span className="text-zinc-500">Real Sources: </span>
                      {summary.real.sources.length > 0 ? summary.real.sources.join(' · ') : 'None yet'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 2: CSV / JSON Import + Validation + Duplicate Detection + Manual Entry */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 min-w-0 bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileUp className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-sm font-semibold text-zinc-100">
                CSV &amp; JSON Historical Data Import
              </h3>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
              {(['csv', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`px-3 py-2 min-h-[40px] text-xs uppercase font-mono rounded-sm cursor-pointer ${
                    format === fmt ? 'bg-emerald-600 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            Every row is strictly validated for sport, calendar date, distinct competitors, league, valid score pairs, and duplicate collisions before insertion. Missing optional stats (e.g. xG, rest days, surface) are flagged transparently and never fabricated.
          </p>

          {/* Sport Templates (CSV & JSON) + File Upload */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-500 w-full sm:w-auto">Templates:</span>
            {(['football', 'basketball', 'tennis'] as const).map((sp) => (
              <button
                key={`csv-${sp}`}
                type="button"
                onClick={() => {
                  setFormat('csv');
                  setDefaultSport(sp);
                  setPayload(
                    sp === 'football'
                      ? SAMPLE_CSV_FOOTBALL
                      : sp === 'basketball'
                        ? SAMPLE_CSV_BASKETBALL
                        : SAMPLE_CSV_TENNIS
                  );
                }}
                className="px-3 py-2 min-h-[40px] rounded-md bg-[#171C24] hover:bg-[#1E2530] text-zinc-200 cursor-pointer capitalize"
              >
                {sp} CSV
              </button>
            ))}
            {(['football', 'basketball', 'tennis'] as const).map((sp) => (
              <button
                key={`json-${sp}`}
                type="button"
                onClick={() => {
                  setFormat('json');
                  setDefaultSport(sp);
                  setPayload(SAMPLE_JSON_BY_SPORT[sp]);
                }}
                className="px-3 py-2 min-h-[40px] rounded-md bg-[#090B0E] border border-[#232A35] hover:border-emerald-500/50 text-zinc-300 cursor-pointer capitalize"
              >
                {sp} JSON
              </button>
            ))}

            <label className="sm:ml-auto px-3 py-2 min-h-[40px] inline-flex items-center rounded-md bg-[#090B0E] border border-[#232A35] hover:border-emerald-500/60 text-zinc-200 cursor-pointer">
              Upload .csv / .json
              <input
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400 block">Fallback Sport (if rows omit sport column)</span>
              <select
                value={defaultSport}
                onChange={(e) => setDefaultSport(e.target.value as Sport | 'auto')}
                className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                <option value="auto">Require sport in each row</option>
                <option value="football">Football</option>
                <option value="basketball">Basketball</option>
                <option value="tennis">Tennis</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Source Attribution Label (optional)</span>
              <input
                type="text"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                placeholder="e.g. Official Club CSV Export"
                className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
              />
            </label>
          </div>

          <form onSubmit={handleImportSubmit} className="space-y-3">
            <textarea
              rows={9}
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              className="w-full p-3 rounded-md bg-[#090B0E] border border-[#232A35] text-xs font-mono text-zinc-200 focus:outline-none focus:border-emerald-500"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={importing}
                onClick={() => runImport(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] disabled:opacity-50 text-zinc-200 transition-colors cursor-pointer"
              >
                <FileCheck2 className="w-4 h-4 text-emerald-400" />
                {importing ? 'Checking...' : 'Validate Only (Dry Run)'}
              </button>

              <button
                type="submit"
                disabled={importing}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 transition-colors cursor-pointer"
              >
                {importing ? 'Validating & Importing...' : 'Validate & Import Into Database'}
              </button>
            </div>
          </form>

          {importError && (
            <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
              {importError}
            </div>
          )}

          {importResult && (
            <div className="p-4 rounded-md bg-[#090B0E] border border-[#232A35] text-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4" />
                  {importResult.dryRun ? 'Validation Dry Run Complete (0 records written)' : 'Import Completed'}
                </div>
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  {importResult.sourceLabel} · {formatUtcTimestamp(importResult.importedAt)}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
                <div className="p-2 rounded bg-[#11151B] border border-[#1E242E]">
                  <div className="text-zinc-400">Total Rows</div>
                  <div className="text-sm font-mono font-semibold text-zinc-100 tabular-nums">{importResult.totalRows}</div>
                </div>
                <div className="p-2 rounded bg-[#11151B] border border-[#1E242E]">
                  <div className="text-zinc-400">Valid</div>
                  <div className="text-sm font-mono font-semibold text-emerald-400 tabular-nums">{importResult.validCount}</div>
                </div>
                <div className="p-2 rounded bg-[#11151B] border border-[#1E242E]">
                  <div className="text-zinc-400">Imported</div>
                  <div className="text-sm font-mono font-semibold text-emerald-300 tabular-nums">{importResult.importedCount}</div>
                </div>
                <div className="p-2 rounded bg-[#11151B] border border-[#1E242E]">
                  <div className="text-zinc-400">Duplicates</div>
                  <div className="text-sm font-mono font-semibold text-amber-300 tabular-nums">{importResult.duplicateCount}</div>
                </div>
                <div className="p-2 rounded bg-[#11151B] border border-[#1E242E]">
                  <div className="text-zinc-400">Rejected</div>
                  <div className="text-sm font-mono font-semibold text-red-300 tabular-nums">{importResult.invalidCount}</div>
                </div>
              </div>

              {importResult.missingOptionalCount > 0 && (
                <div className="text-[11px] text-zinc-400">
                  Missing optional fields detected in{' '}
                  <span className="font-mono text-zinc-200">{importResult.missingOptionalCount}</span> row(s); imported without inventing values.
                </div>
              )}

              {importResult.issues.length > 0 && (
                <div className="max-h-44 overflow-y-auto space-y-1.5 pt-1 border-t border-[#1D232D]">
                  {importResult.issues.slice(0, 20).map((issue, idx) => (
                    <div
                      key={`${issue.rowNumber}-${issue.field}-${idx}`}
                      className={`text-[11px] font-mono ${
                        issue.type === 'validation_error'
                          ? 'text-red-300'
                          : issue.type === 'duplicate'
                            ? 'text-amber-300'
                            : 'text-zinc-400'
                      }`}
                    >
                      Row {issue.rowNumber} [{issue.type}] ({issue.field}): {issue.message}
                    </div>
                  ))}
                  {importResult.issues.length > 20 && (
                    <div className="text-[11px] text-zinc-500">
                      Showing first 20 of {importResult.issues.length} notices.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right column: Single Match + Demo Management */}
        <div className="xl:col-span-5 min-w-0 space-y-6">
          <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <PlusCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <h3 className="text-sm font-semibold text-zinc-100">Log Single Real Match or Fixture</h3>
            </div>

            <form onSubmit={handleManualSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 block">Sport</span>
                  <select
                    value={sport}
                    onChange={(e) => setSport(e.target.value as Sport)}
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="football">Football</option>
                    <option value="basketball">Basketball</option>
                    <option value="tennis">Tennis</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-zinc-400 block">Match Date</span>
                  <input
                    type="date"
                    required
                    value={matchDate}
                    onChange={(e) => setMatchDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="text-zinc-400 block">League / Tournament</span>
                <input
                  type="text"
                  required
                  value={league}
                  onChange={(e) => setLeague(e.target.value)}
                  className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 block">{sport === 'tennis' ? 'Player A' : 'Home Team'}</span>
                  <input
                    type="text"
                    required
                    value={homeName}
                    onChange={(e) => setHomeName(e.target.value)}
                    placeholder="e.g. Arsenal FC"
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-zinc-400 block">{sport === 'tennis' ? 'Player B' : 'Away Team'}</span>
                  <input
                    type="text"
                    required
                    value={awayName}
                    onChange={(e) => setAwayName(e.target.value)}
                    placeholder="e.g. Liverpool FC"
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                  />
                </label>
              </div>

              {sport === 'tennis' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-zinc-400 block">Surface</span>
                    <select
                      value={surface}
                      onChange={(e) => setSurface(e.target.value as 'Hard' | 'Clay' | 'Grass')}
                      className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                    >
                      <option value="Hard">Hard</option>
                      <option value="Clay">Clay</option>
                      <option value="Grass">Grass</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-zinc-400 block">Format</span>
                    <select
                      value={bestOf}
                      onChange={(e) => setBestOf(e.target.value)}
                      className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                    >
                      <option value="3">Best of 3 Sets</option>
                      <option value="5">Best of 5 Sets</option>
                    </select>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 block">Final Score Home (optional)</span>
                  <input
                    type="number"
                    min="0"
                    value={homeScore}
                    onChange={(e) => setHomeScore(e.target.value)}
                    placeholder="Leave blank if upcoming"
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-zinc-400 block">Final Score Away (optional)</span>
                  <input
                    type="number"
                    min="0"
                    value={awayScore}
                    onChange={(e) => setAwayScore(e.target.value)}
                    placeholder="Leave blank if upcoming"
                    className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#090B0E] border border-[#232A35] text-zinc-100 font-mono focus:outline-none focus:border-emerald-500"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={savingManual}
                className="w-full py-2.5 min-h-[44px] text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 transition-colors cursor-pointer"
              >
                {savingManual ? 'Saving & Modeling...' : 'Save Real Match & Generate Prediction'}
              </button>
            </form>

            {manualError && (
              <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                {manualError}
              </div>
            )}
            {manualMessage && (
              <div className="p-3 rounded-md bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200">
                {manualMessage}
              </div>
            )}
          </section>

          <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-zinc-400" />
              <h3 className="text-sm font-semibold text-zinc-100">Demo Dataset Isolation</h3>
            </div>
            <p className="text-xs text-zinc-400">
              The built-in Demo Dataset is strictly tagged for testing and never mixed silently with imported real fixtures. Existing predictions and imported records remain preserved.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleResetDemo}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] text-zinc-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Demo Dataset
              </button>
              <button
                type="button"
                onClick={handleClearDemo}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-md bg-[#090B0E] hover:bg-red-950/40 border border-[#232A35] hover:border-red-800/60 text-zinc-300 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Demo Data
              </button>
            </div>
            {demoActionMsg && <p className="text-xs text-emerald-400 pt-1">{demoActionMsg}</p>}
          </section>
        </div>
      </div>

      {/* SECTION 3: Free External Sports Data Providers */}
      <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                Free External Sports Data Providers (No Paid API Keys)
              </h3>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Connects to open public sports feeds using identical validation and duplicate rejection. Never invents fallback rows if a feed returns empty or offline.
            </p>
          </div>
          <span className="text-[11px] font-mono text-emerald-400">Free / Open-Source Only</span>
        </div>

        {providerError && (
          <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{providerError}</span>
          </div>
        )}

        {providerMessage && (
          <div className="p-3 rounded-md bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200">
            {providerMessage}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {providers.map((provider) => {
            const activeFeedId = selectedFeeds[provider.id] ?? provider.feeds[0]?.id ?? '';
            const activeFeed = provider.feeds.find((f) => f.id === activeFeedId) ?? provider.feeds[0];
            const isSyncing = syncingProviderId === provider.id;

            return (
              <div
                key={provider.id}
                className="bg-[#090B0E] border border-[#232A35] rounded-lg p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-semibold text-zinc-100">{provider.name}</div>
                    <span className="text-[11px] font-mono text-emerald-400 shrink-0">Free Tier</span>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{provider.description}</p>
                  <div className="text-[11px] text-zinc-500">
                    Sports: {provider.supportedSports.join(' · ')}
                  </div>
                  <div className="text-[11px] text-zinc-500">{provider.attribution}</div>
                </div>

                <div className="space-y-2.5">
                  <label className="block space-y-1 text-xs">
                    <span className="text-zinc-400 block">Select Public Feed</span>
                    <select
                      value={activeFeedId}
                      onChange={(e) =>
                        setSelectedFeeds((prev) => ({ ...prev, [provider.id]: e.target.value }))
                      }
                      className="w-full px-3 py-2 min-h-[44px] rounded-md bg-[#11151B] border border-[#232A35] text-zinc-100 focus:outline-none focus:border-emerald-500"
                    >
                      {provider.feeds.map((feed) => (
                        <option key={feed.id} value={feed.id}>
                          [{feed.sport.toUpperCase()}] {feed.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  {activeFeed && (
                    <p className="text-[11px] text-zinc-500">{activeFeed.description}</p>
                  )}

                  <button
                    type="button"
                    disabled={Boolean(syncingProviderId)}
                    onClick={() => handleSyncProvider(provider.id)}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] disabled:opacity-50 text-zinc-100 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-emerald-400' : ''}`} />
                    {isSyncing ? 'Fetching & Validating...' : 'Sync Free Feed'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Source Sync Audit History */}
        {qualityReport && qualityReport.recentSyncs.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[#1D232D]">
            <h4 className="text-xs font-semibold text-zinc-200">Recent Source Updates &amp; Sync Audit Log</h4>
            <div className="md:hidden divide-y divide-[#1D232D]">
              {qualityReport.recentSyncs.map((log: DatasetSourceLog) => (
                <div key={log.id} className="py-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-zinc-200 capitalize">{log.sport} · {log.providerName}</span>
                    <span className={log.dataTier === 'real' ? 'text-emerald-400' : 'text-amber-300'}>
                      {log.dataTier === 'real' ? 'Real Data' : 'Demo'}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-400">{log.leagueOrFeed}</div>
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    <span className="text-zinc-300">{log.recordsImported}/{log.duplicatesSkipped}/{log.validationRejected}</span>
                    <span className={log.status === 'error' ? 'text-red-300' : log.status === 'partial' || log.status === 'empty' ? 'text-amber-300' : 'text-emerald-400'}>
                      {log.status}
                    </span>
                    <span className="text-zinc-500">{formatUtcTimestamp(log.lastUpdatedAt)}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#232A35] text-[11px] text-zinc-500">
                    <th className="py-2 pr-3 font-medium">Sport</th>
                    <th className="py-2 pr-3 font-medium">Source / Provider</th>
                    <th className="py-2 pr-3 font-medium">Feed / Dataset</th>
                    <th className="py-2 pr-3 font-medium">Tier</th>
                    <th className="py-2 pr-3 font-medium">Imported / Dup / Rejected</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D232D]">
                  {qualityReport.recentSyncs.map((log: DatasetSourceLog) => (
                    <tr key={log.id} className="text-zinc-300">
                      <td className="py-2 pr-3 capitalize">{log.sport}</td>
                      <td className="py-2 pr-3 font-medium text-zinc-200">{log.providerName}</td>
                      <td className="py-2 pr-3 text-zinc-400">{log.leagueOrFeed}</td>
                      <td className={`py-2 pr-3 ${log.dataTier === 'real' ? 'text-emerald-400' : 'text-amber-300'}`}>
                        {log.dataTier === 'real' ? 'Real Data' : 'Demo'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums">
                        {log.recordsImported} / {log.duplicatesSkipped} / {log.validationRejected}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={
                            log.status === 'error'
                              ? 'text-red-300'
                              : log.status === 'partial' || log.status === 'empty'
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }
                        >
                          {log.status}
                        </span>
                        {log.errorMessage ? ` · ${log.errorMessage}` : ''}
                      </td>
                      <td className="py-2 font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                        {formatUtcTimestamp(log.lastUpdatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 4: Separate Sport Dataset Provenance Inspector */}
      <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Separate Sport Dataset Provenance Browser
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Inspect stored matches per sport with explicit Data Tier (Real vs Demo), Source Attribution, and Last Update Timestamp
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 max-w-full">
            <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
              {sportList.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setActiveSport(sp)}
                  className={`px-3 py-2 min-h-[40px] text-xs capitalize rounded-sm cursor-pointer ${
                    activeSport === sp ? 'bg-emerald-600 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {sp}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#090B0E] border border-[#232A35] rounded-md">
              {([
                { id: 'all', label: 'All Tiers' },
                { id: 'real', label: 'Real Only' },
                { id: 'demo', label: 'Demo Only' },
              ] as const).map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setDatasetTierFilter(tier.id)}
                  className={`px-2.5 py-2 min-h-[40px] text-xs rounded-sm cursor-pointer ${
                    datasetTierFilter === tier.id
                      ? 'bg-[#1C232E] text-emerald-300 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tier.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {matchesLoading ? (
          <div className="text-xs text-zinc-400 py-6 text-center">Loading {activeSport} dataset...</div>
        ) : sportMatches.length === 0 ? (
          <div className="text-xs text-zinc-400 py-8 text-center border border-dashed border-[#232A35] rounded-md">
            No {datasetTierFilter === 'all' ? '' : `${datasetTierFilter} `}records stored for {activeSport} yet.
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-[#1D232D]">
              {sportMatches.slice(0, 35).map((m) => {
                const isDemo = m.dataSource === 'demo';
                const sourceName =
                  m.sourceDetail ||
                  (isDemo
                    ? 'Built-in Demo Dataset'
                    : m.dataSource === 'manual'
                      ? 'Manual Real Entry'
                      : 'Imported Real Dataset');
                return (
                  <div key={m.id} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono tabular-nums text-zinc-400">{m.matchDate} · {m.league}</span>
                      <span className={isDemo ? 'text-amber-300 font-medium' : 'text-emerald-400 font-medium'}>
                        {isDemo ? 'Demo' : 'Real Data'}
                      </span>
                    </div>
                    <div className="font-medium text-zinc-100">
                      {m.homeName} <span className="text-zinc-500">vs</span> {m.awayName}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="font-mono tabular-nums text-zinc-200">
                        {m.status === 'completed' && m.homeScore !== null && m.awayScore !== null
                          ? `${m.homeScore} - ${m.awayScore}`
                          : 'Scheduled'}
                      </span>
                      <span className="truncate">{sourceName}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#232A35] text-[11px] text-zinc-500">
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium">Competition</th>
                    <th className="py-2 pr-3 font-medium">Matchup</th>
                    <th className="py-2 pr-3 font-medium">Score / Status</th>
                    <th className="py-2 pr-3 font-medium">Tier</th>
                    <th className="py-2 pr-3 font-medium">Source</th>
                    <th className="py-2 font-medium">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1D232D]">
                  {sportMatches.slice(0, 35).map((m) => {
                    const isDemo = m.dataSource === 'demo';
                    const sourceName =
                      m.sourceDetail ||
                      (isDemo
                        ? 'Built-in Demo Dataset'
                        : m.dataSource === 'manual'
                          ? 'Manual Real Entry'
                          : 'Imported Real Dataset');
                    return (
                      <tr key={m.id} className="text-zinc-300">
                        <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">{m.matchDate}</td>
                        <td className="py-2.5 pr-3 text-zinc-400">{m.league}</td>
                        <td className="py-2.5 pr-3 font-medium text-zinc-100">
                          {m.homeName} <span className="text-zinc-500">vs</span> {m.awayName}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums whitespace-nowrap">
                          {m.status === 'completed' && m.homeScore !== null && m.awayScore !== null
                            ? `${m.homeScore} - ${m.awayScore}`
                            : 'Scheduled'}
                        </td>
                        <td className={`py-2.5 pr-3 font-medium whitespace-nowrap ${isDemo ? 'text-amber-300' : 'text-emerald-400'}`}>
                          {isDemo ? 'Demo' : 'Real Data'}
                        </td>
                        <td className="py-2.5 pr-3 text-zinc-400">{sourceName}</td>
                        <td className="py-2.5 font-mono text-[11px] text-zinc-500 tabular-nums whitespace-nowrap">
                          {formatUtcTimestamp(m.updatedAt ?? m.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {sportMatches.length > 35 && (
              <div className="pt-3 text-[11px] text-zinc-500">
                Showing latest 35 of {sportMatches.length} {activeSport} matches.
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
