import type {
  BacktestRun,
  BackupArchive,
  BackupRestoreResult,
  Competitor,
  DataQualityReport,
  EvaluationSystemReport,
  ExternalProviderFeedOption,
  ExternalProviderInfo,
  HeadToHeadSummary,
  ImportReport,
  MatchAnalysisPayload,
  MatchRecord,
  OverviewSummary,
  PredictionRecord,
  RerunPredictionResponse,
  SavePredictionResponse,
  Sport,
  StorageStatusReport,
  SystemHealthReport,
  UserSettings,
} from '../types/predictor';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getOverview: (dataSource: 'all' | 'demo' | 'real' = 'all') =>
    requestJson<OverviewSummary>(`/api/overview?dataSource=${dataSource}`),

  getCompetitors: (sport?: Sport, dataSource: 'all' | 'demo' | 'real' = 'all') => {
    const params = new URLSearchParams();
    if (sport) params.set('sport', sport);
    params.set('dataSource', dataSource);
    return requestJson<Competitor[]>(`/api/competitors?${params.toString()}`);
  },

  getMatches: (opts?: { sport?: Sport; status?: 'scheduled' | 'completed'; dataSource?: 'all' | 'demo' | 'real' }) => {
    const params = new URLSearchParams();
    if (opts?.sport) params.set('sport', opts.sport);
    if (opts?.status) params.set('status', opts.status);
    if (opts?.dataSource) params.set('dataSource', opts.dataSource);
    return requestJson<MatchRecord[]>(`/api/matches?${params.toString()}`);
  },

  createMatch: (payload: Record<string, unknown>) =>
    requestJson<{ match: MatchRecord; prediction: PredictionRecord }>('/api/matches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  predictMatch: (matchId: string) =>
    requestJson<RerunPredictionResponse>(`/api/matches/${encodeURIComponent(matchId)}/predict`, {
      method: 'POST',
    }),

  getMatchAnalysis: (matchId: string) =>
    requestJson<MatchAnalysisPayload>(`/api/matches/${encodeURIComponent(matchId)}/analysis`),

  savePredictionToHistory: (matchId: string, rerunToken?: string | null) =>
    requestJson<SavePredictionResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/save-prediction`,
      {
        method: 'POST',
        body: JSON.stringify(rerunToken ? { rerunToken } : {}),
      }
    ),

  recordResult: (
    matchId: string,
    payload: { homeScore: number; awayScore: number; setScores?: string; homeTotalGames?: number; awayTotalGames?: number }
  ) =>
    requestJson<{ match: MatchRecord; prediction: PredictionRecord | null }>(
      `/api/matches/${encodeURIComponent(matchId)}/result`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getH2H: (sport: Sport, a: string, b: string) =>
    requestJson<HeadToHeadSummary>(`/api/h2h?sport=${sport}&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),

  getPredictions: (opts?: { sport?: Sport; dataSource?: 'all' | 'demo' | 'real'; onlyEvaluated?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.sport) params.set('sport', opts.sport);
    if (opts?.dataSource) params.set('dataSource', opts.dataSource);
    if (opts?.onlyEvaluated) params.set('onlyEvaluated', 'true');
    return requestJson<PredictionRecord[]>(`/api/predictions?${params.toString()}`);
  },

  getBacktests: (sport?: Sport) => {
    const qs = sport ? `?sport=${sport}` : '';
    return requestJson<BacktestRun[]>(`/api/backtests${qs}`);
  },

  runBacktest: (sport: Sport, dataSourceFilter: 'all' | 'demo' | 'real' = 'all') =>
    requestJson<BacktestRun>('/api/backtests/run', {
      method: 'POST',
      body: JSON.stringify({ sport, dataSourceFilter }),
    }),

  getEvaluationReport: () => requestJson<EvaluationSystemReport>('/api/evaluation'),

  runEvaluation: (sport?: Sport, dataTier?: 'real' | 'demo') =>
    requestJson<EvaluationSystemReport>('/api/evaluation/run', {
      method: 'POST',
      body: JSON.stringify({ sport, dataTier }),
    }),

  importData: (
    format: 'csv' | 'json',
    payload: unknown,
    opts?: { dryRun?: boolean; defaultSport?: Sport; sourceDetail?: string }
  ) =>
    requestJson<ImportReport>('/api/import', {
      method: 'POST',
      body: JSON.stringify({
        format,
        payload,
        dryRun: opts?.dryRun ?? false,
        defaultSport: opts?.defaultSport,
        sourceDetail: opts?.sourceDetail,
      }),
    }),

  getDataQualityReport: () => requestJson<DataQualityReport>('/api/data-management/quality'),

  getExternalProviders: (sport?: Sport) => {
    const qs = sport ? `?sport=${sport}` : '';
    return requestJson<ExternalProviderInfo[]>(`/api/data-management/providers${qs}`);
  },

  syncExternalProvider: (providerId: string, feedId: string) =>
    requestJson<{
      provider: ExternalProviderInfo;
      feed: ExternalProviderFeedOption;
      report: ImportReport;
    }>('/api/data-management/providers/sync', {
      method: 'POST',
      body: JSON.stringify({ providerId, feedId }),
    }),

  resetDemo: () =>
    requestJson<{ ok: boolean; insertedMatches: number }>('/api/demo/reset', {
      method: 'POST',
    }),

  clearDemo: () =>
    requestJson<{ ok: boolean }>('/api/demo', {
      method: 'DELETE',
    }),

  getSystemHealth: () => requestJson<SystemHealthReport>('/api/system-health'),

  runSystemQa: () =>
    requestJson<SystemHealthReport>('/api/system-health/run', {
      method: 'POST',
    }),

  reportMobileQaCheck: (payload: {
    passed: boolean;
    assertionsPassed: number;
    assertionsTotal: number;
    details: string;
    evidence?: string;
    durationMs?: number;
  }) =>
    requestJson<SystemHealthReport>('/api/system-health/mobile-check', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getUserSettings: () => requestJson<UserSettings>('/api/settings'),

  updateUserSettings: (patch: Partial<Pick<UserSettings, 'dataSourceFilter' | 'defaultSection' | 'preferredSport'>>) =>
    requestJson<UserSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getStorageStatus: () => requestJson<StorageStatusReport>('/api/storage/status'),

  exportBackupArchive: (record = true) =>
    requestJson<BackupArchive>(`/api/backup/export?record=${record ? '1' : '0'}`),

  restoreBackupArchive: (payload: {
    archive: unknown;
    mode?: 'merge' | 'replace';
    dryRun?: boolean;
  }) =>
    requestJson<BackupRestoreResult>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  restoreSqliteBackup: (payload: {
    sqliteBase64: string;
    mode?: 'merge' | 'replace';
    dryRun?: boolean;
  }) =>
    requestJson<BackupRestoreResult>('/api/backup/restore-sqlite', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};


