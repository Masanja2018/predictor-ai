import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DataSource, Sport } from './src/types/predictor.ts';
import {
  clearDemoData,
  findDuplicateMatch,
  getMatchById,
  getStorageStatus,
  getUserSettings,
  initDatabase,
  insertMatch,
  listBacktests,
  listCompetitors,
  listMatches,
  listPredictions,
  slugifyId,
  updateUserSettings,
  upsertCompetitor,
} from './server/db.ts';
import {
  createBackupArchive,
  exportSqliteSnapshotFile,
  readPreRestoreSafetyBackup,
  restoreBackupArchive,
  restoreSqliteSnapshotBuffer,
} from './server/backup.ts';
import { runWalkForwardBacktest } from './server/ml/backtester.ts';
import { buildDataQualityReport, validateAndImportMatches } from './server/ml/dataManager.ts';
import { getEvaluationSystemReport, refreshEvaluationReports } from './server/ml/evaluation.ts';
import {
  buildOverviewSummary,
  generatePredictionForMatch,
  getHeadToHeadSummary,
  getMatchAnalysis,
  recordResultAndEvaluate,
  rerunPredictionPreview,
  savePredictionToHistory,
  seedInitialPredictionsAndBacktests,
  type ImportRowInput,
} from './server/ml/engine.ts';
import { listExternalProviders, syncExternalProviderFeed } from './server/providers/freeSportsProviders.ts';
import {
  getSystemHealthReport,
  recordMobileBrowserQaResult,
  runServerQaSuite,
} from './server/qaRunner.ts';
import { seedDemoDataset } from './server/seedDemo.ts';

const PORT = Number(process.env.PORT) || 3000;

function parseDataSourceFilter(val: unknown): 'all' | 'demo' | 'real' {
  if (val === 'demo' || val === 'real') return val;
  return 'all';
}

function parseSport(val: unknown): Sport | undefined {
  if (val === 'football' || val === 'basketball' || val === 'tennis') return val;
  return undefined;
}

function parseCsvText(csv: string): ImportRowInput[] {
  const lines = csv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return [];

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    out.push(current.trim());
    return out;
  };

  const headers = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const rows: ImportRowInput[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const map: Record<string, string> = {};
    headers.forEach((h, idx) => {
      map[h] = cols[idx] ?? '';
    });
    rows.push({
      sport: map.sport ?? '',
      league: map.league ?? map.tournament ?? map.competition ?? map.div ?? '',
      matchDate: (map.matchdate ?? map.date ?? '').replace(/\//g, '-'),
      homeName: map.homename ?? map.hometeam ?? map.home ?? map.team1 ?? map.playera ?? map.player1 ?? '',
      awayName: map.awayname ?? map.awayteam ?? map.away ?? map.team2 ?? map.playerb ?? map.player2 ?? '',
      homeScore: map.homescore ?? map.homegoals ?? map.fthg ?? map.homepoints ?? map.ptshome ?? map.setsa ?? null,
      awayScore: map.awayscore ?? map.awaygoals ?? map.ftag ?? map.awaypoints ?? map.ptsaway ?? map.setsb ?? null,
      surface: map.surface ?? null,
      bestOf: map.bestof ?? null,
      season: map.season ?? undefined,
      venue: map.venue ?? null,
      homeXg: map.homexg ?? map.xghome ?? null,
      awayXg: map.awayxg ?? map.xgaway ?? null,
      homeRestDays: map.homerestdays ?? map.homerest ?? map.resthome ?? null,
      awayRestDays: map.awayrestdays ?? map.awayrest ?? map.restaway ?? null,
      totalPointsLine: map.totalpointsline ?? null,
      totalGoalsLine: map.totalgoalsline ?? null,
      totalGamesLine: map.totalgamesline ?? null,
      setScores: map.setscores ?? map.sets ?? null,
    });
  }
  return rows;
}

