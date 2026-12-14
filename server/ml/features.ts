import type { MatchRecord, Sport, TennisSurface } from '../../src/types/predictor.ts';
import { clamp } from './mathUtils.ts';

export interface ChronologicalFeatureSnapshot {
  sport: Sport;
  homeElo: number;
  awayElo: number;
  eloDiff: number;
  homeSurfaceElo: number;
  awaySurfaceElo: number;
  surfaceEloDiff: number;
  homeForm: number; // 0..1 exponentially weighted win/draw rate
  awayForm: number;
  formDiff: number;
  homeAttack: number;
  homeDefense: number;
  awayAttack: number;
  awayDefense: number;
  attackVsDefenseHome: number;
  attackVsDefenseAway: number;
  homePaceOrTempo: number;
  awayPaceOrTempo: number;
  h2hDiff: number; // -1..1 favoring home
  h2hMeetings: number;
  homeRestDays: number;
  awayRestDays: number;
  restDiff: number;
  homePriorMatches: number;
  awayPriorMatches: number;
  imputedFields: string[];
  completenessPct: number;
}

interface CompetitorState {
  elo: number;
  surfaceElo: Record<TennisSurface, number>;
  recentOutcomes: number[]; // 1 win, 0.5 draw, 0 loss
  attackHistory: number[];
  defenseHistory: number[];
  tempoHistory: number[];
  lastMatchDate: string | null;
}

function defaultState(sport: Sport): CompetitorState {
  return {
    elo: 1500,
    surfaceElo: { Hard: 1500, Clay: 1500, Grass: 1500 },
    recentOutcomes: [],
    attackHistory: [],
    defenseHistory: [],
    tempoHistory: [],
    lastMatchDate: null,
  };
}

function weightedRecentAvg(arr: number[], fallback: number, window = 8): number {
  if (arr.length === 0) return fallback;
  const slice = arr.slice(-window);
  let num = 0;
  let den = 0;
  for (let i = 0; i < slice.length; i++) {
    const w = Math.pow(1.22, i);
    num += slice[i] * w;
    den += w;
  }
  return num / den;
}

