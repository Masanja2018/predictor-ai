import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BackupArchive,
  BackupRestoreResult,
  BackupTableCounts,
  Sport,
} from '../src/types/predictor.ts';
import {
  BACKUPS_DIR,
  PRE_RESTORE_SAFETY_PATH,
  db,
  updateUserSettings,
} from './db.ts';
import { refreshEvaluationReports } from './ml/evaluation.ts';

function getTableCounts(): BackupTableCounts {
  const cnt = (sql: string): number => (db.prepare(sql).get() as { c: number }).c;
  return {
    competitors: cnt(`SELECT COUNT(*) AS c FROM competitors`),
    matches: cnt(`SELECT COUNT(*) AS c FROM matches`),
    predictions: cnt(`SELECT COUNT(*) AS c FROM predictions`),
    backtestRuns: cnt(`SELECT COUNT(*) AS c FROM backtest_runs`),
    datasetSources: cnt(`SELECT COUNT(*) AS c FROM dataset_sources`),
    evaluationReports: cnt(`SELECT COUNT(*) AS c FROM evaluation_reports`),
    qaReports: cnt(`SELECT COUNT(*) AS c FROM qa_reports`),
    userSettings: cnt(`SELECT COUNT(*) AS c FROM user_settings`),
  };
}

function emptyCounts(): BackupTableCounts {
  return {
    competitors: 0,
    matches: 0,
    predictions: 0,
    backtestRuns: 0,
    datasetSources: 0,
    evaluationReports: 0,
    qaReports: 0,
    userSettings: 0,
  };
}

function computeChecksum(tables: BackupArchive['tables']): string {
  return crypto.createHash('sha256').update(JSON.stringify(tables)).digest('hex');
}

export function createBackupArchive(options?: { recordExport?: boolean }): BackupArchive {
  try {
    db.exec(`PRAGMA wal_checkpoint(PASSIVE);`);
  } catch {
    // Non-fatal if checkpoint waits
  }

  const tables: BackupArchive['tables'] = {
    competitors: db.prepare(`SELECT * FROM competitors ORDER BY id ASC`).all() as Array<Record<string, unknown>>,
    matches: db.prepare(`SELECT * FROM matches ORDER BY match_date ASC, id ASC`).all() as Array<Record<string, unknown>>,
    predictions: db
      .prepare(`SELECT * FROM predictions ORDER BY generated_at ASC, id ASC`)
      .all() as Array<Record<string, unknown>>,
    backtest_runs: db
      .prepare(`SELECT * FROM backtest_runs ORDER BY run_at ASC, id ASC`)
      .all() as Array<Record<string, unknown>>,
    dataset_sources: db
      .prepare(`SELECT * FROM dataset_sources ORDER BY last_updated_at ASC, id ASC`)
      .all() as Array<Record<string, unknown>>,
    evaluation_reports: db
      .prepare(`SELECT * FROM evaluation_reports ORDER BY id ASC`)
      .all() as Array<Record<string, unknown>>,
    qa_reports: db.prepare(`SELECT * FROM qa_reports ORDER BY id ASC`).all() as Array<Record<string, unknown>>,
    user_settings: db.prepare(`SELECT * FROM user_settings ORDER BY key ASC`).all() as Array<Record<string, unknown>>,
  };

  const exportedAt = new Date().toISOString();
  const baseArchive: BackupArchive = {
    schemaVersion: 2,
    app: 'PREDICTOR AI',
    storageEngine: 'sqlite',
    exportedAt,
    checksum: computeChecksum(tables),
    counts: {
      competitors: tables.competitors.length,
      matches: tables.matches.length,
      predictions: tables.predictions.length,
      backtestRuns: tables.backtest_runs.length,
      datasetSources: tables.dataset_sources.length,
      evaluationReports: tables.evaluation_reports.length,
      qaReports: tables.qa_reports.length,
      userSettings: tables.user_settings?.length ?? 0,
    },
    tables,
  };

  const jsonBytes = Buffer.byteLength(JSON.stringify(baseArchive, null, 2), 'utf8');
  baseArchive.fileSizeBytes = jsonBytes;

  if (options?.recordExport) {
    updateUserSettings({
      lastManualBackup: {
        createdAt: exportedAt,
        format: 'json',
        fileSizeBytes: jsonBytes,
        matchesCount: baseArchive.counts.matches,
        predictionsCount: baseArchive.counts.predictions,
      },
    });
  }

  return baseArchive;
}

