import type {
  DataQualityReport,
  DataSource,
  ImportReport,
  ImportValidationIssue,
  Sport,
  SportDatasetSummary,
  TennisSurface,
} from '../../src/types/predictor.ts';
import {
  findDuplicateMatch,
  insertMatch,
  listCompetitors,
  listDatasetSourceLogs,
  listMatches,
  saveDatasetSourceLog,
  slugifyId,
  upsertCompetitor,
} from '../db.ts';
import { refreshEvaluationReports } from './evaluation.ts';
import type { ImportRowInput } from './engine.ts';

function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const year = Number(dateStr.slice(0, 4));
  if (year < 1990 || year > 2035) return false;
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) === dateStr;
}

function isValidCompetitorName(name: string): boolean {
  if (name.length < 2 || name.length > 80) return false;
  if (/^\d+$/.test(name)) return false;
  return true;
}

function parseStrictOptionalNumber(
  raw: unknown,
  field: string,
  min: number,
  max: number
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { ok: true, value: null };
  }
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < min || n > max) {
    return { ok: false, error: `Invalid ${field} "${raw}" (expected number between ${min} and ${max}).` };
  }
  return { ok: true, value: n };
}

function isValidSetScoresFormat(val: string): boolean {
  const parts = val
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 1 || parts.length > 5) return false;
  return parts.every((p) => /^\d{1,2}-\d{1,2}$/.test(p));
}

