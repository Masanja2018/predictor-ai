export type Sport = 'football' | 'basketball' | 'tennis';
export type DataSource = 'demo' | 'imported' | 'manual';
export type MatchStatus = 'scheduled' | 'completed';
export type TennisSurface = 'Hard' | 'Clay' | 'Grass';

export interface Competitor {
  id: string;
  sport: Sport;
  name: string;
  shortCode: string;
  leagueOrTour: string;
  dataSource: DataSource;
  elo: number;
  surfaceElo?: {
    hard: number;
    clay: number;
    grass: number;
  };
  attackRating?: number | null;
  defenseRating?: number | null;
  offensiveRtg?: number | null;
  defensiveRtg?: number | null;
  pace?: number | null;
  firstServeWinPct?: number | null;
  returnWinPct?: number | null;
  matchesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  recentForm: Array<'W' | 'D' | 'L'>;
}

export interface MatchExtra {
  homeXg?: number | null;
  awayXg?: number | null;
  homeRestDays?: number | null;
  awayRestDays?: number | null;
  totalGoalsLine?: number | null;
  totalPointsLine?: number | null;
  totalGamesLine?: number | null;
  setScores?: string | null;
  homeTotalGames?: number | null;
  awayTotalGames?: number | null;
  notes?: string | null;
}

export interface MatchRecord {
  id: string;
  sport: Sport;
  league: string;
  matchDate: string; // YYYY-MM-DD
  season: string;
  venue: string | null;
  surface: TennisSurface | null;
  bestOf: number | null;
  homeId: string;
  homeName: string;
  awayId: string;
  awayName: string;
  status: MatchStatus;
  dataSource: DataSource;
  sourceDetail?: string | null;
  homeScore: number | null;
  awayScore: number | null;
  extra: MatchExtra;
  createdAt: string;
  updatedAt?: string;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  value: string;
  impact: number; // positive favors home / playerA, negative favors away / playerB
  direction: 'home' | 'away' | 'neutral';
  description: string;
}

export type DataSufficiencyStatus = 'ready' | 'limited' | 'insufficient';

export interface ExplainabilityReport {
  baselineProb: number;
  contributions: FeatureContribution[];
  summary: string;
  dataQuality: {
    completenessPct: number;
    imputedFields: string[];
    penaltyApplied: number;
    status?: DataSufficiencyStatus;
    insufficientReason?: string | null;
    trainingSampleCount?: number;
  };
}

export interface FootballMarkets {
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  overUnder: {
    line15: { over: number; under: number };
    line25: { over: number; under: number };
    line35: { over: number; under: number };
  };
  btts: { yes: number; no: number };
  topCorrectScores: Array<{ home: number; away: number; probability: number }>;
  scoreMatrix: number[][];
}

export interface BasketballMarkets {
  homeWinProb: number;
  awayWinProb: number;
  expectedHomePoints: number;
  expectedAwayPoints: number;
  expectedTotalPoints: number;
  expectedPointDiff: number;
  totalLine: number;
  overProb: number;
  underProb: number;
  spreadStdDev: number;
  totalStdDev: number;
}

export interface TennisMarkets {
  playerAWinProb: number;
  playerBWinProb: number;
  set1WinnerAProb: number;
  set1WinnerBProb: number;
  setScoreProbabilities: Array<{ score: string; probability: number }>;
  expectedTotalGames: number;
  gamesLine: number;
  overGamesProb: number;
  underGamesProb: number;
  playerAHoldProb: number;
  playerBHoldProb: number;
}

export type SportMarkets = FootballMarkets | BasketballMarkets | TennisMarkets;

export interface PredictionOutcomeEval {
  actualWinner: 'home' | 'away' | 'draw';
  predictedWinner: 'home' | 'away' | 'draw';
  isCorrect: boolean;
  brierScore: number;
  logLoss: number;
  marketHits: Record<string, boolean>;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  sport: Sport;
  modelVersion: string;
  generatedAt: string;
  dataSource: DataSource;
  confidenceScore: number;
  calibrationApplied: boolean;
  markets: SportMarkets;
  explainability: ExplainabilityReport;
  outcome: PredictionOutcomeEval | null;
  match?: MatchRecord;
}

export interface CalibrationBin {
  binLabel: string;
  meanPredicted: number;
  actualFrequency: number;
  count: number;
}

export interface BacktestTrajectoryPoint {
  index: number;
  date: string;
  matchLabel: string;
  rollingAccuracy: number;
  rollingBrier: number;
  cumulativeLogLoss: number;
  predictedProb: number;
  actualOutcome: number;
}

export interface BacktestRun {
  id: string;
  sport: Sport;
  runAt: string;
  dataSourceFilter: 'all' | 'demo' | 'real';
  sampleCount: number;
  trainWindowMin: number;
  accuracy: number;
  logLoss: number;
  brierScore: number;
  ece: number;
  calibrationBins: CalibrationBin[];
  cumulativeMetrics: BacktestTrajectoryPoint[];
  modelWeights: Record<string, number>;
  leakageCheckPassed: boolean;
}