export function exportSqliteSnapshotFile(options?: { recordExport?: boolean }): {
  buffer: Buffer;
  filename: string;
  createdAt: string;
} {
  const createdAt = new Date().toISOString();
  const stamp = createdAt.replace(/[:.]/g, '-').slice(0, 19);
  const tempFile = path.join(os.tmpdir(), `predictor-ai-${stamp}-${crypto.randomUUID().slice(0, 6)}.db`);
  try {
    db.exec(`PRAGMA wal_checkpoint(PASSIVE);`);
    const escapedPath = tempFile.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escapedPath}';`);
    const buffer = fs.readFileSync(tempFile);

    if (options?.recordExport) {
      const counts = getTableCounts();
      updateUserSettings({
        lastManualBackup: {
          createdAt,
          format: 'sqlite',
          fileSizeBytes: buffer.length,
          matchesCount: counts.matches,
          predictionsCount: counts.predictions,
        },
      });
    }

    return {
      buffer,
      filename: `predictor-ai-sqlite-${stamp}.db`,
      createdAt,
    };
  } finally {
    if (fs.existsSync(tempFile)) {
      fs.unlinkSync(tempFile);
    }
  }
}

function savePreRestoreSafetyBackup(): boolean {
  try {
    if (!fs.existsSync(BACKUPS_DIR)) {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    }
    const safetyArchive = createBackupArchive({ recordExport: false });
    fs.writeFileSync(PRE_RESTORE_SAFETY_PATH, JSON.stringify(safetyArchive, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function readPreRestoreSafetyBackup(): { buffer: Buffer; filename: string } | null {
  if (!fs.existsSync(PRE_RESTORE_SAFETY_PATH)) return null;
  const buffer = fs.readFileSync(PRE_RESTORE_SAFETY_PATH);
  return {
    buffer,
    filename: 'predictor-ai-pre-restore-safety.json',
  };
}

function asArray(val: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(val)) return null;
  if (!val.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))) {
    return null;
  }
  return val as Array<Record<string, unknown>>;
}

function isValidSport(val: unknown): val is Sport {
  return val === 'football' || val === 'basketball' || val === 'tennis';
}

export function validateBackupArchive(raw: unknown): {
  valid: boolean;
  checksumVerified: boolean;
  errors: string[];
  warnings: string[];
  archiveExportedAt: string | null;
  archiveSizeBytes: number | null;
  archiveCounts: BackupTableCounts;
  tables: BackupArchive['tables'] | null;
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      valid: false,
      checksumVerified: false,
      errors: ['Backup file must be a JSON object.'],
      warnings: [],
      archiveExportedAt: null,
      archiveSizeBytes: null,
      archiveCounts: emptyCounts(),
      tables: null,
    };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1 && obj.schemaVersion !== 2) {
    errors.push(`Unsupported or missing schemaVersion (${String(obj.schemaVersion ?? 'none')}). Expected 1 or 2.`);
  }
  if (!obj.tables || typeof obj.tables !== 'object' || Array.isArray(obj.tables)) {
    errors.push('Missing "tables" object in backup archive.');
    return {
      valid: false,
      checksumVerified: false,
      errors,
      warnings,
      archiveExportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
      archiveSizeBytes: typeof obj.fileSizeBytes === 'number' ? obj.fileSizeBytes : null,
      archiveCounts: emptyCounts(),
      tables: null,
    };
  }

  const rawTables = obj.tables as Record<string, unknown>;
  const competitors = asArray(rawTables.competitors);
  const matches = asArray(rawTables.matches);
  const predictions = asArray(rawTables.predictions);
  const backtestRuns = asArray(rawTables.backtest_runs);
  const datasetSources = asArray(rawTables.dataset_sources);
  const evaluationReports = asArray(rawTables.evaluation_reports);
  const qaReports = asArray(rawTables.qa_reports ?? []);
  const userSettings = asArray(rawTables.user_settings ?? []);

  if (
    !competitors ||
    !matches ||
    !predictions ||
    !backtestRuns ||
    !datasetSources ||
    !evaluationReports ||
    !qaReports ||
    !userSettings
  ) {
    errors.push('One or more backup tables are missing or not valid arrays.');
    return {
      valid: false,
      checksumVerified: false,
      errors,
      warnings,
      archiveExportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
      archiveSizeBytes: typeof obj.fileSizeBytes === 'number' ? obj.fileSizeBytes : null,
      archiveCounts: emptyCounts(),
      tables: null,
    };
  }

  const tables: BackupArchive['tables'] = {
    competitors,
    matches,
    predictions,
    backtest_runs: backtestRuns,
    dataset_sources: datasetSources,
    evaluation_reports: evaluationReports,
    qa_reports: qaReports,
    user_settings: userSettings,
  };

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (
      typeof m.id !== 'string' ||
      !isValidSport(m.sport) ||
      typeof m.home_name !== 'string' ||
      typeof m.away_name !== 'string'
    ) {
      errors.push(`Invalid match record at index ${i}.`);
      break;
    }
  }

  for (let i = 0; i < predictions.length; i++) {
    const p = predictions[i];
    if (typeof p.id !== 'string' || typeof p.match_id !== 'string' || !isValidSport(p.sport)) {
      errors.push(`Invalid prediction record at index ${i}.`);
      break;
    }
  }

  let checksumVerified = false;
  if (typeof obj.checksum === 'string' && obj.checksum.length > 0) {
    // Support v1 backups whose checksum excluded user_settings if user_settings is empty
    const expectedV2 = computeChecksum(tables);
    const tablesWithoutSettings: BackupArchive['tables'] = {
      competitors,
      matches,
      predictions,
      backtest_runs: backtestRuns,
      dataset_sources: datasetSources,
      evaluation_reports: evaluationReports,
      qa_reports: qaReports,
    };
    const expectedV1 = computeChecksum(tablesWithoutSettings);
    checksumVerified = expectedV2 === obj.checksum || expectedV1 === obj.checksum;
    if (!checksumVerified) {
      warnings.push(
        'Archive SHA-256 checksum does not match the serialized tables payload (possibly edited manually). Proceeding only after structural validation.'
      );
    }
  } else {
    warnings.push('Backup archive did not include a SHA-256 checksum.');
  }

  const approxBytes =
    typeof obj.fileSizeBytes === 'number'
      ? obj.fileSizeBytes
      : Buffer.byteLength(JSON.stringify(raw), 'utf8');

  return {
    valid: errors.length === 0,
    checksumVerified,
    errors,
    warnings,
    archiveExportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
    archiveSizeBytes: approxBytes,
    archiveCounts: {
      competitors: competitors.length,
      matches: matches.length,
      predictions: predictions.length,
      backtestRuns: backtestRuns.length,
      datasetSources: datasetSources.length,
      evaluationReports: evaluationReports.length,
      qaReports: qaReports.length,
      userSettings: userSettings.length,
    },
    tables,
  };
}