export function validateAndImportMatches(
  rows: ImportRowInput[],
  options?: {
    sourceLabel?: DataSource;
    sourceDetail?: string;
    dryRun?: boolean;
    defaultSport?: Sport;
    providerId?: string;
    providerName?: string;
    leagueOrFeed?: string;
  }
): ImportReport {
  const sourceLabel = options?.sourceLabel ?? 'imported';
  const sourceDetail = options?.sourceDetail ?? 'CSV / JSON Import';
  const dryRun = Boolean(options?.dryRun);
  const nowIso = new Date().toISOString();

  let importedCount = 0;
  let validCount = 0;
  let skippedCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  let missingOptionalCount = 0;

  const sportsImported: Record<Sport, number> = {
    football: 0,
    basketball: 0,
    tennis: 0,
  };
  const sportsSeen = new Set<Sport>();
  const sportsDupes: Record<Sport, number> = { football: 0, basketball: 0, tennis: 0 };
  const sportsInvalid: Record<Sport, number> = { football: 0, basketball: 0, tennis: 0 };

  const warnings: string[] = [];
  const issues: ImportValidationIssue[] = [];
  const batchKeys = new Set<string>();
  const scope: 'demo' | 'real' = sourceLabel === 'demo' ? 'demo' : 'real';

  for (let idx = 0; idx < rows.length; idx++) {
    const rowNum = idx + 1;
    const r = rows[idx] ?? ({} as ImportRowInput);

    // 1. Sport validation
    const rawSport = String(r.sport ?? options?.defaultSport ?? '').trim().toLowerCase();
    if (rawSport !== 'football' && rawSport !== 'basketball' && rawSport !== 'tennis') {
      skippedCount++;
      invalidCount++;
      const msg = `Row ${rowNum}: Unsupported sport "${r.sport ?? ''}". Expected football, basketball, or tennis.`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'sport', message: msg });
      continue;
    }
    const sport = rawSport as Sport;
    sportsSeen.add(sport);

    // 2. Date validation
    const matchDate = String(r.matchDate ?? '').trim().slice(0, 10);
    if (!isValidCalendarDate(matchDate)) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Invalid matchDate "${r.matchDate ?? ''}". Expected valid YYYY-MM-DD date.`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'matchDate', message: msg });
      continue;
    }

    // 3. League / Tournament validation
    const league = String(r.league ?? '').trim();
    if (league.length < 2 || league.length > 80) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Missing or invalid league/tournament name.`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'league', message: msg });
      continue;
    }

    // 4. Competitor validation (teams / players)
    const homeName = String(r.homeName ?? '').trim();
    const awayName = String(r.awayName ?? '').trim();
    if (!isValidCompetitorName(homeName) || !isValidCompetitorName(awayName)) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Invalid ${sport === 'tennis' ? 'player' : 'team'} name ("${homeName}" vs "${awayName}").`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'competitors', message: msg });
      continue;
    }
    if (homeName.toLowerCase() === awayName.toLowerCase()) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Home and Away ${sport === 'tennis' ? 'players' : 'teams'} cannot be identical ("${homeName}").`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'competitors', message: msg });
      continue;
    }

    // 5. Score & partial-score validation
    const maxScore = sport === 'football' ? 30 : sport === 'basketball' ? 250 : 5;
    const homeScoreParsed = parseStrictOptionalNumber(r.homeScore, 'homeScore', 0, maxScore);
    const awayScoreParsed = parseStrictOptionalNumber(r.awayScore, 'awayScore', 0, maxScore);
    if (!homeScoreParsed.ok) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: ${homeScoreParsed.error}`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'homeScore', message: msg });
      continue;
    }
    if (!awayScoreParsed.ok) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: ${awayScoreParsed.error}`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'awayScore', message: msg });
      continue;
    }

    const homeScore = homeScoreParsed.value;
    const awayScore = awayScoreParsed.value;
    if ((homeScore !== null && awayScore === null) || (homeScore === null && awayScore !== null)) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Partial score provided. Provide both homeScore and awayScore, or leave both blank for scheduled matches.`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'scores', message: msg });
      continue;
    }
    if (homeScore !== null && awayScore !== null) {
      if (!Number.isInteger(homeScore) || !Number.isInteger(awayScore)) {
        skippedCount++;
        invalidCount++;
        sportsInvalid[sport]++;
        const msg = `Row ${rowNum}: Match scores must be whole integers (${homeScore}–${awayScore}).`;
        warnings.push(msg);
        issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'scores', message: msg });
        continue;
      }
      if (sport === 'tennis' && homeScore === awayScore) {
        skippedCount++;
        invalidCount++;
        sportsInvalid[sport]++;
        const msg = `Row ${rowNum}: Completed tennis match cannot end in tied sets (${homeScore}–${awayScore}).`;
        warnings.push(msg);
        issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'scores', message: msg });
        continue;
      }
    }

    // 6. Optional field validation
    const homeXgP = parseStrictOptionalNumber(r.homeXg, 'homeXg', 0, 15);
    const awayXgP = parseStrictOptionalNumber(r.awayXg, 'awayXg', 0, 15);
    const homeRestP = parseStrictOptionalNumber(r.homeRestDays, 'homeRestDays', 0, 60);
    const awayRestP = parseStrictOptionalNumber(r.awayRestDays, 'awayRestDays', 0, 60);
    const ptsLineP = parseStrictOptionalNumber(r.totalPointsLine, 'totalPointsLine', 80, 350);
    const goalsLineP = parseStrictOptionalNumber(r.totalGoalsLine, 'totalGoalsLine', 0.5, 10);
    const gamesLineP = parseStrictOptionalNumber(r.totalGamesLine, 'totalGamesLine', 10, 80);
    const bestOfP = parseStrictOptionalNumber(r.bestOf, 'bestOf', 3, 5);

    const optFailures = [homeXgP, awayXgP, homeRestP, awayRestP, ptsLineP, goalsLineP, gamesLineP, bestOfP].find(
      (p) => !p.ok
    );
    if (optFailures && !optFailures.ok) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: ${optFailures.error}`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'optionalStats', message: msg });
      continue;
    }

    const rawSurface = r.surface ? String(r.surface).trim() : '';
    let surface: TennisSurface | null = null;
    if (sport === 'tennis') {
      if (rawSurface) {
        if (rawSurface !== 'Hard' && rawSurface !== 'Clay' && rawSurface !== 'Grass') {
          skippedCount++;
          invalidCount++;
          sportsInvalid[sport]++;
          const msg = `Row ${rowNum}: Invalid tennis surface "${rawSurface}". Expected Hard, Clay, or Grass.`;
          warnings.push(msg);
          issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'surface', message: msg });
          continue;
        }
        surface = rawSurface;
      }
    }

    const rawSetScores = r.setScores ? String(r.setScores).trim() : '';
    if (rawSetScores && !isValidSetScoresFormat(rawSetScores)) {
      skippedCount++;
      invalidCount++;
      sportsInvalid[sport]++;
      const msg = `Row ${rowNum}: Invalid setScores format "${rawSetScores}". Expected comma-separated sets like "6-4, 7-5".`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'validation_error', field: 'setScores', message: msg });
      continue;
    }

    // 7. Duplicate match detection (intra-batch AND database)
    const batchKey = `${sport}|${matchDate}|${homeName.toLowerCase()}|${awayName.toLowerCase()}`;
    if (batchKeys.has(batchKey)) {
      skippedCount++;
      duplicateCount++;
      sportsDupes[sport]++;
      const msg = `Row ${rowNum}: Duplicate match in import batch (${homeName} vs ${awayName} on ${matchDate}).`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'duplicate', field: 'match', message: msg });
      continue;
    }

    const existingDup = findDuplicateMatch({ sport, matchDate, homeName, awayName, scope });
    if (existingDup) {
      skippedCount++;
      duplicateCount++;
      sportsDupes[sport]++;
      const msg = `Row ${rowNum}: Duplicate skipped — ${homeName} vs ${awayName} (${matchDate}) already exists in database.`;
      warnings.push(msg);
      issues.push({ rowNumber: rowNum, type: 'duplicate', field: 'match', message: msg });
      continue;
    }
    batchKeys.add(batchKey);

    // 8. Missing optional statistical values check (tracked transparently without fabricating)
    const missingOpts: string[] = [];
    if (sport === 'football') {
      if (homeScore !== null && ((homeXgP.ok && homeXgP.value === null) || (awayXgP.ok && awayXgP.value === null))) {
        missingOpts.push('xG');
      }
      if ((homeRestP.ok && homeRestP.value === null) || (awayRestP.ok && awayRestP.value === null)) {
        missingOpts.push('restDays');
      }
    } else if (sport === 'basketball') {
      if (ptsLineP.ok && ptsLineP.value === null) missingOpts.push('totalPointsLine');
      if ((homeRestP.ok && homeRestP.value === null) || (awayRestP.ok && awayRestP.value === null)) {
        missingOpts.push('restDays');
      }
    } else {
      if (!surface) missingOpts.push('surface');
      if (homeScore !== null && !rawSetScores) missingOpts.push('setScores');
    }
    if (missingOpts.length > 0) {
      missingOptionalCount++;
      if (issues.length < 30) {
        issues.push({
          rowNumber: rowNum,
          type: 'missing_optional',
          field: missingOpts.join(', '),
          message: `Row ${rowNum}: Missing optional fields (${missingOpts.join(', ')}) — left null without fabrication.`,
        });
      }
    }

    validCount++;
    if (dryRun) {
      sportsImported[sport]++;
      continue;
    }

    // 9. Persist validated record into its sport dataset
    const status = homeScore !== null && awayScore !== null ? 'completed' : 'scheduled';
    const homeId = slugifyId(`${sport.slice(0, 2)}_imp`, homeName);
    const awayId = slugifyId(`${sport.slice(0, 2)}_imp`, awayName);
    const makeCode = (n: string) => n.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CMP';

    upsertCompetitor({
      id: homeId,
      sport,
      name: homeName,
      shortCode: makeCode(homeName),
      leagueOrTour: league,
      dataSource: sourceLabel,
      elo: 1500,
      surfaceElo: sport === 'tennis' ? { hard: 1500, clay: 1500, grass: 1500 } : undefined,
    });

    upsertCompetitor({
      id: awayId,
      sport,
      name: awayName,
      shortCode: makeCode(awayName),
      leagueOrTour: league,
      dataSource: sourceLabel,
      elo: 1500,
      surfaceElo: sport === 'tennis' ? { hard: 1500, clay: 1500, grass: 1500 } : undefined,
    });

    const matchId = `imp_${sport}_${matchDate}_${slugifyId('m', `${homeName}_${awayName}`)}`;
    insertMatch({
      id: matchId,
      sport,
      league,
      matchDate,
      season: String(r.season ?? matchDate.slice(0, 4)),
      venue: r.venue ? String(r.venue).trim() : null,
      surface: sport === 'tennis' ? (surface ?? 'Hard') : null,
      bestOf: sport === 'tennis' ? (bestOfP.ok && bestOfP.value ? (bestOfP.value >= 5 ? 5 : 3) : 3) : null,
      homeId,
      homeName,
      awayId,
      awayName,
      status,
      dataSource: sourceLabel,
      sourceDetail,
      homeScore,
      awayScore,
      extra: {
        homeXg: homeXgP.ok ? homeXgP.value : null,
        awayXg: awayXgP.ok ? awayXgP.value : null,
        homeRestDays: homeRestP.ok ? homeRestP.value : null,
        awayRestDays: awayRestP.ok ? awayRestP.value : null,
        totalPointsLine: ptsLineP.ok ? ptsLineP.value : null,
        totalGoalsLine: goalsLineP.ok ? goalsLineP.value : null,
        totalGamesLine: gamesLineP.ok ? gamesLineP.value : null,
        setScores: rawSetScores || null,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    importedCount++;
    sportsImported[sport]++;
  }

  if (!dryRun && rows.length > 0) {
    for (const sport of sportsSeen) {
      const impCnt = sportsImported[sport];
      const dupCnt = sportsDupes[sport];
      const invCnt = sportsInvalid[sport];
      saveDatasetSourceLog({
        id: `sync_${sport}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sport,
        providerId: options?.providerId ?? 'manual_file_import',
        providerName: options?.providerName ?? sourceDetail,
        dataTier: scope,
        leagueOrFeed: options?.leagueOrFeed ?? sourceDetail,
        lastUpdatedAt: nowIso,
        recordsImported: impCnt,
        duplicatesSkipped: dupCnt,
        validationRejected: invCnt,
        status: impCnt > 0 ? (invCnt > 0 ? 'partial' : 'success') : invCnt > 0 ? 'error' : 'empty',
        errorMessage: null,
      });
      if (impCnt > 0) {
        refreshEvaluationReports(sport, scope);
      }
    }
  }

  return {
    dryRun,
    totalRows: rows.length,
    importedCount,
    validCount,
    skippedCount,
    duplicateCount,
    invalidCount,
    missingOptionalCount,
    sportsImported,
    sourceLabel: sourceDetail,
    importedAt: nowIso,
    warnings,
    issues,
  };
}

function buildSportSummary(sport: Sport, label: string): SportDatasetSummary {
  const realMatches = listMatches({ sport, dataSource: 'real' });
  const demoMatches = listMatches({ sport, dataSource: 'demo' });
  const realCompetitors = listCompetitors(sport, 'real');
  const demoCompetitors = listCompetitors(sport, 'demo');

  const realCompleted = realMatches.filter((m) => m.status === 'completed');
  const realScheduled = realMatches.filter((m) => m.status === 'scheduled');
  const demoCompleted = demoMatches.filter((m) => m.status === 'completed');
  const demoScheduled = demoMatches.filter((m) => m.status === 'scheduled');

  const readiness: 'ready' | 'baseline_ready' | 'insufficient' =
    realCompleted.length >= 18
      ? 'ready'
      : realCompleted.length >= 5
        ? 'baseline_ready'
        : 'insufficient';

  const readinessLabel =
    readiness === 'ready'
      ? 'Calibration & ML Ready (18+ completed)'
      : readiness === 'baseline_ready'
        ? 'Baseline Ready (5–17 completed)'
        : 'Insufficient Data (< 5 completed)';

  const totalReal = realMatches.length;
  const totalComp = realCompleted.length;

  const optionalCoverage: SportDatasetSummary['real']['optionalCoverage'] = [];
  if (sport === 'football') {
    const withXg = realCompleted.filter(
      (m) => m.extra.homeXg !== null && m.extra.homeXg !== undefined && m.extra.awayXg !== null && m.extra.awayXg !== undefined
    ).length;
    const withRest = realMatches.filter(
      (m) => m.extra.homeRestDays !== null && m.extra.homeRestDays !== undefined
    ).length;
    const withLine = realMatches.filter((m) => m.extra.totalGoalsLine !== null && m.extra.totalGoalsLine !== undefined).length;
    optionalCoverage.push(
      { field: 'xG', label: 'Expected Goals (xG)', pct: totalComp > 0 ? Math.round((withXg / totalComp) * 100) : 0, populated: withXg, total: totalComp },
      { field: 'restDays', label: 'Rest Days', pct: totalReal > 0 ? Math.round((withRest / totalReal) * 100) : 0, populated: withRest, total: totalReal },
      { field: 'totalGoalsLine', label: 'Goals Line', pct: totalReal > 0 ? Math.round((withLine / totalReal) * 100) : 0, populated: withLine, total: totalReal }
    );
  } else if (sport === 'basketball') {
    const withLine = realMatches.filter((m) => m.extra.totalPointsLine !== null && m.extra.totalPointsLine !== undefined).length;
    const withRest = realMatches.filter((m) => m.extra.homeRestDays !== null && m.extra.homeRestDays !== undefined).length;
    optionalCoverage.push(
      { field: 'totalPointsLine', label: 'Total Points Line', pct: totalReal > 0 ? Math.round((withLine / totalReal) * 100) : 0, populated: withLine, total: totalReal },
      { field: 'restDays', label: 'Rest Days', pct: totalReal > 0 ? Math.round((withRest / totalReal) * 100) : 0, populated: withRest, total: totalReal }
    );
  } else {
    const withSurface = realMatches.filter((m) => m.surface !== null).length;
    const withSets = realCompleted.filter((m) => Boolean(m.extra.setScores)).length;
    const withGamesLine = realMatches.filter((m) => m.extra.totalGamesLine !== null && m.extra.totalGamesLine !== undefined).length;
    optionalCoverage.push(
      { field: 'surface', label: 'Court Surface', pct: totalReal > 0 ? Math.round((withSurface / totalReal) * 100) : 0, populated: withSurface, total: totalReal },
      { field: 'setScores', label: 'Set Scores', pct: totalComp > 0 ? Math.round((withSets / totalComp) * 100) : 0, populated: withSets, total: totalComp },
      { field: 'totalGamesLine', label: 'Games Line', pct: totalReal > 0 ? Math.round((withGamesLine / totalReal) * 100) : 0, populated: withGamesLine, total: totalReal }
    );
  }

  const avgOptPct =
    optionalCoverage.length > 0
      ? optionalCoverage.reduce((acc, item) => acc + item.pct, 0) / optionalCoverage.length
      : 0;
  const completenessPct = totalReal === 0 ? 0 : Math.round(65 + 0.35 * avgOptPct);

  const sortedDates = realMatches.map((m) => m.matchDate).sort();
  const realUpdated = realMatches
    .map((m) => m.updatedAt ?? m.createdAt)
    .sort()
    .pop() ?? null;
  const demoUpdated = demoMatches
    .map((m) => m.updatedAt ?? m.createdAt)
    .sort()
    .pop() ?? null;

  const sources = Array.from(
    new Set(realMatches.map((m) => m.sourceDetail || 'Imported Real Data'))
  );

  return {
    sport,
    label,
    real: {
      totalMatches: totalReal,
      completedUsable: realCompleted.length,
      scheduledUpcoming: realScheduled.length,
      competitorsCount: realCompetitors.length,
      readiness,
      readinessLabel,
      completenessPct,
      optionalCoverage,
      earliestDate: sortedDates[0] ?? null,
      latestDate: sortedDates[sortedDates.length - 1] ?? null,
      lastUpdatedAt: realUpdated,
      sources,
    },
    demo: {
      totalMatches: demoMatches.length,
      completedUsable: demoCompleted.length,
      scheduledUpcoming: demoScheduled.length,
      competitorsCount: demoCompetitors.length,
      lastUpdatedAt: demoUpdated,
    },
  };
}

export function buildDataQualityReport(): DataQualityReport {
  return {
    generatedAt: new Date().toISOString(),
    sports: {
      football: buildSportSummary('football', 'Football'),
      basketball: buildSportSummary('basketball', 'Basketball'),
      tennis: buildSportSummary('tennis', 'Tennis'),
    },
    recentSyncs: listDatasetSourceLogs(undefined, 20),
  };
}