export interface HeadToHeadSummary {
  competitorAId: string;
  competitorAName: string;
  competitorBId: string;
  competitorBName: string;
  totalMeetings: number;
  aWins: number;
  draws: number;
  bWins: number;
  avgScoreA: number;
  avgScoreB: number;
  meetings: MatchRecord[];
}

export interface OverviewSummary {
  countsBySport: Record<Sport, { total: number; completed: number; scheduled: number; demo: number; real: number }>;
  predictionsCount: number;
  evaluatedCount: number;
  overallAccuracy: number | null;
  overallBrier: number | null;
  overallLogLoss: number | null;
  latestBacktests: Partial<Record<Sport, BacktestRun>>;
  upcomingMatches: Array<MatchRecord & { latestPrediction: PredictionRecord | null }>;
  recentEvaluations: PredictionRecord[];
}

export interface MatchAnalysisPayload {
  match: MatchRecord;
  prediction: PredictionRecord;
  isSavedInHistory: boolean;
  isCurrentSnapshotSaved?: boolean;
  hasPredictionChanged?: boolean;
  savedSnapshotsCount?: number;
  latestSavedAt?: string | null;
  homeCompetitor: Competitor | null;
  awayCompetitor: Competitor | null;
  h2h: HeadToHeadSummary;
}

export interface RerunPredictionResponse {
  prediction: PredictionRecord;
  changedFromLatestSaved: boolean;
  rerunToken: string;
}

export interface SavePredictionResponse {
  prediction: PredictionRecord;
  isSavedInHistory: boolean;
  savedSnapshotsCount: number;
  latestSavedAt: string;
}

export interface ImportValidationIssue {
  rowNumber: number;
  type: 'validation_error' | 'duplicate' | 'missing_optional';
  field: string;
  message: string;
}

export interface ImportReport {
  dryRun: boolean;
  totalRows: number;
  importedCount: number;
  validCount: number;
  skippedCount: number;
  duplicateCount: number;
  invalidCount: number;
  missingOptionalCount: number;
  sportsImported: Record<Sport, number>;
  sourceLabel: string;
  importedAt: string;
  warnings: string[];
  issues: ImportValidationIssue[];
}

export interface ExternalProviderFeedOption {
  id: string;
  label: string;
  sport: Sport;
  league: string;
  description: string;
}

export interface ExternalProviderInfo {
  id: string;
  name: string;
  description: string;
  supportedSports: Sport[];
  isFree: boolean;
  requiresPaidKey: boolean;
  attribution: string;
  feeds: ExternalProviderFeedOption[];
}

export interface DatasetSourceLog {
  id: string;
  sport: Sport;
  providerId: string;
  providerName: string;
  dataTier: 'demo' | 'real';
  leagueOrFeed: string;
  lastUpdatedAt: string;
  recordsImported: number;
  duplicatesSkipped: number;
  validationRejected: number;
  status: 'success' | 'partial' | 'empty' | 'error';
  errorMessage: string | null;
}

export interface SportDatasetSummary {
  sport: Sport;
  label: string;
  real: {
    totalMatches: number;
    completedUsable: number;
    scheduledUpcoming: number;
    competitorsCount: number;
    readiness: 'ready' | 'baseline_ready' | 'insufficient';
    readinessLabel: string;
    completenessPct: number;
    optionalCoverage: Array<{ field: string; label: string; pct: number; populated: number; total: number }>;
    earliestDate: string | null;
    latestDate: string | null;
    lastUpdatedAt: string | null;
    sources: string[];
  };
  demo: {
    totalMatches: number;
    completedUsable: number;
    scheduledUpcoming: number;
    competitorsCount: number;
    lastUpdatedAt: string | null;
  };
}

export interface DataQualityReport {
  generatedAt: string;
  sports: Record<Sport, SportDatasetSummary>;
  recentSyncs: DatasetSourceLog[];
}

export interface ModelEvaluationSummary {
  modelId: string;
  modelName: string;
  methodology: string;
  isPrimaryEngine: boolean;
  isBestModel: boolean;
  status: 'ready' | 'insufficient';
  insufficientReason?: string | null;
  sampleCount: number;
  correctCount: number;
  accuracy: number | null;
  brierScore: number | null;
  logLoss: number | null;
  ece: number | null;
  marketAccuracy: Record<string, { label: string; hits: number; total: number; rate: number | null }>;
  calibrationBins: CalibrationBin[];
  trajectory: BacktestTrajectoryPoint[];
  leakageCheckPassed: boolean;
}

export interface VerifiedTrendPoint {
  index: number;
  date: string;
  matchLabel: string;
  rollingAccuracy: number;
  rollingBrier: number;
  cumulativeLogLoss: number;
  isCorrect: boolean;
}