async function startServer(): Promise<void> {
  initDatabase();
  seedDemoDataset(false);
  seedInitialPredictionsAndBacktests();

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', database: 'sqlite', timestamp: new Date().toISOString() });
  });

  // Overview Dashboard
  app.get('/api/overview', (req, res) => {
    try {
      const ds = parseDataSourceFilter(req.query.dataSource);
      res.json(buildOverviewSummary(ds));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load overview' });
    }
  });

  // Competitors (Teams / Players)
  app.get('/api/competitors', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      const ds = parseDataSourceFilter(req.query.dataSource);
      res.json(listCompetitors(sport, ds));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load competitors' });
    }
  });

  // Matches
  app.get('/api/matches', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      const status =
        req.query.status === 'scheduled' || req.query.status === 'completed' ? req.query.status : undefined;
      const ds = parseDataSourceFilter(req.query.dataSource);
      const competitorId = typeof req.query.competitorId === 'string' ? req.query.competitorId : undefined;
      res.json(listMatches({ sport, status, dataSource: ds, competitorId }));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load matches' });
    }
  });

  // Add manual match (scheduled or completed)
  app.post('/api/matches', (req, res) => {
    try {
      const body = req.body ?? {};
      const sport = parseSport(body.sport);
      if (!sport) {
        res.status(400).json({ error: 'Valid sport (football, basketball, tennis) is required.' });
        return;
      }
      const homeName = String(body.homeName ?? '').trim();
      const awayName = String(body.awayName ?? '').trim();
      const matchDate = String(body.matchDate ?? '').trim().slice(0, 10);
      const league = String(body.league ?? '').trim();
      if (
        homeName.length < 2 ||
        awayName.length < 2 ||
        homeName.toLowerCase() === awayName.toLowerCase() ||
        league.length < 2 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(matchDate)
      ) {
        res.status(400).json({
          error: 'Valid distinct homeName, awayName, league, and matchDate (YYYY-MM-DD) are required.',
        });
        return;
      }

      const duplicate = findDuplicateMatch({
        sport,
        matchDate,
        homeName,
        awayName,
        scope: body.dataSource === 'demo' ? 'demo' : 'real',
      });
      if (duplicate) {
        res.status(409).json({
          error: `Duplicate match detected: ${homeName} vs ${awayName} on ${matchDate} already exists in this dataset.`,
        });
        return;
      }

      const existing = listCompetitors(sport, 'real');
      const findOrCreate = (name: string): string => {
        const found = existing.find((c) => c.name.toLowerCase() === name.toLowerCase());
        if (found) return found.id;
        const id = slugifyId(sport.slice(0, 2) + '_man', name);
        upsertCompetitor({
          id,
          sport,
          name,
          shortCode: name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'MAN',
          leagueOrTour: league,
          dataSource: 'manual',
          elo: 1500,
          surfaceElo: sport === 'tennis' ? { hard: 1500, clay: 1500, grass: 1500 } : undefined,
        });
        return id;
      };

      const homeId = body.homeId ? String(body.homeId) : findOrCreate(homeName);
      const awayId = body.awayId ? String(body.awayId) : findOrCreate(awayName);

      const homeScore =
        body.homeScore !== null && body.homeScore !== undefined && body.homeScore !== ''
          ? Number(body.homeScore)
          : null;
      const awayScore =
        body.awayScore !== null && body.awayScore !== undefined && body.awayScore !== ''
          ? Number(body.awayScore)
          : null;

      if ((homeScore !== null && awayScore === null) || (homeScore === null && awayScore !== null)) {
        res.status(400).json({ error: 'Provide both final scores for completed matches, or leave both blank.' });
        return;
      }
      if (
        (homeScore !== null && (!Number.isInteger(homeScore) || homeScore < 0)) ||
        (awayScore !== null && (!Number.isInteger(awayScore) || awayScore < 0))
      ) {
        res.status(400).json({ error: 'Scores must be valid non-negative whole numbers.' });
        return;
      }
      if (sport === 'tennis' && homeScore !== null && awayScore !== null && homeScore === awayScore) {
        res.status(400).json({ error: 'Tennis matches cannot end in a tied set score.' });
        return;
      }

      const status = homeScore !== null && awayScore !== null ? 'completed' : 'scheduled';
      const id = `man_${sport}_${Date.now()}`;
      const nowIso = new Date().toISOString();

      const record = {
        id,
        sport,
        league,
        matchDate,
        season: String(body.season ?? matchDate.slice(0, 4)),
        venue: body.venue ? String(body.venue) : null,
        surface: sport === 'tennis' ? (body.surface ?? 'Hard') : null,
        bestOf: sport === 'tennis' ? Number(body.bestOf ?? 3) : null,
        homeId,
        homeName,
        awayId,
        awayName,
        status,
        dataSource: (body.dataSource as DataSource) ?? 'manual',
        sourceDetail: 'Manual Real Entry',
        homeScore,
        awayScore,
        extra: {
          homeRestDays: body.homeRestDays !== undefined && body.homeRestDays !== '' ? Number(body.homeRestDays) : null,
          awayRestDays: body.awayRestDays !== undefined && body.awayRestDays !== '' ? Number(body.awayRestDays) : null,
          totalPointsLine: body.totalPointsLine ? Number(body.totalPointsLine) : null,
          totalGoalsLine: body.totalGoalsLine ? Number(body.totalGoalsLine) : null,
          totalGamesLine: body.totalGamesLine ? Number(body.totalGamesLine) : null,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      } as const;

      insertMatch({ ...record });
      const prediction = generatePredictionForMatch(id);
      if (status === 'completed') {
        refreshEvaluationReports(sport, record.dataSource === 'demo' ? 'demo' : 'real');
      }
      res.status(201).json({ match: record, prediction });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create match' });
    }
  });

  // Full match analysis payload (details, prediction, team stats, H2H, history status)
  app.get('/api/matches/:id/analysis', (req, res) => {
    try {
      const analysis = getMatchAnalysis(req.params.id);
      res.json(analysis);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Match analysis not found' });
    }
  });

  // Save prediction explicitly to Prediction History (prevents duplicate snapshots)
  app.post('/api/matches/:id/save-prediction', (req, res) => {
    try {
      const rerunToken =
        typeof req.body?.rerunToken === 'string' && req.body.rerunToken.trim()
          ? req.body.rerunToken.trim()
          : undefined;
      const saved = savePredictionToHistory(req.params.id, { rerunToken });
      res.json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save prediction';
      const status = msg.includes('not found')
        ? 404
        : msg.includes('Duplicate snapshot') || msg.includes('already been saved')
          ? 409
          : 400;
      res.status(status).json({ error: msg });
    }
  });

  // Explicitly re-run statistical model without overwriting existing saved predictions
  app.post('/api/matches/:id/predict', (req, res) => {
    try {
      const rerun = rerunPredictionPreview(req.params.id);
      res.json(rerun);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Prediction failed' });
    }
  });

  // Record match result and evaluate prediction
  app.post('/api/matches/:id/result', (req, res) => {
    try {
      const homeScore = Number(req.body?.homeScore);
      const awayScore = Number(req.body?.awayScore);
      if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore) || homeScore < 0 || awayScore < 0) {
        res.status(400).json({ error: 'Valid non-negative whole integer homeScore and awayScore are required.' });
        return;
      }
      const existing = getMatchById(req.params.id);
      if (!existing) {
        res.status(404).json({ error: `Match ${req.params.id} not found` });
        return;
      }
      if (existing.sport === 'tennis' && homeScore === awayScore) {
        res.status(400).json({ error: 'Tennis matches cannot end in a tied set score.' });
        return;
      }
      const extraUpdates = {
        setScores: req.body?.setScores ? String(req.body.setScores) : undefined,
        homeTotalGames: req.body?.homeTotalGames !== undefined ? Number(req.body.homeTotalGames) : undefined,
        awayTotalGames: req.body?.awayTotalGames !== undefined ? Number(req.body.awayTotalGames) : undefined,
      };
      const result = recordResultAndEvaluate(req.params.id, homeScore, awayScore, extraUpdates);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Result update failed' });
    }
  });

  // Head-to-head
  app.get('/api/h2h', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      const a = typeof req.query.a === 'string' ? req.query.a : '';
      const b = typeof req.query.b === 'string' ? req.query.b : '';
      if (!sport || !a || !b) {
        res.status(400).json({ error: 'sport, a, and b query parameters are required.' });
        return;
      }
      res.json(getHeadToHeadSummary(sport, a, b));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'H2H query failed' });
    }
  });

  // Predictions list
  app.get('/api/predictions', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      const ds = parseDataSourceFilter(req.query.dataSource);
      const onlyEvaluated = req.query.onlyEvaluated === 'true';
      res.json(listPredictions({ sport, dataSource: ds, onlyEvaluated }));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load predictions' });
    }
  });

  // Backtests
  app.get('/api/backtests', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      res.json(listBacktests(sport));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load backtests' });
    }
  });

  app.post('/api/backtests/run', (req, res) => {
    try {
      const sport = parseSport(req.body?.sport);
      if (!sport) {
        res.status(400).json({ error: 'Valid sport is required.' });
        return;
      }
      const ds = parseDataSourceFilter(req.body?.dataSourceFilter);
      const run = runWalkForwardBacktest(sport, ds);
      if (ds === 'demo' || ds === 'real') {
        refreshEvaluationReports(sport, ds);
      } else {
        refreshEvaluationReports(sport);
      }
      res.json(run);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backtest run failed' });
    }
  });

  // Model Evaluation & Performance Tracking (Real vs Demo separated, per sport)
  app.get('/api/evaluation', (_req, res) => {
    try {
      res.json(getEvaluationSystemReport());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load evaluation report' });
    }
  });

  app.post('/api/evaluation/run', (req, res) => {
    try {
      const sport = parseSport(req.body?.sport);
      const tier = req.body?.dataTier === 'real' || req.body?.dataTier === 'demo' ? req.body.dataTier : undefined;
      res.json(refreshEvaluationReports(sport, tier));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to run model evaluation' });
    }
  });

  // Historical Data Import & Dry-Run Validation (CSV or JSON)
  app.post('/api/import', (req, res) => {
    try {
      const format = req.body?.format === 'csv' ? 'csv' : 'json';
      const dryRun = Boolean(req.body?.dryRun);
      const defaultSport = parseSport(req.body?.defaultSport);
      const sourceDetail =
        typeof req.body?.sourceDetail === 'string' && req.body.sourceDetail.trim()
          ? req.body.sourceDetail.trim()
          : format === 'csv'
            ? 'CSV Real Data Import'
            : 'JSON Real Data Import';

      let rows: ImportRowInput[] = [];
      if (format === 'csv') {
        rows = parseCsvText(String(req.body?.payload ?? ''));
      } else {
        const rawPayload = req.body?.payload;
        const parsed = Array.isArray(rawPayload) ? rawPayload : JSON.parse(String(rawPayload ?? '[]'));
        if (Array.isArray(parsed)) {
          rows = parsed;
        }
      }
      if (rows.length === 0) {
        res.status(400).json({ error: 'No rows found in import payload. Check CSV headers or JSON array syntax.' });
        return;
      }

      const report = validateAndImportMatches(rows, {
        sourceLabel: 'imported',
        sourceDetail,
        dryRun,
        defaultSport,
      });
      res.json(report);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid import payload' });
    }
  });

  // Data Quality & Sport Dataset Readiness Report
  app.get('/api/data-management/quality', (_req, res) => {
    try {
      res.json(buildDataQualityReport());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build data quality report' });
    }
  });

  // Free External Sports Data Providers
  app.get('/api/data-management/providers', (req, res) => {
    try {
      const sport = parseSport(req.query.sport);
      res.json(listExternalProviders(sport));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list providers' });
    }
  });

  app.post('/api/data-management/providers/sync', async (req, res) => {
    try {
      const providerId = String(req.body?.providerId ?? '').trim();
      const feedId = String(req.body?.feedId ?? '').trim();
      if (!providerId || !feedId) {
        res.status(400).json({ error: 'providerId and feedId are required.' });
        return;
      }
      const result = await syncExternalProviderFeed(providerId, feedId);
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'External feed sync failed' });
    }
  });

  // Demo dataset management
  app.post('/api/demo/reset', (_req, res) => {
    try {
      clearDemoData();
      const { insertedMatches } = seedDemoDataset(true);
      seedInitialPredictionsAndBacktests();
      refreshEvaluationReports(undefined, 'demo');
      res.json({ ok: true, insertedMatches });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Demo reset failed' });
    }
  });

  app.delete('/api/demo', (_req, res) => {
    try {
      clearDemoData();
      refreshEvaluationReports(undefined, 'demo');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear demo data' });
    }
  });

  // System Health & End-to-End QA Runner
  app.get('/api/system-health', (_req, res) => {
    try {
      res.json(getSystemHealthReport());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load System Health report' });
    }
  });

  app.post('/api/system-health/run', async (_req, res) => {
    try {
      const report = await runServerQaSuite(`http://127.0.0.1:${PORT}`);
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to execute QA suite' });
    }
  });

  app.post('/api/system-health/mobile-check', (req, res) => {
    try {
      const body = req.body ?? {};
      if (typeof body.passed !== 'boolean' || typeof body.assertionsPassed !== 'number' || typeof body.assertionsTotal !== 'number') {
        res.status(400).json({ error: 'Valid mobile QA check payload (passed, assertionsPassed, assertionsTotal, details) is required.' });
        return;
      }
      const report = recordMobileBrowserQaResult({
        passed: body.passed,
        assertionsPassed: body.assertionsPassed,
        assertionsTotal: body.assertionsTotal,
        details: String(body.details ?? 'Browser mobile responsiveness check completed.'),
        evidence: typeof body.evidence === 'string' ? body.evidence : undefined,
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : undefined,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record mobile QA check' });
    }
  });

  // User settings persistence (SQLite)
  app.get('/api/settings', (_req, res) => {
    try {
      res.json(getUserSettings());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load user settings' });
    }
  });

  app.patch('/api/settings', (req, res) => {
    try {
      const body = req.body ?? {};
      const updated = updateUserSettings({
        dataSourceFilter: body.dataSourceFilter,
        defaultSection: body.defaultSection,
        preferredSport: body.preferredSport,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update user settings' });
    }
  });

  // Storage diagnostics, full archive backup & non-destructive restore
  app.get('/api/storage/status', (_req, res) => {
    try {
      res.json(getStorageStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect storage status' });
    }
  });

  app.get('/api/backup/export', (req, res) => {
    try {
      const isDownload = req.query.download === '1' || req.query.download === 'true';
      const recordExport = isDownload || req.query.record === '1';
      const archive = createBackupArchive({ recordExport });
      if (isDownload) {
        const stamp = archive.exportedAt.replace(/[:.]/g, '-').slice(0, 19);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="predictor-ai-backup-${stamp}.json"`);
        res.send(JSON.stringify(archive, null, 2));
        return;
      }
      res.json(archive);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to export backup archive' });
    }
  });

  app.get('/api/backup/sqlite', (req, res) => {
    try {
      const recordExport = req.query.record !== '0';
      const { buffer, filename } = exportSqliteSnapshotFile({ recordExport });
      res.setHeader('Content-Type', 'application/x-sqlite3');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to export SQLite snapshot' });
    }
  });

  app.get('/api/backup/pre-restore-safety', (_req, res) => {
    try {
      const safety = readPreRestoreSafetyBackup();
      if (!safety) {
        res.status(404).json({ error: 'No pre-restore safety backup exists yet.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safety.filename}"`);
      res.send(safety.buffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to download safety backup' });
    }
  });

  app.post('/api/backup/restore', (req, res) => {
    try {
      const body = req.body ?? {};
      const dryRun = Boolean(body.dryRun);
      const mode: 'merge' | 'replace' = body.mode === 'replace' ? 'replace' : 'merge';
      const rawArchive =
        typeof body.archive === 'string'
          ? JSON.parse(body.archive)
          : body.archive !== undefined
            ? body.archive
            : body;

      const result = restoreBackupArchive(rawArchive, { mode, dryRun });
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse or restore backup archive',
      });
    }
  });

  app.post('/api/backup/restore-sqlite', (req, res) => {
    try {
      const body = req.body ?? {};
      const dryRun = Boolean(body.dryRun);
      const mode: 'merge' | 'replace' = body.mode === 'replace' ? 'replace' : 'merge';
      const b64 = typeof body.sqliteBase64 === 'string' ? body.sqliteBase64.trim() : '';
      if (!b64) {
        res.status(400).json({ error: 'Missing sqliteBase64 payload.' });
        return;
      }
      const buffer = Buffer.from(b64, 'base64');
      const result = restoreSqliteSnapshotBuffer(buffer, { mode, dryRun });
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to validate or restore SQLite snapshot',
      });
    }
  });

  // Mount Vite middleware in development, or serve dist in production
  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  app.set('trust proxy', 1);

  if (isProd) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '7d', immutable: true }));
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: `API endpoint not found: ${req.path}` });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PREDICTOR AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
