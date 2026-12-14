import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BacktestRun,
  Competitor,
  DataSource,
  MatchExtra,
  MatchRecord,
  MatchStatus,
  PredictionOutcomeEval,
  PredictionRecord,
  Sport,
  SportEvaluationReport,
  StorageStatusReport,
  SystemHealthReport,
  TennisSurface,
  UserSettings,
} from '../src/types/predictor.ts';

const configuredDbPath = process.env.PREDICTOR_DB_PATH?.trim();
const configuredDataDir = process.env.DATA_DIR?.trim();
export const DATA_DIR = configuredDbPath
  ? path.dirname(path.resolve(configuredDbPath))
  : configuredDataDir
    ? path.resolve(configuredDataDir)
    : path.resolve(process.cwd(), 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const PRE_RESTORE_SAFETY_PATH = path.join(BACKUPS_DIR, 'pre-restore-latest.json');

export const DB_PATH = configuredDbPath ? path.resolve(configuredDbPath) : path.join(DATA_DIR, 'predictor.db');
export const db = new DatabaseSync(DB_PATH);

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS competitors (
      id TEXT PRIMARY KEY,
      sport TEXT NOT NULL,
      name TEXT NOT NULL,
      short_code TEXT NOT NULL,
      league_or_tour TEXT NOT NULL,
      data_source TEXT NOT NULL DEFAULT 'demo',
      elo REAL NOT NULL DEFAULT 1500,
      surface_elo_json TEXT,
      attack_rating REAL,
      defense_rating REAL,
      offensive_rtg REAL,
      defensive_rtg REAL,
      pace REAL,
      first_serve_win_pct REAL,
      return_win_pct REAL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      sport TEXT NOT NULL,
      league TEXT NOT NULL,
      match_date TEXT NOT NULL,
      season TEXT NOT NULL,
      venue TEXT,
      surface TEXT,
      best_of INTEGER,
      home_id TEXT NOT NULL,
      home_name TEXT NOT NULL,
      away_id TEXT NOT NULL,
      away_name TEXT NOT NULL,
      status TEXT NOT NULL,
      data_source TEXT NOT NULL DEFAULT 'demo',
      home_score REAL,
      away_score REAL,
      extra_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_matches_sport_date ON matches (sport, match_date);
    CREATE INDEX IF NOT EXISTS idx_matches_status ON matches (status);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      sport TEXT NOT NULL,
      model_version TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      data_source TEXT NOT NULL,
      confidence_score REAL NOT NULL,
      calibration_applied INTEGER NOT NULL DEFAULT 1,
      markets_json TEXT NOT NULL,
      explainability_json TEXT NOT NULL,
      outcome_json TEXT,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions (match_id);
    CREATE INDEX IF NOT EXISTS idx_predictions_sport_gen ON predictions (sport, generated_at DESC);

    CREATE TABLE IF NOT EXISTS backtest_runs (
      id TEXT PRIMARY KEY,
      sport TEXT NOT NULL,
      run_at TEXT NOT NULL,
      data_source_filter TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      train_window_min INTEGER NOT NULL,
      accuracy REAL NOT NULL,
      log_loss REAL NOT NULL,
      brier_score REAL NOT NULL,
      ece REAL NOT NULL,
      calibration_bins_json TEXT NOT NULL,
      cumulative_metrics_json TEXT NOT NULL,
      model_weights_json TEXT NOT NULL,
      leakage_check_passed INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_sources (
      id TEXT PRIMARY KEY,
      sport TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      data_tier TEXT NOT NULL,
      league_or_feed TEXT NOT NULL,
      last_updated_at TEXT NOT NULL,
      records_imported INTEGER NOT NULL DEFAULT 0,
      duplicates_skipped INTEGER NOT NULL DEFAULT 0,
      validation_rejected INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT
    );

    CREATE TABLE IF NOT EXISTS evaluation_reports (
      id TEXT PRIMARY KEY,
      sport TEXT NOT NULL,
      data_tier TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qa_reports (
      id TEXT PRIMARY KEY,
      generated_at TEXT NOT NULL,
      report_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe additive column migrations for existing databases
  const matchCols = db.prepare(`PRAGMA table_info(matches)`).all() as Array<{ name: string }>;
  const colNames = new Set(matchCols.map((c) => c.name));
  if (!colNames.has('source_detail')) {
    db.exec(`ALTER TABLE matches ADD COLUMN source_detail TEXT`);
  }
  if (!colNames.has('updated_at')) {
    db.exec(`ALTER TABLE matches ADD COLUMN updated_at TEXT`);
  }
}

interface RawCompetitorRow {
  id: string;
  sport: string;
  name: string;
  short_code: string;
  league_or_tour: string;
  data_source: string;
  elo: number;
  surface_elo_json: string | null;
  attack_rating: number | null;
  defense_rating: number | null;
  offensive_rtg: number | null;
  defensive_rtg: number | null;
  pace: number | null;
  first_serve_win_pct: number | null;
  return_win_pct: number | null;
}

interface RawMatchRow {
  id: string;
  sport: string;
  league: string;
  match_date: string;
  season: string;
  venue: string | null;
  surface: string | null;
  best_of: number | null;
  home_id: string;
  home_name: string;
  away_id: string;
  away_name: string;
  status: string;
  data_source: string;
  source_detail?: string | null;
  home_score: number | null;
  away_score: number | null;
  extra_json: string;
  created_at: string;
  updated_at?: string | null;
}

interface RawPredictionRow {
  id: string;
  match_id: string;
  sport: string;
  model_version: string;
  generated_at: string;
  data_source: string;
  confidence_score: number;
  calibration_applied: number;
  markets_json: string;
  explainability_json: string;
  outcome_json: string | null;
}

interface RawBacktestRow {
  id: string;
  sport: string;
  run_at: string;
  data_source_filter: string;
  sample_count: number;
  train_window_min: number;
  accuracy: number;
  log_loss: number;
  brier_score: number;
  ece: number;
  calibration_bins_json: string;
  cumulative_metrics_json: string;
  model_weights_json: string;
  leakage_check_passed: number;
}

function mapMatchRow(row: RawMatchRow): MatchRecord {
  let extra: MatchExtra = {};
  try {
    extra = JSON.parse(row.extra_json || '{}') as MatchExtra;
  } catch {
    extra = {};
  }
  return {
    id: row.id,
    sport: row.sport as Sport,
    league: row.league,
    matchDate: row.match_date,
    season: row.season,
    venue: row.venue,
    surface: (row.surface as TennisSurface | null) ?? null,
    bestOf: row.best_of,
    homeId: row.home_id,
    homeName: row.home_name,
    awayId: row.away_id,
    awayName: row.away_name,
    status: row.status as MatchStatus,
    dataSource: row.data_source as DataSource,
    sourceDetail:
      row.source_detail ??
      (row.data_source === 'demo'
        ? 'Built-in Demo Dataset'
        : row.data_source === 'imported'
          ? 'Imported Real Data'
          : 'Manual Real Entry'),
    homeScore: row.home_score,
    awayScore: row.away_score,
    extra,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

function mapPredictionRow(row: RawPredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    sport: row.sport as Sport,
    modelVersion: row.model_version,
    generatedAt: row.generated_at,
    dataSource: row.data_source as DataSource,
    confidenceScore: row.confidence_score,
    calibrationApplied: Boolean(row.calibration_applied),
    markets: JSON.parse(row.markets_json),
    explainability: JSON.parse(row.explainability_json),
    outcome: row.outcome_json ? (JSON.parse(row.outcome_json) as PredictionOutcomeEval) : null,
  };
}

function mapBacktestRow(row: RawBacktestRow): BacktestRun {
  return {
    id: row.id,
    sport: row.sport as Sport,
    runAt: row.run_at,
    dataSourceFilter: row.data_source_filter as 'all' | 'demo' | 'real',
    sampleCount: row.sample_count,
    trainWindowMin: row.train_window_min,
    accuracy: row.accuracy,
    logLoss: row.log_loss,
    brierScore: row.brier_score,
    ece: row.ece,
    calibrationBins: JSON.parse(row.calibration_bins_json),
    cumulativeMetrics: JSON.parse(row.cumulative_metrics_json),
    modelWeights: JSON.parse(row.model_weights_json),
    leakageCheckPassed: Boolean(row.leakage_check_passed),
  };
}

export function getDemoMatchCount(): number {
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM matches WHERE data_source = 'demo'`).get() as { cnt: number };
  return row.cnt;
}

export function upsertCompetitor(c: Omit<Competitor, 'matchesPlayed' | 'wins' | 'draws' | 'losses' | 'recentForm'>): void {
  db.prepare(`
    INSERT INTO competitors (
      id, sport, name, short_code, league_or_tour, data_source, elo, surface_elo_json,
      attack_rating, defense_rating, offensive_rtg, defensive_rtg, pace,
      first_serve_win_pct, return_win_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      short_code = excluded.short_code,
      league_or_tour = excluded.league_or_tour,
      elo = excluded.elo,
      surface_elo_json = excluded.surface_elo_json,
      attack_rating = excluded.attack_rating,
      defense_rating = excluded.defense_rating,
      offensive_rtg = excluded.offensive_rtg,
      defensive_rtg = excluded.defensive_rtg,
      pace = excluded.pace,
      first_serve_win_pct = excluded.first_serve_win_pct,
      return_win_pct = excluded.return_win_pct
  `).run(
    c.id,
    c.sport,
    c.name,
    c.shortCode,
    c.leagueOrTour,
    c.dataSource,
    c.elo,
    c.surfaceElo ? JSON.stringify(c.surfaceElo) : null,
    c.attackRating ?? null,
    c.defenseRating ?? null,
    c.offensiveRtg ?? null,
    c.defensiveRtg ?? null,
    c.pace ?? null,
    c.firstServeWinPct ?? null,
    c.returnWinPct ?? null
  );
}

export function insertMatch(m: MatchRecord): void {
  const nowIso = m.updatedAt ?? m.createdAt ?? new Date().toISOString();
  const sourceDetail =
    m.sourceDetail ??
    (m.dataSource === 'demo'
      ? 'Built-in Demo Dataset'
      : m.dataSource === 'imported'
        ? 'CSV / JSON Import'
        : 'Manual Entry');

  db.prepare(`
    INSERT INTO matches (
      id, sport, league, match_date, season, venue, surface, best_of,
      home_id, home_name, away_id, away_name, status, data_source, source_detail,
      home_score, away_score, extra_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      league = excluded.league,
      match_date = excluded.match_date,
      season = excluded.season,
      venue = excluded.venue,
      surface = excluded.surface,
      best_of = excluded.best_of,
      home_id = excluded.home_id,
      home_name = excluded.home_name,
      away_id = excluded.away_id,
      away_name = excluded.away_name,
      status = excluded.status,
      data_source = excluded.data_source,
      source_detail = COALESCE(excluded.source_detail, matches.source_detail),
      home_score = excluded.home_score,
      away_score = excluded.away_score,
      extra_json = excluded.extra_json,
      updated_at = excluded.updated_at
  `).run(
    m.id,
    m.sport,
    m.league,
    m.matchDate,
    m.season,
    m.venue,
    m.surface,
    m.bestOf,
    m.homeId,
    m.homeName,
    m.awayId,
    m.awayName,
    m.status,
    m.dataSource,
    sourceDetail,
    m.homeScore,
    m.awayScore,
    JSON.stringify(m.extra ?? {}),
    m.createdAt,
    nowIso
  );
}

export function listMatches(options?: {
  sport?: Sport;
  status?: MatchStatus;
  dataSource?: 'all' | 'demo' | 'real';
  competitorId?: string;
}): MatchRecord[] {
  const clauses: string[] = [];
  const params: Array<string> = [];

  if (options?.sport) {
    clauses.push('sport = ?');
    params.push(options.sport);
  }
  if (options?.status) {
    clauses.push('status = ?');
    params.push(options.status);
  }
  if (options?.dataSource === 'demo') {
    clauses.push(`data_source = 'demo'`);
  } else if (options?.dataSource === 'real') {
    clauses.push(`data_source != 'demo'`);
  }
  if (options?.competitorId) {
    clauses.push('(home_id = ? OR away_id = ?)');
    params.push(options.competitorId, options.competitorId);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM matches ${where} ORDER BY match_date DESC, id DESC`)
    .all(...params) as unknown as RawMatchRow[];
  return rows.map(mapMatchRow);
}

export function getMatchById(id: string): MatchRecord | null {
  const row = db.prepare(`SELECT * FROM matches WHERE id = ?`).get(id) as unknown as RawMatchRow | undefined;
  return row ? mapMatchRow(row) : null;
}

export function listCompetitors(sport?: Sport, dataSourceFilter?: 'all' | 'demo' | 'real'): Competitor[] {
  const clauses: string[] = [];
  const params: string[] = [];
  if (sport) {
    clauses.push('sport = ?');
    params.push(sport);
  }
  if (dataSourceFilter === 'demo') {
    clauses.push(`data_source = 'demo'`);
  } else if (dataSourceFilter === 'real') {
    clauses.push(`data_source != 'demo'`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM competitors ${where} ORDER BY elo DESC, name ASC`)
    .all(...params) as unknown as RawCompetitorRow[];

  const completedMatches = listMatches({ sport, status: 'completed', dataSource: dataSourceFilter });

  return rows.map((r) => {
    const teamMatches = completedMatches
      .filter((m) => m.homeId === r.id || m.awayId === r.id)
      .sort((a, b) => a.matchDate.localeCompare(b.matchDate));

    let wins = 0;
    let draws = 0;
    let losses = 0;
    const form: Array<'W' | 'D' | 'L'> = [];

    for (const m of teamMatches) {
      if (m.homeScore === null || m.awayScore === null) continue;
      const isHome = m.homeId === r.id;
      const own = isHome ? m.homeScore : m.awayScore;
      const opp = isHome ? m.awayScore : m.homeScore;
      if (own > opp) {
        wins++;
        form.push('W');
      } else if (own < opp) {
        losses++;
        form.push('L');
      } else {
        draws++;
        form.push('D');
      }
    }

    return {
      id: r.id,
      sport: r.sport as Sport,
      name: r.name,
      shortCode: r.short_code,
      leagueOrTour: r.league_or_tour,
      dataSource: r.data_source as DataSource,
      elo: Math.round(r.elo),
      surfaceElo: r.surface_elo_json ? JSON.parse(r.surface_elo_json) : undefined,
      attackRating: r.attack_rating,
      defenseRating: r.defense_rating,
      offensiveRtg: r.offensive_rtg,
      defensiveRtg: r.defensive_rtg,
      pace: r.pace,
      firstServeWinPct: r.first_serve_win_pct,
      returnWinPct: r.return_win_pct,
      matchesPlayed: wins + draws + losses,
      wins,
      draws,
      losses,
      recentForm: form.slice(-5),
    };
  });
}

export function savePrediction(pred: PredictionRecord): void {
  db.prepare(`
    INSERT INTO predictions (
      id, match_id, sport, model_version, generated_at, data_source,
      confidence_score, calibration_applied, markets_json, explainability_json, outcome_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      generated_at = excluded.generated_at,
      confidence_score = excluded.confidence_score,
      calibration_applied = excluded.calibration_applied,
      markets_json = excluded.markets_json,
      explainability_json = excluded.explainability_json,
      outcome_json = excluded.outcome_json
  `).run(
    pred.id,
    pred.matchId,
    pred.sport,
    pred.modelVersion,
    pred.generatedAt,
    pred.dataSource,
    pred.confidenceScore,
    pred.calibrationApplied ? 1 : 0,
    JSON.stringify(pred.markets),
    JSON.stringify(pred.explainability),
    pred.outcome ? JSON.stringify(pred.outcome) : null
  );
}

export function getLatestPredictionForMatch(matchId: string): PredictionRecord | null {
  const row = db
    .prepare(`SELECT * FROM predictions WHERE match_id = ? ORDER BY generated_at DESC LIMIT 1`)
    .get(matchId) as unknown as RawPredictionRow | undefined;
  return row ? mapPredictionRow(row) : null;
}

export function listPredictionsForMatch(matchId: string): PredictionRecord[] {
  const rows = db
    .prepare(`SELECT * FROM predictions WHERE match_id = ? ORDER BY generated_at DESC`)
    .all(matchId) as unknown as RawPredictionRow[];
  return rows.map(mapPredictionRow);
}

export function listPredictions(options?: {
  sport?: Sport;
  dataSource?: 'all' | 'demo' | 'real';
  onlyEvaluated?: boolean;
}): PredictionRecord[] {
  const clauses: string[] = [];
  const params: string[] = [];

  if (options?.sport) {
    clauses.push('p.sport = ?');
    params.push(options.sport);
  }
  if (options?.dataSource === 'demo') {
    clauses.push(`p.data_source = 'demo'`);
  } else if (options?.dataSource === 'real') {
    clauses.push(`p.data_source != 'demo'`);
  }
  if (options?.onlyEvaluated) {
    clauses.push('p.outcome_json IS NOT NULL');
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT p.* FROM predictions p
       ORDER BY p.generated_at DESC`
    )
    .all() as unknown as RawPredictionRow[];

  // Filter via SQL if clauses exist
  const filteredRows =
    clauses.length > 0
      ? (db
          .prepare(`SELECT p.* FROM predictions p ${where} ORDER BY p.generated_at DESC`)
          .all(...params) as unknown as RawPredictionRow[])
      : rows;

  return filteredRows.map((row) => {
    const pred = mapPredictionRow(row);
    const match = getMatchById(pred.matchId);
    if (match) {
      pred.match = match;
    }
    return pred;
  });
}

export function saveBacktestRun(run: BacktestRun): void {
  db.prepare(`
    INSERT INTO backtest_runs (
      id, sport, run_at, data_source_filter, sample_count, train_window_min,
      accuracy, log_loss, brier_score, ece, calibration_bins_json,
      cumulative_metrics_json, model_weights_json, leakage_check_passed
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    run.id,
    run.sport,
    run.runAt,
    run.dataSourceFilter,
    run.sampleCount,
    run.trainWindowMin,
    run.accuracy,
    run.logLoss,
    run.brierScore,
    run.ece,
    JSON.stringify(run.calibrationBins),
    JSON.stringify(run.cumulativeMetrics),
    JSON.stringify(run.modelWeights),
    run.leakageCheckPassed ? 1 : 0
  );
}

export function getLatestBacktest(sport: Sport): BacktestRun | null {
  const row = db
    .prepare(`SELECT * FROM backtest_runs WHERE sport = ? ORDER BY run_at DESC LIMIT 1`)
    .get(sport) as unknown as RawBacktestRow | undefined;
  return row ? mapBacktestRow(row) : null;
}

export function listBacktests(sport?: Sport): BacktestRun[] {
  const rows = sport
    ? (db
        .prepare(`SELECT * FROM backtest_runs WHERE sport = ? ORDER BY run_at DESC LIMIT 20`)
        .all(sport) as unknown as RawBacktestRow[])
    : (db
        .prepare(`SELECT * FROM backtest_runs ORDER BY run_at DESC LIMIT 30`)
        .all() as unknown as RawBacktestRow[]);
  return rows.map(mapBacktestRow);
}

export function updateMatchResult(
  matchId: string,
  homeScore: number,
  awayScore: number,
  extraUpdates?: Partial<MatchExtra>
): MatchRecord | null {
  const existing = getMatchById(matchId);
  if (!existing) return null;

  const mergedExtra = { ...existing.extra, ...extraUpdates };
  const nowIso = new Date().toISOString();
  db.prepare(`
    UPDATE matches
    SET status = 'completed', home_score = ?, away_score = ?, extra_json = ?, updated_at = ?
    WHERE id = ?
  `).run(homeScore, awayScore, JSON.stringify(mergedExtra), nowIso, matchId);

  return getMatchById(matchId);
}

export function findDuplicateMatch(params: {
  sport: Sport;
  matchDate: string;
  homeName: string;
  awayName: string;
  scope: 'demo' | 'real';
}): MatchRecord | null {
  const scopeClause = params.scope === 'demo' ? `data_source = 'demo'` : `data_source != 'demo'`;
  const normHome = params.homeName.trim().toLowerCase();
  const normAway = params.awayName.trim().toLowerCase();
  const row = db
    .prepare(
      `SELECT * FROM matches
       WHERE sport = ? AND match_date = ? AND ${scopeClause}
         AND LOWER(TRIM(home_name)) = ? AND LOWER(TRIM(away_name)) = ?
       LIMIT 1`
    )
    .get(params.sport, params.matchDate, normHome, normAway) as unknown as RawMatchRow | undefined;
  return row ? mapMatchRow(row) : null;
}

export function saveDatasetSourceLog(log: {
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
  errorMessage?: string | null;
}): void {
  db.prepare(`
    INSERT INTO dataset_sources (
      id, sport, provider_id, provider_name, data_tier, league_or_feed,
      last_updated_at, records_imported, duplicates_skipped, validation_rejected,
      status, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    log.id,
    log.sport,
    log.providerId,
    log.providerName,
    log.dataTier,
    log.leagueOrFeed,
    log.lastUpdatedAt,
    log.recordsImported,
    log.duplicatesSkipped,
    log.validationRejected,
    log.status,
    log.errorMessage ?? null
  );
}

export function listDatasetSourceLogs(sport?: Sport, limit = 25) {
  const rows = sport
    ? (db
        .prepare(`SELECT * FROM dataset_sources WHERE sport = ? ORDER BY last_updated_at DESC LIMIT ?`)
        .all(sport, limit) as Array<{
        id: string;
        sport: string;
        provider_id: string;
        provider_name: string;
        data_tier: string;
        league_or_feed: string;
        last_updated_at: string;
        records_imported: number;
        duplicates_skipped: number;
        validation_rejected: number;
        status: string;
        error_message: string | null;
      }>)
    : (db
        .prepare(`SELECT * FROM dataset_sources ORDER BY last_updated_at DESC LIMIT ?`)
        .all(limit) as Array<{
        id: string;
        sport: string;
        provider_id: string;
        provider_name: string;
        data_tier: string;
        league_or_feed: string;
        last_updated_at: string;
        records_imported: number;
        duplicates_skipped: number;
        validation_rejected: number;
        status: string;
        error_message: string | null;
      }>);

  return rows.map((r) => ({
    id: r.id,
    sport: r.sport as Sport,
    providerId: r.provider_id,
    providerName: r.provider_name,
    dataTier: (r.data_tier === 'demo' ? 'demo' : 'real') as 'demo' | 'real',
    leagueOrFeed: r.league_or_feed,
    lastUpdatedAt: r.last_updated_at,
    recordsImported: r.records_imported,
    duplicatesSkipped: r.duplicates_skipped,
    validationRejected: r.validation_rejected,
    status: r.status as 'success' | 'partial' | 'empty' | 'error',
    errorMessage: r.error_message,
  }));
}

export function saveEvaluationReport(report: SportEvaluationReport): void {
  const id = `${report.sport}_${report.dataTier}`;
  db.prepare(`
    INSERT INTO evaluation_reports (id, sport, data_tier, generated_at, report_json)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      generated_at = excluded.generated_at,
      report_json = excluded.report_json
  `).run(id, report.sport, report.dataTier, report.generatedAt, JSON.stringify(report));
}

export function getEvaluationReport(sport: Sport, dataTier: 'real' | 'demo'): SportEvaluationReport | null {
  const id = `${sport}_${dataTier}`;
  const row = db
    .prepare(`SELECT report_json FROM evaluation_reports WHERE id = ?`)
    .get(id) as { report_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.report_json) as SportEvaluationReport;
  } catch {
    return null;
  }
}

export function saveSystemHealthReport(report: SystemHealthReport): void {
  db.prepare(`
    INSERT INTO qa_reports (id, generated_at, report_json)
    VALUES ('latest', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      generated_at = excluded.generated_at,
      report_json = excluded.report_json
  `).run(report.generatedAt ?? new Date().toISOString(), JSON.stringify(report));
}

export function getStoredSystemHealthReport(): SystemHealthReport | null {
  const row = db
    .prepare(`SELECT report_json FROM qa_reports WHERE id = 'latest'`)
    .get() as { report_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.report_json) as SystemHealthReport;
  } catch {
    return null;
  }
}

export function clearDemoData(): void {
  db.exec(`
    DELETE FROM predictions WHERE data_source = 'demo';
    DELETE FROM matches WHERE data_source = 'demo';
    DELETE FROM competitors WHERE data_source = 'demo';
    DELETE FROM evaluation_reports WHERE data_tier = 'demo';
  `);
}

export function slugifyId(prefix: string, name: string): string {
  const clean = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return `${prefix}_${clean}`;
}

export function getUserSettings(): UserSettings {
  const rows = db
    .prepare(`SELECT key, value_json, updated_at FROM user_settings`)
    .all() as Array<{ key: string; value_json: string; updated_at: string }>;

  const map = new Map<string, unknown>();
  let latestUpdate = '';
  for (const r of rows) {
    try {
      map.set(r.key, JSON.parse(r.value_json));
    } catch {
      // ignore malformed setting row
    }
    if (r.updated_at > latestUpdate) {
      latestUpdate = r.updated_at;
    }
  }

  const rawFilter = map.get('dataSourceFilter');
  const dataSourceFilter: UserSettings['dataSourceFilter'] =
    rawFilter === 'demo' || rawFilter === 'real' ? rawFilter : 'all';

  const validSections: Array<UserSettings['defaultSection']> = [
    'overview',
    'football',
    'basketball',
    'tennis',
    'backtesting',
    'history',
    'import',
    'health',
  ];
  const rawSection = map.get('defaultSection') as UserSettings['defaultSection'];
  const defaultSection: UserSettings['defaultSection'] = validSections.includes(rawSection)
    ? rawSection
    : 'overview';

  const rawSport = map.get('preferredSport');
  const preferredSport: Sport =
    rawSport === 'basketball' || rawSport === 'tennis' ? rawSport : 'football';

  const lastManualBackup = (map.get('lastManualBackup') as UserSettings['lastManualBackup']) ?? null;

  return {
    dataSourceFilter,
    defaultSection,
    preferredSport,
    lastManualBackup,
    updatedAt: latestUpdate || new Date().toISOString(),
  };
}

export function updateUserSettings(patch: Partial<Omit<UserSettings, 'updatedAt'>>): UserSettings {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO user_settings (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `);

  if (patch.dataSourceFilter === 'all' || patch.dataSourceFilter === 'demo' || patch.dataSourceFilter === 'real') {
    stmt.run('dataSourceFilter', JSON.stringify(patch.dataSourceFilter), nowIso);
  }
  if (patch.defaultSection) {
    stmt.run('defaultSection', JSON.stringify(patch.defaultSection), nowIso);
  }
  if (patch.preferredSport === 'football' || patch.preferredSport === 'basketball' || patch.preferredSport === 'tennis') {
    stmt.run('preferredSport', JSON.stringify(patch.preferredSport), nowIso);
  }
  if (patch.lastManualBackup !== undefined) {
    stmt.run('lastManualBackup', JSON.stringify(patch.lastManualBackup), nowIso);
  }

  return getUserSettings();
}

export function getStorageStatus(): StorageStatusReport {
  try {
    db.exec(`PRAGMA wal_checkpoint(PASSIVE);`);
  } catch {
    // Non-fatal if locked briefly
  }

  const count = (sql: string): number => (db.prepare(sql).get() as { c: number }).c;
  const walPath = `${DB_PATH}-wal`;
  const fileSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  const walSizeBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
  const isCustomVolumeConfigured = Boolean(process.env.PREDICTOR_DB_PATH?.trim() || process.env.DATA_DIR?.trim());
  const relPath = path.relative(process.cwd(), DB_PATH);
  const displayPath = relPath && !relPath.startsWith('..') ? `./${relPath}` : DB_PATH;

  let preRestoreSafetyCreatedAt: string | null = null;
  const hasPreRestoreSafetyBackup = fs.existsSync(PRE_RESTORE_SAFETY_PATH);
  if (hasPreRestoreSafetyBackup) {
    try {
      preRestoreSafetyCreatedAt = fs.statSync(PRE_RESTORE_SAFETY_PATH).mtime.toISOString();
    } catch {
      preRestoreSafetyCreatedAt = null;
    }
  }

  return {
    engine: 'sqlite',
    sqliteMode: 'WAL',
    dbPath: displayPath,
    isCustomVolumeConfigured,
    fileSizeBytes,
    walSizeBytes,
    browserStorageUsed: {
      localStorage: false,
      sessionStorage: false,
      indexedDbMirror: 'optional_client_snapshot',
      urlHashNavigation: true,
    },
    tableCounts: {
      competitors: count(`SELECT COUNT(*) AS c FROM competitors`),
      matches: count(`SELECT COUNT(*) AS c FROM matches`),
      verifiedMatches: count(`SELECT COUNT(*) AS c FROM matches WHERE status = 'completed'`),
      predictions: count(`SELECT COUNT(*) AS c FROM predictions`),
      evaluatedPredictions: count(`SELECT COUNT(*) AS c FROM predictions WHERE outcome_json IS NOT NULL`),
      backtestRuns: count(`SELECT COUNT(*) AS c FROM backtest_runs`),
      datasetSources: count(`SELECT COUNT(*) AS c FROM dataset_sources`),
      evaluationReports: count(`SELECT COUNT(*) AS c FROM evaluation_reports`),
      qaReports: count(`SELECT COUNT(*) AS c FROM qa_reports`),
      userSettings: count(`SELECT COUNT(*) AS c FROM user_settings`),
    },
    hasPreRestoreSafetyBackup,
    preRestoreSafetyCreatedAt,
    deploymentPersistenceNote: isCustomVolumeConfigured
      ? 'Custom SQLite storage path configured via environment variable. Ensure the target directory is backed by a persistent disk volume in production.'
      : 'SQLite persists to ./data/predictor.db across browser refreshes and in-place restarts. For stateless container hosts (e.g., Cloud Run without a mounted volume), set PREDICTOR_DB_PATH to a mounted persistent volume or download a manual backup before redeploying.',
    lastCheckedAt: new Date().toISOString(),
  };
}