export interface VerifiedLiveEvaluationSummary {
  sport: Sport;
  dataTier: 'real' | 'demo';
  totalSavedPredictions: number;
  pendingCount: number;
  evaluatedCount: number;
  correctCount: number;
  status: 'ready' | 'insufficient';
  calibrationStatus: 'ready' | 'insufficient';
  insufficientReason: string | null;
  accuracy: number | null;
  brierScore: number | null;
  logLoss: number | null;
  ece: number | null;
  calibrationBins: CalibrationBin[];
  trend: VerifiedTrendPoint[];
  leakageVerifiedCount: number;
  lastUpdatedAt: string | null;
}

export interface SportEvaluationReport {
  sport: Sport;
  dataTier: 'real' | 'demo';
  generatedAt: string;
  completedMatchesInScope: number;
  scheduledMatchesInScope: number;
  verifiedLive: VerifiedLiveEvaluationSummary;
  walkForwardStatus: 'ready' | 'insufficient';
  insufficientReason: string | null;
  bestModelId: string | null;
  bestModelName: string | null;
  bestModelCriterion: string;
  models: ModelEvaluationSummary[];
  leakageAuditPassed: boolean;
}

export interface EvaluationSystemReport {
  generatedAt: string;
  real: Record<Sport, SportEvaluationReport>;
  demo: Record<Sport, SportEvaluationReport>;
}

export type QaCheckStatus = 'PASS' | 'FAIL' | 'NOT TESTED';

export interface QaFeatureCheck {
  id: string;
  feature: string;
  category:
    | 'Prediction Engines'
    | 'Data Pipeline'
    | 'Analysis & History'
    | 'Evaluation'
    | 'Persistence & Integrity'
    | 'UI & Responsive';
  status: QaCheckStatus;
  testedAt: string | null;
  durationMs: number | null;
  assertionsPassed: number;
  assertionsTotal: number;
  details: string;
  evidence?: string;
}

export interface SystemHealthReport {
  generatedAt: string | null;
  lastRunMode: 'server_and_browser' | 'server_only' | 'never_run';
  summary: {
    pass: number;
    fail: number;
    notTested: number;
    total: number;
  };
  dataIntegrityPreserved: boolean;
  dbSnapshot: {
    matches: number;
    predictions: number;
    competitors: number;
  };
  checks: QaFeatureCheck[];
}

export interface LastManualBackupInfo {
  createdAt: string;
  format: 'json' | 'sqlite';
  fileSizeBytes: number;
  matchesCount: number;
  predictionsCount: number;
}

export interface UserSettings {
  dataSourceFilter: 'all' | 'demo' | 'real';
  defaultSection: 'overview' | 'football' | 'basketball' | 'tennis' | 'backtesting' | 'history' | 'import' | 'health';
  preferredSport: Sport;
  lastManualBackup: LastManualBackupInfo | null;
  updatedAt: string;
}

export interface StorageStatusReport {
  engine: 'sqlite';
  sqliteMode: 'WAL';
  dbPath: string;
  isCustomVolumeConfigured: boolean;
  fileSizeBytes: number;
  walSizeBytes: number;
  browserStorageUsed: {
    localStorage: boolean;
    sessionStorage: boolean;
    indexedDbMirror: 'optional_client_snapshot';
    urlHashNavigation: boolean;
  };
  tableCounts: {
    competitors: number;
    matches: number;
    verifiedMatches: number;
    predictions: number;
    evaluatedPredictions: number;
    backtestRuns: number;
    datasetSources: number;
    evaluationReports: number;
    qaReports: number;
    userSettings: number;
  };
  hasPreRestoreSafetyBackup?: boolean;
  preRestoreSafetyCreatedAt?: string | null;
  deploymentPersistenceNote: string;
  lastCheckedAt: string;
}

export interface BackupTableCounts {
  competitors: number;
  matches: number;
  predictions: number;
  backtestRuns: number;
  datasetSources: number;
  evaluationReports: number;
  qaReports: number;
  userSettings: number;
}

export interface BackupArchive {
  schemaVersion: 1 | 2;
  app: 'PREDICTOR AI';
  storageEngine: 'sqlite';
  exportedAt: string;
  fileSizeBytes?: number;
  checksum: string;
  counts: BackupTableCounts;
  tables: {
    competitors: Array<Record<string, unknown>>;
    matches: Array<Record<string, unknown>>;
    predictions: Array<Record<string, unknown>>;
    backtest_runs: Array<Record<string, unknown>>;
    dataset_sources: Array<Record<string, unknown>>;
    evaluation_reports: Array<Record<string, unknown>>;
    qa_reports: Array<Record<string, unknown>>;
    user_settings?: Array<Record<string, unknown>>;
  };
}

export interface BackupRestoreResult {
  dryRun: boolean;
  mode: 'merge' | 'replace';
  archiveFormat: 'json' | 'sqlite';
  valid: boolean;
  checksumVerified: boolean;
  errors: string[];
  warnings: string[];
  archiveExportedAt: string | null;
  archiveSizeBytes?: number | null;
  archiveCounts: BackupTableCounts;
  restoredCounts: BackupTableCounts;
  skippedExistingCounts: BackupTableCounts;
  countsAfter: BackupTableCounts;
  preRestoreSafetySaved?: boolean;
  restoredAt: string;
}


