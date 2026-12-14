import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  HardDrive,
  Laptop,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BackupRestoreResult, StorageStatusReport, UserSettings } from '../types/predictor';
import { api } from '../lib/api';
import {
  clearBrowserLocalMirror,
  loadBrowserLocalMirror,
  saveBrowserLocalMirror,
  type LocalMirrorMetadata,
} from '../lib/localBackupMirror';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Unknown';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUtc(iso: string | null | undefined): string {
  if (!iso) return 'Unknown / Not recorded';
  const normalized = iso.includes('T') ? iso : iso.replace(' ', 'T');
  return `${normalized.slice(0, 19).replace('T', ' ')} UTC`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

type StagedPayload =
  | {
      kind: 'json';
      sourceLabel: string;
      fileSizeBytes: number;
      createdAt: string | null;
      archive: unknown;
    }
  | {
      kind: 'sqlite';
      sourceLabel: string;
      fileSizeBytes: number;
      createdAt: string | null;
      sqliteBase64: string;
    };

export function BackupRestorePanel({ onRestored }: { onRestored: () => Promise<void> | void }) {
  const [status, setStatus] = useState<StorageStatusReport | null>(null);
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [mirrorMeta, setMirrorMeta] = useState<LocalMirrorMetadata | null>(null);
  const [mirrorUnavailable, setMirrorUnavailable] = useState<string | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [staged, setStaged] = useState<StagedPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);

  const refreshDiagnostics = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [s, settings] = await Promise.all([api.getStorageStatus(), api.getUserSettings()]);
      setStatus(s);
      setUserSettings(settings);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to inspect storage diagnostics');
    } finally {
      setLoadingStatus(false);
    }

    try {
      const mirror = await loadBrowserLocalMirror();
      setMirrorMeta(mirror?.meta ?? null);
      setMirrorUnavailable(null);
    } catch (err) {
      setMirrorUnavailable(err instanceof Error ? err.message : 'Browser IndexedDB unavailable');
    }
  }, []);

  useEffect(() => {
    refreshDiagnostics();
  }, [refreshDiagnostics]);

  const handleDownloadJsonBackup = async () => {
    setBusyAction('json');
    setActionMessage(null);
    setActionError(null);
    try {
      const archive = await api.exportBackupArchive(true);
      const stamp = archive.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
      const jsonText = JSON.stringify(archive, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `predictor-ai-backup-${stamp}.json`;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setActionMessage(
        `Exported full JSON backup (${formatBytes(blob.size)}) created ${formatUtc(archive.exportedAt)} · ${archive.counts.matches} matches, ${archive.counts.predictions} predictions, ${archive.counts.evaluationReports} evaluation reports, ${archive.counts.userSettings} settings.`
      );
      await refreshDiagnostics();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to export JSON backup');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSqliteSnapshot = async () => {
    setBusyAction('sqlite');
    setActionMessage(null);
    setActionError(null);
    try {
      const res = await fetch('/api/backup/sqlite');
      if (!res.ok) {
        throw new Error(`SQLite snapshot export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `predictor-ai-sqlite-${new Date().toISOString().slice(0, 10)}.db`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setActionMessage(
        `Downloaded SQLite database backup (${filename}, ${formatBytes(blob.size)}) created ${formatUtc(new Date().toISOString())}.`
      );
      await refreshDiagnostics();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to download SQLite database snapshot');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveBrowserMirror = async () => {
    setBusyAction('mirror_save');
    setActionMessage(null);
    setActionError(null);
    try {
      const archive = await api.exportBackupArchive(false);
      const meta = await saveBrowserLocalMirror(archive);
      setMirrorMeta(meta);
      setActionMessage(
        `Saved browser-local snapshot to IndexedDB (${formatBytes(meta.approximateBytes)}) created ${formatUtc(meta.savedAt)}. Stored on this device browser only — NOT cloud backup.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save browser-local snapshot');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearBrowserMirror = async () => {
    setBusyAction('mirror_clear');
    setActionMessage(null);
    setActionError(null);
    try {
      await clearBrowserLocalMirror();
      setMirrorMeta(null);
      setActionMessage('Cleared browser-local IndexedDB snapshot. Primary SQLite records remain untouched.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to clear browser-local snapshot');
    } finally {
      setBusyAction(null);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusyAction('validate_file');
    setActionError(null);
    setActionMessage(null);
    setRestoreResult(null);
    setConfirmReplace(false);

    const fileCreatedFallback = file.lastModified ? new Date(file.lastModified).toISOString() : null;

    try {
      const buf = await file.arrayBuffer();
      const head = new TextDecoder().decode(buf.slice(0, 16));
      const isSqliteBinary = head.startsWith('SQLite format 3') || /\.(db|sqlite|sqlite3)$/i.test(file.name);

      if (isSqliteBinary) {
        const sqliteBase64 = arrayBufferToBase64(buf);
        const nextStaged: StagedPayload = {
          kind: 'sqlite',
          sourceLabel: file.name,
          fileSizeBytes: file.size,
          createdAt: fileCreatedFallback,
          sqliteBase64,
        };
        setStaged(nextStaged);
        const preview = await api.restoreSqliteBackup({
          sqliteBase64,
          mode: restoreMode,
          dryRun: true,
        });
        setRestoreResult(preview);
      } else {
        const text = new TextDecoder().decode(buf);
        const parsed = JSON.parse(text) as Record<string, unknown>;
        const archiveCreatedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : fileCreatedFallback;
        const nextStaged: StagedPayload = {
          kind: 'json',
          sourceLabel: file.name,
          fileSizeBytes: file.size,
          createdAt: archiveCreatedAt,
          archive: parsed,
        };
        setStaged(nextStaged);
        const preview = await api.restoreBackupArchive({
          archive: parsed,
          mode: restoreMode,
          dryRun: true,
        });
        setRestoreResult(preview);
      }
    } catch (err) {
      setStaged(null);
      setActionError(
        err instanceof Error
          ? `Backup validation failed: ${err.message}`
          : 'Selected file could not be validated as a JSON or SQLite backup.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleStageBrowserMirror = async () => {
    setBusyAction('mirror_load');
    setActionError(null);
    setActionMessage(null);
    setRestoreResult(null);
    setConfirmReplace(false);
    try {
      const mirror = await loadBrowserLocalMirror();
      if (!mirror) {
        throw new Error('No browser-local IndexedDB snapshot found.');
      }
      setStaged({
        kind: 'json',
        sourceLabel: 'Browser-Local IndexedDB Snapshot',
        fileSizeBytes: mirror.meta.approximateBytes,
        createdAt: mirror.meta.savedAt,
        archive: mirror.archive,
      });
      const preview = await api.restoreBackupArchive({
        archive: mirror.archive,
        mode: restoreMode,
        dryRun: true,
      });
      setRestoreResult(preview);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load browser-local snapshot');
    } finally {
      setBusyAction(null);
    }
  };

  const handleModeSwitch = async (nextMode: 'merge' | 'replace') => {
    setRestoreMode(nextMode);
    setConfirmReplace(false);
    if (!staged) return;
    setBusyAction('revalidate');
    setActionError(null);
    try {
      const preview =
        staged.kind === 'sqlite'
          ? await api.restoreSqliteBackup({ sqliteBase64: staged.sqliteBase64, mode: nextMode, dryRun: true })
          : await api.restoreBackupArchive({ archive: staged.archive, mode: nextMode, dryRun: true });
      setRestoreResult(preview);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Validation check failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunRestore = async (dryRun: boolean) => {
    if (!staged) return;
    if (!dryRun && restoreMode === 'replace' && !confirmReplace) {
      setActionError('Confirm the overwrite warning checkbox before replacing existing database records.');
      return;
    }
    setBusyAction(dryRun ? 'dryrun' : 'restore');
    setActionError(null);
    setActionMessage(null);
    try {
      const res =
        staged.kind === 'sqlite'
          ? await api.restoreSqliteBackup({ sqliteBase64: staged.sqliteBase64, mode: restoreMode, dryRun })
          : await api.restoreBackupArchive({ archive: staged.archive, mode: restoreMode, dryRun });
      setRestoreResult(res);
      if (!dryRun && res.valid) {
        setActionMessage(
          `Restore (${res.mode} · ${res.archiveFormat.toUpperCase()}) succeeded: +${res.restoredCounts.matches} matches, +${res.restoredCounts.predictions} predictions, +${res.restoredCounts.evaluationReports} evaluation reports, +${res.restoredCounts.userSettings} settings (${res.skippedExistingCounts.matches} existing matches preserved).${
            res.preRestoreSafetySaved ? ' An automatic Pre-Restore Safety Backup was saved before replacement.' : ''
          }`
        );
        setConfirmReplace(false);
        await refreshDiagnostics();
        await onRestored();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Restore failed');
    } finally {
      setBusyAction(null);
    }
  };

  const lastBackup = userSettings?.lastManualBackup ?? null;

  return (
    <section className="bg-[#11151B] border border-[#232A35] rounded-lg p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1D232D] pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-100">
              Manual Backup &amp; Restore System + Storage Audit
            </h3>
          </div>
          <p className="text-xs text-zinc-400">
            Manual local backups only (no cloud backup or automatic sync). Export full JSON or SQLite `.db` files and restore safely on desktop or Android mobile browsers.
          </p>
        </div>

        <button
          type="button"
          onClick={refreshDiagnostics}
          disabled={loadingStatus}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-md bg-[#090B0E] hover:bg-[#171C24] border border-[#232A35] text-zinc-300 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
          Refresh Storage Audit
        </button>
      </div>

      {/* Storage Architecture Audit & Exact Backup Contents */}
      {status && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-[#090B0E] border border-[#232A35] rounded-md p-3.5 space-y-1.5 min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500">Live SQLite Database</div>
              <div className="text-sm font-semibold text-emerald-400">
                Server SQLite ({status.sqliteMode})
              </div>
              <div className="text-[11px] font-mono text-zinc-300 break-all">{status.dbPath}</div>
              <div className="text-[11px] text-zinc-400 font-mono tabular-nums">
                DB Size: {formatBytes(status.fileSizeBytes)} · WAL: {formatBytes(status.walSizeBytes)}
              </div>
            </div>

            <div className="bg-[#090B0E] border border-[#232A35] rounded-md p-3.5 space-y-1.5 min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500">Included in Full Backup</div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-zinc-200">
                <span>Matches: {status.tableCounts.matches}</span>
                <span>Verified: {status.tableCounts.verifiedMatches}</span>
                <span>Predictions: {status.tableCounts.predictions}</span>
                <span>Evaluations: {status.tableCounts.evaluationReports}</span>
                <span>Backtests: {status.tableCounts.backtestRuns}</span>
                <span>Teams/Players: {status.tableCounts.competitors}</span>
                <span>Sync Logs: {status.tableCounts.datasetSources}</span>
                <span>Settings: {status.tableCounts.userSettings}</span>
              </div>
            </div>

            <div className="bg-[#090B0E] border border-[#232A35] rounded-md p-3.5 space-y-1.5 min-w-0">
              <div className="text-[11px] uppercase tracking-wider text-zinc-500">Last Exported Backup</div>
              {lastBackup ? (
                <div className="text-xs text-zinc-300 space-y-1 font-mono tabular-nums">
                  <div className="text-emerald-400 font-semibold uppercase">{lastBackup.format} Archive</div>
                  <div>Created: {formatUtc(lastBackup.createdAt)}</div>
                  <div>File Size: {formatBytes(lastBackup.fileSizeBytes)}</div>
                  <div className="text-zinc-400">
                    {lastBackup.matchesCount} matches · {lastBackup.predictionsCount} predictions
                  </div>
                </div>
              ) : (
                <div className="text-xs text-zinc-400 space-y-1">
                  <div>No manual file export recorded yet.</div>
                  <div className="text-[11px] text-zinc-500">
                    Cloud Backup: <span className="font-mono text-amber-300">Not Configured</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div
            className={`p-3 rounded-md border text-xs leading-relaxed ${
              status.isCustomVolumeConfigured
                ? 'bg-emerald-950/20 border-emerald-800/40 text-emerald-200'
                : 'bg-amber-950/25 border-amber-800/45 text-amber-200'
            }`}
          >
            <span className="font-semibold">Storage &amp; Deployment Note: </span>
            {status.deploymentPersistenceNote}
          </div>
        </div>
      )}

      {/* Alerts */}
      {actionError && (
        <div className="p-3 rounded-md bg-red-950/40 border border-red-800/60 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {actionMessage && (
        <div className="p-3 rounded-md bg-emerald-950/30 border border-emerald-800/50 text-xs text-emerald-200 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionMessage}</span>
        </div>
      )}

      {/* Export + Restore Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-1">
        {/* EXPORT FULL BACKUP */}
        <div className="bg-[#090B0E] border border-[#232A35] rounded-lg p-4 space-y-4 min-w-0">
          <div className="space-y-1">
            <h4 className="text-xs font-semibold text-zinc-100">1. Export Full Manual Backup</h4>
            <p className="text-[11px] text-zinc-400">
              Exports all SQLite database records: Prediction History, Imported Sports Datasets, Verified Match Results, Model Evaluation &amp; Backtest Records, Sync Logs, and User Settings.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadJsonBackup}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-semibold rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-zinc-950 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              {busyAction === 'json' ? 'Exporting JSON...' : 'Export JSON Backup'}
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={handleDownloadSqliteSnapshot}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] disabled:opacity-50 text-zinc-100 cursor-pointer"
            >
              <FileArchive className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
              {busyAction === 'sqlite' ? 'Creating .db...' : 'Export SQLite (.db)'}
            </button>
          </div>

          {/* Direct Android Browser Download Manager Links */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-zinc-400">
            <span>Android direct download links:</span>
            <a
              href="/api/backup/export?download=1"
              download
              className="text-emerald-400 hover:text-emerald-300 underline py-1"
            >
              Direct .json link
            </a>
            <a
              href="/api/backup/sqlite"
              download
              className="text-emerald-400 hover:text-emerald-300 underline py-1"
            >
              Direct .db link
            </a>
          </div>

          {/* Browser-Local IndexedDB Emergency Mirror */}
          <div className="pt-3 border-t border-[#1D232D] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Laptop className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>Browser-Local Snapshot (IndexedDB)</span>
              </div>
              <span className="text-[10px] font-mono text-amber-300">This Browser Only · No Cloud Sync</span>
            </div>

            {mirrorUnavailable ? (
              <p className="text-[11px] text-zinc-500">{mirrorUnavailable}</p>
            ) : mirrorMeta ? (
              <div className="text-[11px] text-zinc-400 font-mono tabular-nums space-y-0.5">
                <div>Created: {formatUtc(mirrorMeta.savedAt)}</div>
                <div>
                  Size: {formatBytes(mirrorMeta.approximateBytes)} · {mirrorMeta.counts.matches} matches ·{' '}
                  {mirrorMeta.counts.predictions} predictions
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-zinc-500">
                Optional local copy inside this browser only. Download `.json` or `.db` files above for portable backups.
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction) || Boolean(mirrorUnavailable)}
                onClick={handleSaveBrowserMirror}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] disabled:opacity-50 text-zinc-200 cursor-pointer"
              >
                <Laptop className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Save Browser-Local Copy
              </button>

              {mirrorMeta && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={handleClearBrowserMirror}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-red-950/30 border border-[#232A35] disabled:opacity-50 text-zinc-400 hover:text-red-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  Clear Copy
                </button>
              )}
            </div>
          </div>
        </div>

        {/* RESTORE BACKUP */}
        <div className="bg-[#090B0E] border border-[#232A35] rounded-lg p-4 space-y-4 min-w-0">
          <div className="space-y-1">
            <h4 className="text-xs font-semibold text-zinc-100">2. Validate &amp; Restore Backup</h4>
            <p className="text-[11px] text-zinc-400">
              Select a <span className="font-mono text-zinc-200">.json</span> or{' '}
              <span className="font-mono text-zinc-200">.db</span> SQLite backup file. Files are validated before any database write. Defaults to{' '}
              <span className="text-emerald-400 font-medium">Safe Merge</span> so existing data is never overwritten accidentally.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] text-zinc-100 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              {busyAction === 'validate_file' ? 'Validating...' : 'Choose .json or .db File'}
              <input
                type="file"
                accept=".json,.db,.sqlite,.sqlite3,application/json,text/plain,application/x-sqlite3,application/octet-stream,*/*"
                onChange={handleBackupFileSelected}
                className="sr-only"
              />
            </label>

            {mirrorMeta && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleStageBrowserMirror}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-md bg-[#11151B] hover:bg-[#171C24] border border-[#232A35] text-zinc-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                Load Browser Copy
              </button>
            )}
          </div>

          {/* Restore Mode Switch */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleModeSwitch('merge')}
                className={`px-3 py-2.5 min-h-[44px] text-xs rounded-md border text-left cursor-pointer ${
                  restoreMode === 'merge'
                    ? 'bg-emerald-950/35 border-emerald-700/60 text-emerald-300 font-medium'
                    : 'bg-[#11151B] border-[#232A35] text-zinc-400'
                }`}
              >
                Safe Merge (Preserve Existing)
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('replace')}
                className={`px-3 py-2.5 min-h-[44px] text-xs rounded-md border text-left cursor-pointer ${
                  restoreMode === 'replace'
                    ? 'bg-amber-950/40 border-amber-700/70 text-amber-300 font-medium'
                    : 'bg-[#11151B] border-[#232A35] text-zinc-400'
                }`}
              >
                Replace All Existing Data
              </button>
            </div>

            {restoreMode === 'replace' && (
              <div className="bg-amber-950/30 border border-amber-700/60 rounded-md p-3 space-y-2 text-[11px] text-amber-200">
                <div className="flex items-start gap-2 font-semibold text-amber-100">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-amber-300 mt-0.5" />
                  <span>
                    Overwrite Warning: Replacing will delete current records ({status?.tableCounts.matches ?? 0} matches,{' '}
                    {status?.tableCounts.predictions ?? 0} predictions, {status?.tableCounts.evaluationReports ?? 0} evaluations) before loading the selected backup.
                  </span>
                </div>
                <p className="text-amber-200/90">
                  To prevent accidental data loss, PREDICTOR AI automatically saves a Pre-Restore Safety Snapshot on the server right before replacing.
                </p>
                <label className="flex items-start gap-2 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmReplace}
                    onChange={(e) => setConfirmReplace(e.target.checked)}
                    className="mt-0.5 shrink-0 w-4 h-4"
                  />
                  <span className="font-medium">
                    I confirm replacing existing SQLite data with the validated backup file.
                  </span>
                </label>
              </div>
            )}

            {status?.hasPreRestoreSafetyBackup && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#11151B] border border-[#232A35] rounded-md px-3 py-2">
                <span className="text-zinc-400">
                  Safety Snapshot saved {formatUtc(status.preRestoreSafetyCreatedAt)}
                </span>
                <a
                  href="/api/backup/pre-restore-safety"
                  download
                  className="text-emerald-400 hover:text-emerald-300 underline font-medium"
                >
                  Download Pre-Restore Backup
                </a>
              </div>
            )}
          </div>

          {/* Staged Archive Validation Metadata & Actions */}
          {staged !== null && (
            <div className="bg-[#11151B] border border-[#232A35] rounded-md p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-zinc-100 truncate">{staged.sourceLabel}</span>
                {restoreResult && (
                  <span className={`text-[11px] font-mono ${restoreResult.valid ? 'text-emerald-400' : 'text-red-400'}`}>
                    {restoreResult.valid
                      ? staged.kind === 'sqlite'
                        ? 'SQLite Integrity OK'
                        : restoreResult.checksumVerified
                          ? 'SHA-256 Verified'
                          : 'Schema Valid'
                      : 'Validation Failed'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-zinc-400">
                <span>Created: {formatUtc(restoreResult?.archiveExportedAt ?? staged.createdAt)}</span>
                <span>File Size: {formatBytes(staged.fileSizeBytes)}</span>
              </div>

              {restoreResult && restoreResult.valid && (
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-zinc-300 pt-1 border-t border-[#1D232D]">
                  <span>Matches in Backup: {restoreResult.archiveCounts.matches}</span>
                  <span>
                    {restoreResult.dryRun ? 'To Add:' : 'Added:'} +{restoreResult.restoredCounts.matches}
                  </span>
                  <span>Predictions: {restoreResult.archiveCounts.predictions}</span>
                  <span>
                    {restoreResult.dryRun ? 'To Add:' : 'Added:'} +{restoreResult.restoredCounts.predictions}
                  </span>
                  <span>Evaluations: {restoreResult.archiveCounts.evaluationReports}</span>
                  <span>User Settings: {restoreResult.archiveCounts.userSettings}</span>
                </div>
              )}

              {restoreResult && restoreResult.errors.length > 0 && (
                <div className="text-[11px] text-red-300 space-y-0.5">
                  {restoreResult.errors.map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              )}

              {restoreResult && restoreResult.warnings.length > 0 && (
                <div className="text-[11px] text-amber-300 space-y-0.5">
                  {restoreResult.warnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => handleRunRestore(true)}
                  className="w-full px-3 py-2.5 min-h-[42px] text-xs font-medium rounded-md bg-[#171C24] hover:bg-[#1E2530] border border-[#2A3240] text-zinc-200 cursor-pointer"
                >
                  Re-Validate ({restoreMode})
                </button>
                <button
                  type="button"
                  disabled={
                    Boolean(busyAction) ||
                    (restoreResult !== null && !restoreResult.valid) ||
                    (restoreMode === 'replace' && !confirmReplace)
                  }
                  onClick={() => handleRunRestore(false)}
                  className={`w-full px-3.5 py-2.5 min-h-[42px] text-xs font-semibold rounded-md disabled:opacity-50 cursor-pointer ${
                    restoreMode === 'replace'
                      ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-zinc-950'
                  }`}
                >
                  {busyAction === 'restore'
                    ? 'Restoring...'
                    : restoreMode === 'replace'
                      ? 'Confirm & Replace Data'
                      : 'Restore (Safe Merge)'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