function strOrNull(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

function numOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function restoreBackupArchive(
  raw: unknown,
  options?: { mode?: 'merge' | 'replace'; dryRun?: boolean; archiveFormat?: 'json' | 'sqlite'; archiveSizeBytes?: number }
): BackupRestoreResult {
  const mode: 'merge' | 'replace' = options?.mode === 'replace' ? 'replace' : 'merge';
  const dryRun = Boolean(options?.dryRun);
  const archiveFormat = options?.archiveFormat ?? 'json';
  const validation = validateBackupArchive(raw);
  const countsBefore = getTableCounts();

  if (!validation.valid || !validation.tables) {
    return {
      dryRun,
      mode,
      archiveFormat,
      valid: false,
      checksumVerified: validation.checksumVerified,
      errors: validation.errors,
      warnings: validation.warnings,
      archiveExportedAt: validation.archiveExportedAt,
      archiveSizeBytes: options?.archiveSizeBytes ?? validation.archiveSizeBytes,
      archiveCounts: validation.archiveCounts,
      restoredCounts: emptyCounts(),
      skippedExistingCounts: emptyCounts(),
      countsAfter: countsBefore,
      restoredAt: new Date().toISOString(),
    };
  }

  const tables = validation.tables;
  const userSettingsRows = tables.user_settings ?? [];

  if (dryRun) {
    const existingCompetitorIds = new Set(
      (db.prepare(`SELECT id FROM competitors`).all() as Array<{ id: string }>).map((r) => r.id)
    );
    const existingMatchIds = new Set(
      (db.prepare(`SELECT id FROM matches`).all() as Array<{ id: string }>).map((r) => r.id)
    );
    const existingPredIds = new Set(
      (db.prepare(`SELECT id FROM predictions`).all() as Array<{ id: string }>).map((r) => r.id)
    );
    const existingSettingKeys = new Set(
      (db.prepare(`SELECT key FROM user_settings`).all() as Array<{ key: string }>).map((r) => r.key)
    );

    const wouldRestore: BackupTableCounts =
      mode === 'replace'
        ? validation.archiveCounts
        : {
            competitors: tables.competitors.filter((r) => !existingCompetitorIds.has(String(r.id))).length,
            matches: tables.matches.filter((r) => !existingMatchIds.has(String(r.id))).length,
            predictions: tables.predictions.filter((r) => !existingPredIds.has(String(r.id))).length,
            backtestRuns: tables.backtest_runs.length,
            datasetSources: tables.dataset_sources.length,
            evaluationReports: tables.evaluation_reports.length,
            qaReports: tables.qa_reports.length,
            userSettings: userSettingsRows.filter((r) => !existingSettingKeys.has(String(r.key))).length,
          };

    return {
      dryRun: true,
      mode,
      archiveFormat,
      valid: true,
      checksumVerified: validation.checksumVerified,
      errors: [],
      warnings: validation.warnings,
      archiveExportedAt: validation.archiveExportedAt,
      archiveSizeBytes: options?.archiveSizeBytes ?? validation.archiveSizeBytes,
      archiveCounts: validation.archiveCounts,
      restoredCounts: wouldRestore,
      skippedExistingCounts: {
        competitors: validation.archiveCounts.competitors - wouldRestore.competitors,
        matches: validation.archiveCounts.matches - wouldRestore.matches,
        predictions: validation.archiveCounts.predictions - wouldRestore.predictions,
        backtestRuns: 0,
        datasetSources: 0,
        evaluationReports: 0,
        qaReports: 0,
        userSettings: validation.archiveCounts.userSettings - wouldRestore.userSettings,
      },
      countsAfter: countsBefore,
      restoredAt: new Date().toISOString(),
    };
  }

  let preRestoreSafetySaved = false;
  if (mode === 'replace') {
    preRestoreSafetySaved = savePreRestoreSafetyBackup();
  }

  const restored = emptyCounts();
  const skipped = emptyCounts();
  const touchedSports = new Set<Sport>();

  db.exec(`BEGIN IMMEDIATE;`);
  try {
    if (mode === 'replace') {
      db.exec(`
        DELETE FROM predictions;
        DELETE FROM matches;
        DELETE FROM competitors;
        DELETE FROM backtest_runs;
        DELETE FROM dataset_sources;
        DELETE FROM evaluation_reports;
        DELETE FROM qa_reports;
        DELETE FROM user_settings;
      `);
    }

    const insertCompetitorStmt = db.prepare(`
      INSERT OR IGNORE INTO competitors (
        id, sport, name, short_code, league_or_tour, data_source, elo, surface_elo_json,
        attack_rating, defense_rating, offensive_rtg, defensive_rtg, pace,
        first_serve_win_pct, return_win_pct
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const c of tables.competitors) {
      const info = insertCompetitorStmt.run(
        String(c.id),
        String(c.sport),
        String(c.name),
        String(c.short_code ?? 'CMP'),
        String(c.league_or_tour ?? 'General'),
        String(c.data_source ?? 'imported'),
        numOrNull(c.elo) ?? 1500,
        strOrNull(c.surface_elo_json),
        numOrNull(c.attack_rating),
        numOrNull(c.defense_rating),
        numOrNull(c.offensive_rtg),
        numOrNull(c.defensive_rtg),
        numOrNull(c.pace),
        numOrNull(c.first_serve_win_pct),
        numOrNull(c.return_win_pct)
      );
      if (info.changes > 0) restored.competitors++;
      else skipped.competitors++;
    }

    const dupMatchStmt = db.prepare(`
      SELECT id FROM matches
      WHERE sport = ? AND match_date = ?
        AND LOWER(TRIM(home_name)) = ? AND LOWER(TRIM(away_name)) = ?
        AND ((data_source = 'demo' AND ? = 'demo') OR (data_source != 'demo' AND ? != 'demo'))
      LIMIT 1
    `);

    const insertMatchStmt = db.prepare(`
      INSERT OR IGNORE INTO matches (
        id, sport, league, match_date, season, venue, surface, best_of,
        home_id, home_name, away_id, away_name, status, data_source, source_detail,
        home_score, away_score, extra_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const remappedMatchIds = new Map<string, string>();
    for (const m of tables.matches) {
      const id = String(m.id);
      const sport = String(m.sport) as Sport;
      const ds = String(m.data_source ?? 'imported');
      const existingLogical =
        mode === 'merge'
          ? (dupMatchStmt.get(
              sport,
              String(m.match_date),
              String(m.home_name).trim().toLowerCase(),
              String(m.away_name).trim().toLowerCase(),
              ds,
              ds
            ) as { id: string } | undefined)
          : undefined;

      if (existingLogical && existingLogical.id !== id) {
        remappedMatchIds.set(id, existingLogical.id);
        skipped.matches++;
        continue;
      }

      const info = insertMatchStmt.run(
        id,
        sport,
        String(m.league ?? 'General'),
        String(m.match_date),
        String(m.season ?? String(m.match_date).slice(0, 4)),
        strOrNull(m.venue),
        strOrNull(m.surface),
        numOrNull(m.best_of),
        String(m.home_id ?? ''),
        String(m.home_name),
        String(m.away_id ?? ''),
        String(m.away_name),
        String(m.status ?? 'scheduled'),
        ds,
        strOrNull(m.source_detail),
        numOrNull(m.home_score),
        numOrNull(m.away_score),
        typeof m.extra_json === 'string' ? m.extra_json : '{}',
        String(m.created_at ?? new Date().toISOString()),
        String(m.updated_at ?? m.created_at ?? new Date().toISOString())
      );
      if (info.changes > 0) {
        restored.matches++;
        touchedSports.add(sport);
      } else {
        skipped.matches++;
      }
    }

    const validMatchIds = new Set(
      (db.prepare(`SELECT id FROM matches`).all() as Array<{ id: string }>).map((r) => r.id)
    );

    const insertPredictionStmt = db.prepare(`
      INSERT OR IGNORE INTO predictions (
        id, match_id, sport, model_version, generated_at, data_source,
        confidence_score, calibration_applied, markets_json, explainability_json, outcome_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of tables.predictions) {
      const originalMatchId = String(p.match_id);
      const targetMatchId = remappedMatchIds.get(originalMatchId) ?? originalMatchId;
      if (!validMatchIds.has(targetMatchId)) {
        skipped.predictions++;
        continue;
      }
      const sport = String(p.sport) as Sport;
      const info = insertPredictionStmt.run(
        String(p.id),
        targetMatchId,
        sport,
        String(p.model_version ?? '1.0'),
        String(p.generated_at ?? new Date().toISOString()),
        String(p.data_source ?? 'imported'),
        numOrNull(p.confidence_score) ?? 0.5,
        p.calibration_applied ? 1 : 0,
        typeof p.markets_json === 'string' ? p.markets_json : JSON.stringify(p.markets_json ?? {}),
        typeof p.explainability_json === 'string' ? p.explainability_json : JSON.stringify(p.explainability_json ?? {}),
        p.outcome_json === null || p.outcome_json === undefined
          ? null
          : typeof p.outcome_json === 'string'
            ? p.outcome_json
            : JSON.stringify(p.outcome_json)
      );
      if (info.changes > 0) {
        restored.predictions++;
        touchedSports.add(sport);
      } else {
        skipped.predictions++;
      }
    }

    const insertBacktestStmt = db.prepare(`
      INSERT OR IGNORE INTO backtest_runs (
        id, sport, run_at, data_source_filter, sample_count, train_window_min,
        accuracy, log_loss, brier_score, ece, calibration_bins_json,
        cumulative_metrics_json, model_weights_json, leakage_check_passed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const b of tables.backtest_runs) {
      const info = insertBacktestStmt.run(
        String(b.id),
        String(b.sport),
        String(b.run_at),
        String(b.data_source_filter ?? 'all'),
        numOrNull(b.sample_count) ?? 0,
        numOrNull(b.train_window_min) ?? 0,
        numOrNull(b.accuracy) ?? 0,
        numOrNull(b.log_loss) ?? 0,
        numOrNull(b.brier_score) ?? 0,
        numOrNull(b.ece) ?? 0,
        typeof b.calibration_bins_json === 'string' ? b.calibration_bins_json : '[]',
        typeof b.cumulative_metrics_json === 'string' ? b.cumulative_metrics_json : '[]',
        typeof b.model_weights_json === 'string' ? b.model_weights_json : '{}',
        b.leakage_check_passed ? 1 : 0
      );
      if (info.changes > 0) restored.backtestRuns++;
      else skipped.backtestRuns++;
    }

    const insertSourceStmt = db.prepare(`
      INSERT OR IGNORE INTO dataset_sources (
        id, sport, provider_id, provider_name, data_tier, league_or_feed,
        last_updated_at, records_imported, duplicates_skipped, validation_rejected,
        status, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const s of tables.dataset_sources) {
      const info = insertSourceStmt.run(
        String(s.id),
        String(s.sport),
        String(s.provider_id),
        String(s.provider_name),
        String(s.data_tier ?? 'real'),
        String(s.league_or_feed ?? 'Import'),
        String(s.last_updated_at ?? new Date().toISOString()),
        numOrNull(s.records_imported) ?? 0,
        numOrNull(s.duplicates_skipped) ?? 0,
        numOrNull(s.validation_rejected) ?? 0,
        String(s.status ?? 'success'),
        strOrNull(s.error_message)
      );
      if (info.changes > 0) restored.datasetSources++;
      else skipped.datasetSources++;
    }

    const insertEvalStmt = db.prepare(`
      INSERT OR IGNORE INTO evaluation_reports (id, sport, data_tier, generated_at, report_json)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const e of tables.evaluation_reports) {
      const info = insertEvalStmt.run(
        String(e.id),
        String(e.sport),
        String(e.data_tier),
        String(e.generated_at ?? new Date().toISOString()),
        typeof e.report_json === 'string' ? e.report_json : JSON.stringify(e.report_json ?? {})
      );
      if (info.changes > 0) restored.evaluationReports++;
      else skipped.evaluationReports++;
    }

    const insertQaStmt = db.prepare(`
      INSERT OR IGNORE INTO qa_reports (id, generated_at, report_json)
      VALUES (?, ?, ?)
    `);

    for (const q of tables.qa_reports) {
      const info = insertQaStmt.run(
        String(q.id),
        String(q.generated_at ?? new Date().toISOString()),
        typeof q.report_json === 'string' ? q.report_json : JSON.stringify(q.report_json ?? {})
      );
      if (info.changes > 0) restored.qaReports++;
      else skipped.qaReports++;
    }

    const insertSettingStmt = db.prepare(`
      INSERT OR IGNORE INTO user_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
    `);

    for (const st of userSettingsRows) {
      if (typeof st.key !== 'string') continue;
      const info = insertSettingStmt.run(
        st.key,
        typeof st.value_json === 'string' ? st.value_json : JSON.stringify(st.value_json ?? null),
        String(st.updated_at ?? new Date().toISOString())
      );
      if (info.changes > 0) restored.userSettings++;
      else skipped.userSettings++;
    }

    db.exec(`COMMIT;`);
  } catch (err) {
    db.exec(`ROLLBACK;`);
    throw err;
  }

  for (const sp of touchedSports) {
    refreshEvaluationReports(sp);
  }
  if (mode === 'replace') {
    refreshEvaluationReports();
  }

  return {
    dryRun: false,
    mode,
    archiveFormat,
    valid: true,
    checksumVerified: validation.checksumVerified,
    errors: [],
    warnings: validation.warnings,
    archiveExportedAt: validation.archiveExportedAt,
    archiveSizeBytes: options?.archiveSizeBytes ?? validation.archiveSizeBytes,
    archiveCounts: validation.archiveCounts,
    restoredCounts: restored,
    skippedExistingCounts: skipped,
    countsAfter: getTableCounts(),
    preRestoreSafetySaved,
    restoredAt: new Date().toISOString(),
  };
}

export function restoreSqliteSnapshotBuffer(
  buffer: Buffer,
  options?: { mode?: 'merge' | 'replace'; dryRun?: boolean }
): BackupRestoreResult {
  const mode: 'merge' | 'replace' = options?.mode === 'replace' ? 'replace' : 'merge';
  const dryRun = Boolean(options?.dryRun);
  const countsBefore = getTableCounts();

  if (buffer.length < 100 || buffer.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
    return {
      dryRun,
      mode,
      archiveFormat: 'sqlite',
      valid: false,
      checksumVerified: false,
      errors: ['File is not a valid SQLite 3 database snapshot (invalid binary header).'],
      warnings: [],
      archiveExportedAt: null,
      archiveSizeBytes: buffer.length,
      archiveCounts: emptyCounts(),
      restoredCounts: emptyCounts(),
      skippedExistingCounts: emptyCounts(),
      countsAfter: countsBefore,
      restoredAt: new Date().toISOString(),
    };
  }

  const tempFile = path.join(os.tmpdir(), `predictor-restore-${crypto.randomUUID()}.db`);
  try {
    fs.writeFileSync(tempFile, buffer);
    const srcDb = new DatabaseSync(tempFile, { readOnly: true });
    try {
      const integrity = srcDb.prepare(`PRAGMA integrity_check`).get() as { integrity_check?: string } | undefined;
      if (!integrity || integrity.integrity_check !== 'ok') {
        return {
          dryRun,
          mode,
          archiveFormat: 'sqlite',
          valid: false,
          checksumVerified: false,
          errors: [`SQLite integrity_check failed: ${String(integrity?.integrity_check ?? 'unknown error')}`],
          warnings: [],
          archiveExportedAt: null,
          archiveSizeBytes: buffer.length,
          archiveCounts: emptyCounts(),
          restoredCounts: emptyCounts(),
          skippedExistingCounts: emptyCounts(),
          countsAfter: countsBefore,
          restoredAt: new Date().toISOString(),
        };
      }

      const tableRows = srcDb
        .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
        .all() as Array<{ name: string }>;
      const existingTables = new Set(tableRows.map((t) => t.name));

      const requiredTables = ['competitors', 'matches', 'predictions', 'backtest_runs', 'dataset_sources', 'evaluation_reports'];
      const missing = requiredTables.filter((t) => !existingTables.has(t));
      if (missing.length > 0) {
        return {
          dryRun,
          mode,
          archiveFormat: 'sqlite',
          valid: false,
          checksumVerified: false,
          errors: [`SQLite file is missing required PREDICTOR AI tables: ${missing.join(', ')}`],
          warnings: [],
          archiveExportedAt: null,
          archiveSizeBytes: buffer.length,
          archiveCounts: emptyCounts(),
          restoredCounts: emptyCounts(),
          skippedExistingCounts: emptyCounts(),
          countsAfter: countsBefore,
          restoredAt: new Date().toISOString(),
        };
      }

      const readAll = (tableName: string, orderBy: string): Array<Record<string, unknown>> => {
        if (!existingTables.has(tableName)) return [];
        return srcDb.prepare(`SELECT * FROM ${tableName} ORDER BY ${orderBy}`).all() as Array<Record<string, unknown>>;
      };

      const tables: BackupArchive['tables'] = {
        competitors: readAll('competitors', 'id ASC'),
        matches: readAll('matches', 'match_date ASC, id ASC'),
        predictions: readAll('predictions', 'generated_at ASC, id ASC'),
        backtest_runs: readAll('backtest_runs', 'run_at ASC, id ASC'),
        dataset_sources: readAll('dataset_sources', 'last_updated_at ASC, id ASC'),
        evaluation_reports: readAll('evaluation_reports', 'id ASC'),
        qa_reports: readAll('qa_reports', 'id ASC'),
        user_settings: readAll('user_settings', 'key ASC'),
      };

      const exportedAt = new Date().toISOString();
      const archive: BackupArchive = {
        schemaVersion: 2,
        app: 'PREDICTOR AI',
        storageEngine: 'sqlite',
        exportedAt,
        fileSizeBytes: buffer.length,
        checksum: computeChecksum(tables),
        counts: {
          competitors: tables.competitors.length,
          matches: tables.matches.length,
          predictions: tables.predictions.length,
          backtestRuns: tables.backtest_runs.length,
          datasetSources: tables.dataset_sources.length,
          evaluationReports: tables.evaluation_reports.length,
          qaReports: tables.qa_reports.length,
          userSettings: tables.user_settings?.length ?? 0,
        },
        tables,
      };

      return restoreBackupArchive(archive, {
        mode,
        dryRun,
        archiveFormat: 'sqlite',
        archiveSizeBytes: buffer.length,
      });
    } finally {
      srcDb.close();
    }
  } finally {
    if (fs.existsSync(tempFile)) {
      fs.unlinkSync(tempFile);
    }
  }
}