function daysBetween(earlierIso: string, laterIso: string): number {
  const a = new Date(`${earlierIso.slice(0, 10)}T12:00:00Z`).getTime();
  const b = new Date(`${laterIso.slice(0, 10)}T12:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / (1000 * 60 * 60 * 24)));
}

/**
 * Computes strictly point-in-time features using ONLY matches strictly prior to targetMatch.matchDate.
 * Zero data leakage: never reads future matches or static post-season ratings.
 */
export function buildChronologicalSnapshot(
  targetMatch: MatchRecord,
  allCompletedMatches: MatchRecord[]
): ChronologicalFeatureSnapshot {
  const sport = targetMatch.sport;
  const priorMatches = allCompletedMatches
    .filter(
      (m) =>
        m.sport === sport &&
        m.status === 'completed' &&
        m.homeScore !== null &&
        m.awayScore !== null &&
        m.matchDate < targetMatch.matchDate
    )
    .sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.id.localeCompare(b.id));

  const states = new Map<string, CompetitorState>();
  const getState = (id: string): CompetitorState => {
    let s = states.get(id);
    if (!s) {
      s = defaultState(sport);
      states.set(id, s);
    }
    return s;
  };

  let h2hScoreDiffSum = 0;
  let h2hCount = 0;

  // Baseline league defaults strictly accumulated from prior matches
  let sumHomeAttack = 0;
  let sumAwayAttack = 0;
  let sumTempo = 0;
  let countBaseline = 0;

  const kFactor = sport === 'football' ? 24 : sport === 'basketball' ? 20 : 28;
  const homeAdvElo = sport === 'tennis' ? 0 : sport === 'basketball' ? 55 : 48;

  for (const m of priorMatches) {
    const hs = m.homeScore!;
    const as = m.awayScore!;
    const stH = getState(m.homeId);
    const stA = getState(m.awayId);

    const expectedH = 1 / (1 + Math.pow(10, (stA.elo - (stH.elo + homeAdvElo)) / 400));
    const actualH = hs > as ? 1 : hs === as ? 0.5 : 0;

    // Margin multiplier (capped)
    const margin = Math.abs(hs - as);
    const movMult = sport === 'basketball' ? Math.log(margin + 1) * 0.45 + 0.7 : Math.sqrt(Math.max(1, margin));

    const delta = kFactor * movMult * (actualH - expectedH);
    stH.elo += delta;
    stA.elo -= delta;

    if (sport === 'tennis' && m.surface) {
      const surf = m.surface;
      const expSurfH = 1 / (1 + Math.pow(10, (stA.surfaceElo[surf] - stH.surfaceElo[surf]) / 400));
      const surfDelta = 30 * (actualH - expSurfH);
      stH.surfaceElo[surf] += surfDelta;
      stA.surfaceElo[surf] -= surfDelta;
    }

    stH.recentOutcomes.push(actualH);
    stA.recentOutcomes.push(1 - actualH);

    if (sport === 'football') {
      const attH = m.extra.homeXg !== null && m.extra.homeXg !== undefined ? 0.55 * hs + 0.45 * m.extra.homeXg : hs;
      const attA = m.extra.awayXg !== null && m.extra.awayXg !== undefined ? 0.55 * as + 0.45 * m.extra.awayXg : as;
      stH.attackHistory.push(attH);
      stH.defenseHistory.push(attA);
      stA.attackHistory.push(attA);
      stA.defenseHistory.push(attH);
      sumHomeAttack += attH;
      sumAwayAttack += attA;
      countBaseline++;
    } else if (sport === 'basketball') {
      stH.attackHistory.push(hs);
      stH.defenseHistory.push(as);
      stA.attackHistory.push(as);
      stA.defenseHistory.push(hs);
      stH.tempoHistory.push(hs + as);
      stA.tempoHistory.push(hs + as);
      sumHomeAttack += hs;
      sumAwayAttack += as;
      sumTempo += hs + as;
      countBaseline++;
    } else {
      const gH = m.extra.homeTotalGames ?? hs * 6 + 3;
      const gA = m.extra.awayTotalGames ?? as * 6 + 3;
      const totG = Math.max(12, gH + gA);
      const gameShareH = gH / totG;
      const gameShareA = gA / totG;
      stH.attackHistory.push(gameShareH);
      stH.defenseHistory.push(1 - gameShareA);
      stA.attackHistory.push(gameShareA);
      stA.defenseHistory.push(1 - gameShareH);
      stH.tempoHistory.push(totG);
      stA.tempoHistory.push(totG);
      sumHomeAttack += gameShareH;
      sumAwayAttack += gameShareA;
      sumTempo += totG;
      countBaseline++;
    }

    stH.lastMatchDate = m.matchDate;
    stA.lastMatchDate = m.matchDate;

    // Head-to-head tracking strictly prior to targetMatch
    if (m.homeId === targetMatch.homeId && m.awayId === targetMatch.awayId) {
      h2hScoreDiffSum += actualH === 1 ? 1 : actualH === 0 ? -1 : 0;
      h2hCount++;
    } else if (m.homeId === targetMatch.awayId && m.awayId === targetMatch.homeId) {
      h2hScoreDiffSum += actualH === 1 ? -1 : actualH === 0 ? 1 : 0;
      h2hCount++;
    }
  }

  const homeState = getState(targetMatch.homeId);
  const awayState = getState(targetMatch.awayId);

  const defaultAttack =
    sport === 'football'
      ? countBaseline > 0
        ? (sumHomeAttack + sumAwayAttack) / (2 * countBaseline)
        : 1.42
      : sport === 'basketball'
        ? countBaseline > 0
          ? (sumHomeAttack + sumAwayAttack) / (2 * countBaseline)
          : 112.5
        : 0.5;

  const defaultTempo = sport === 'basketball' ? (countBaseline > 0 ? sumTempo / countBaseline : 225) : 22.5;
  const defaultRest = sport === 'football' ? 5 : 2;

  const imputedFields: string[] = [];

  if (homeState.attackHistory.length < 2) {
    imputedFields.push(`${targetMatch.homeName} prior form`);
  }
  if (awayState.attackHistory.length < 2) {
    imputedFields.push(`${targetMatch.awayName} prior form`);
  }

  let homeRestDays: number;
  if (targetMatch.extra.homeRestDays !== null && targetMatch.extra.homeRestDays !== undefined) {
    homeRestDays = targetMatch.extra.homeRestDays;
  } else if (homeState.lastMatchDate) {
    homeRestDays = clamp(daysBetween(homeState.lastMatchDate, targetMatch.matchDate), 1, 14);
  } else {
    homeRestDays = defaultRest;
    imputedFields.push('Home rest days');
  }

  let awayRestDays: number;
  if (targetMatch.extra.awayRestDays !== null && targetMatch.extra.awayRestDays !== undefined) {
    awayRestDays = targetMatch.extra.awayRestDays;
  } else if (awayState.lastMatchDate) {
    awayRestDays = clamp(daysBetween(awayState.lastMatchDate, targetMatch.matchDate), 1, 14);
  } else {
    awayRestDays = defaultRest;
    imputedFields.push('Away rest days');
  }

  if (sport === 'football' && targetMatch.status === 'completed') {
    if (targetMatch.extra.homeXg === null || targetMatch.extra.homeXg === undefined) {
      imputedFields.push('Home xG (goals fallback)');
    }
    if (targetMatch.extra.awayXg === null || targetMatch.extra.awayXg === undefined) {
      imputedFields.push('Away xG (goals fallback)');
    }
  }

  if (sport === 'tennis' && !targetMatch.surface) {
    imputedFields.push('Court surface (Hard baseline)');
  }

  const surface: TennisSurface = targetMatch.surface ?? 'Hard';
  const homeSurfaceElo = homeState.surfaceElo[surface];
  const awaySurfaceElo = awayState.surfaceElo[surface];

  const homeForm = weightedRecentAvg(homeState.recentOutcomes, 0.5, 6);
  const awayForm = weightedRecentAvg(awayState.recentOutcomes, 0.5, 6);

  const homeAttack = weightedRecentAvg(homeState.attackHistory, defaultAttack, 8);
  const homeDefense = weightedRecentAvg(homeState.defenseHistory, defaultAttack, 8);
  const awayAttack = weightedRecentAvg(awayState.attackHistory, defaultAttack, 8);
  const awayDefense = weightedRecentAvg(awayState.defenseHistory, defaultAttack, 8);

  const homePaceOrTempo = weightedRecentAvg(homeState.tempoHistory, defaultTempo, 8);
  const awayPaceOrTempo = weightedRecentAvg(awayState.tempoHistory, defaultTempo, 8);

  const totalExpectedFields = 6;
  const completenessPct = Math.round(
    clamp((totalExpectedFields - imputedFields.length * 0.85) / totalExpectedFields, 0.45, 1) * 100
  );

  return {
    sport,
    homeElo: homeState.elo,
    awayElo: awayState.elo,
    eloDiff: homeState.elo - awayState.elo,
    homeSurfaceElo,
    awaySurfaceElo,
    surfaceEloDiff: homeSurfaceElo - awaySurfaceElo,
    homeForm,
    awayForm,
    formDiff: homeForm - awayForm,
    homeAttack,
    homeDefense,
    awayAttack,
    awayDefense,
    attackVsDefenseHome: homeAttack - awayDefense,
    attackVsDefenseAway: awayAttack - homeDefense,
    homePaceOrTempo,
    awayPaceOrTempo,
    h2hDiff: h2hCount > 0 ? h2hScoreDiffSum / h2hCount : 0,
    h2hMeetings: h2hCount,
    homeRestDays,
    awayRestDays,
    restDiff: homeRestDays - awayRestDays,
    homePriorMatches: homeState.recentOutcomes.length,
    awayPriorMatches: awayState.recentOutcomes.length,
    imputedFields,
    completenessPct,
  };
}
