import type { MatchRecord } from '../src/types/predictor.ts';
import { getDemoMatchCount, insertMatch, upsertCompetitor } from './db.ts';

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function addDays(baseIso: string, days: number): string {
  const d = new Date(`${baseIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function seedDemoDataset(force = false): { insertedMatches: number } {
  if (!force && getDemoMatchCount() > 0) {
    return { insertedMatches: 0 };
  }

  const rng = seededRandom(20261213);
  let insertedMatches = 0;

  // 1. FOOTBALL DEMO TEAMS & MATCHES
  const fbTeams = [
    { id: 'fb_arsenal', name: 'Arsenal FC', code: 'ARS', elo: 1765, att: 1.95, def: 0.78 },
    { id: 'fb_mancity', name: 'Manchester City', code: 'MCI', elo: 1790, att: 2.08, def: 0.84 },
    { id: 'fb_liverpool', name: 'Liverpool FC', code: 'LIV', elo: 1775, att: 2.02, def: 0.82 },
    { id: 'fb_chelsea', name: 'Chelsea FC', code: 'CHE', elo: 1680, att: 1.68, def: 1.05 },
    { id: 'fb_newcastle', name: 'Newcastle United', code: 'NEW', elo: 1660, att: 1.62, def: 1.08 },
    { id: 'fb_villa', name: 'Aston Villa', code: 'AVL', elo: 1650, att: 1.58, def: 1.12 },
    { id: 'fb_tottenham', name: 'Tottenham Hotspur', code: 'TOT', elo: 1635, att: 1.65, def: 1.24 },
    { id: 'fb_brighton', name: 'Brighton & Hove', code: 'BHA', elo: 1615, att: 1.48, def: 1.18 },
    { id: 'fb_westham', name: 'West Ham United', code: 'WHU', elo: 1565, att: 1.32, def: 1.34 },
    { id: 'fb_everton', name: 'Everton FC', code: 'EVE', elo: 1535, att: 1.16, def: 1.31 },
  ];

  for (const t of fbTeams) {
    upsertCompetitor({
      id: t.id,
      sport: 'football',
      name: t.name,
      shortCode: t.code,
      leagueOrTour: 'Premier League (Demo)',
      dataSource: 'demo',
      elo: t.elo,
      attackRating: t.att,
      defenseRating: t.def,
    });
  }

  // Generate 70 historical football matches chronologically from 2026-08-01 to 2026-12-09
  const fbStart = '2026-08-01';
  let fbIdx = 1;
  for (let round = 0; round < 14; round++) {
    for (let g = 0; g < 5; g++) {
      const i = (round + g) % fbTeams.length;
      const j = (round * 2 + g + 3) % fbTeams.length;
      if (i === j) continue;
      const home = round % 2 === 0 ? fbTeams[i] : fbTeams[j];
      const away = round % 2 === 0 ? fbTeams[j] : fbTeams[i];

      const lambdaH = Math.max(0.45, home.att * away.def * 1.14);
      const lambdaA = Math.max(0.35, away.att * home.def * 0.94);

      const samplePoisson = (lam: number): number => {
        const L = Math.exp(-lam);
        let k = 0;
        let p = 1;
        do {
          k++;
          p *= rng();
        } while (p > L && k < 8);
        return k - 1;
      };

      const homeGoals = samplePoisson(lambdaH);
      const awayGoals = samplePoisson(lambdaA);
      const missingXg = fbIdx % 11 === 0; // Deliberately test missing-data handling
      const missingRest = fbIdx % 13 === 0;

      const match: MatchRecord = {
        id: `demo_fb_${String(fbIdx).padStart(3, '0')}`,
        sport: 'football',
        league: 'Premier League (Demo)',
        matchDate: addDays(fbStart, round * 9 + Math.floor(g / 2)),
        season: '2026/27',
        venue: `${home.name} Stadium`,
        surface: null,
        bestOf: null,
        homeId: home.id,
        homeName: home.name,
        awayId: away.id,
        awayName: away.name,
        status: 'completed',
        dataSource: 'demo',
        homeScore: homeGoals,
        awayScore: awayGoals,
        extra: {
          homeXg: missingXg ? null : Number((lambdaH * (0.85 + rng() * 0.35)).toFixed(2)),
          awayXg: missingXg ? null : Number((lambdaA * (0.85 + rng() * 0.35)).toFixed(2)),
          homeRestDays: missingRest ? null : 4 + Math.floor(rng() * 4),
          awayRestDays: missingRest ? null : 3 + Math.floor(rng() * 5),
          totalGoalsLine: 2.5,
        },
        createdAt: '2026-12-13T10:00:00Z',
      };
      insertMatch(match);
      insertedMatches++;
      fbIdx++;
    }
  }

  // Upcoming Football Demo Fixtures (2026-12-14 to 2026-12-18)
  const fbUpcoming = [
    [0, 1, '2026-12-14', 6, 4],
    [2, 3, '2026-12-15', 5, 3],
    [4, 6, '2026-12-16', 7, 4],
    [5, 7, '2026-12-16', null, 5],
    [8, 9, '2026-12-17', 5, 6],
    [1, 2, '2026-12-18', 4, 4],
  ] as const;

  fbUpcoming.forEach(([hIdx, aIdx, date, hRest, aRest], idx) => {
    const home = fbTeams[hIdx];
    const away = fbTeams[aIdx];
    insertMatch({
      id: `demo_fb_up_${idx + 1}`,
      sport: 'football',
      league: 'Premier League (Demo)',
      matchDate: date,
      season: '2026/27',
      venue: `${home.name} Stadium`,
      surface: null,
      bestOf: null,
      homeId: home.id,
      homeName: home.name,
      awayId: away.id,
      awayName: away.name,
      status: 'scheduled',
      dataSource: 'demo',
      homeScore: null,
      awayScore: null,
      extra: {
        homeRestDays: hRest,
        awayRestDays: aRest,
        totalGoalsLine: 2.5,
        notes: 'Demo scheduled fixture for model verification',
      },
      createdAt: '2026-12-13T10:00:00Z',
    });
    insertedMatches++;
  });

  // 2. BASKETBALL DEMO TEAMS & MATCHES
  const bbTeams = [
    { id: 'bb_celtics', name: 'Boston Celtics', code: 'BOS', elo: 1740, ortg: 121.4, drtg: 110.2, pace: 98.4 },
    { id: 'bb_thunder', name: 'Oklahoma City Thunder', code: 'OKC', elo: 1755, ortg: 119.8, drtg: 108.1, pace: 100.6 },
    { id: 'bb_cavaliers', name: 'Cleveland Cavaliers', code: 'CLE', elo: 1715, ortg: 118.9, drtg: 111.0, pace: 99.1 },
    { id: 'bb_nuggets', name: 'Denver Nuggets', code: 'DEN', elo: 1685, ortg: 118.2, drtg: 112.4, pace: 97.8 },
    { id: 'bb_knicks', name: 'New York Knicks', code: 'NYK', elo: 1665, ortg: 117.1, drtg: 112.0, pace: 96.5 },
    { id: 'bb_timberwolves', name: 'Minnesota Timberwolves', code: 'MIN', elo: 1650, ortg: 114.6, drtg: 109.5, pace: 97.4 },
    { id: 'bb_lakers', name: 'Los Angeles Lakers', code: 'LAL', elo: 1615, ortg: 115.2, drtg: 114.3, pace: 101.2 },
    { id: 'bb_warriors', name: 'Golden State Warriors', code: 'GSW', elo: 1610, ortg: 114.9, drtg: 113.8, pace: 100.8 },
    { id: 'bb_heat', name: 'Miami Heat', code: 'MIA', elo: 1585, ortg: 112.7, drtg: 112.9, pace: 96.2 },
    { id: 'bb_bulls', name: 'Chicago Bulls', code: 'CHI', elo: 1520, ortg: 111.4, drtg: 116.5, pace: 102.1 },
  ];

  for (const t of bbTeams) {
    upsertCompetitor({
      id: t.id,
      sport: 'basketball',
      name: t.name,
      shortCode: t.code,
      leagueOrTour: 'Pro Basketball League (Demo)',
      dataSource: 'demo',
      elo: t.elo,
      offensiveRtg: t.ortg,
      defensiveRtg: t.drtg,
      pace: t.pace,
    });
  }

  const bbStart = '2026-09-20';
  let bbIdx = 1;
  for (let round = 0; round < 14; round++) {
    for (let g = 0; g < 5; g++) {
      const i = (round + g) % bbTeams.length;
      const j = (round * 3 + g + 2) % bbTeams.length;
      if (i === j) continue;
      const home = round % 2 === 0 ? bbTeams[i] : bbTeams[j];
      const away = round % 2 === 0 ? bbTeams[j] : bbTeams[i];

      const avgPace = (home.pace + away.pace) / 2;
      const hRest = bbIdx % 9 === 0 ? 1 : 2 + Math.floor(rng() * 3);
      const aRest = bbIdx % 7 === 0 ? 1 : 1 + Math.floor(rng() * 3);
      const hBase = (avgPace / 100) * ((home.ortg + away.drtg) / 2) + 2.8 + (hRest - aRest) * 0.7;
      const aBase = (avgPace / 100) * ((away.ortg + home.drtg) / 2);

      const gaussianNoise = () => (rng() + rng() + rng() - 1.5) * 9.5;
      let homePts = Math.round(hBase + gaussianNoise());
      let awayPts = Math.round(aBase + gaussianNoise());
      if (homePts === awayPts) homePts += 3; // Overtime tiebreaker

      const missingRest = bbIdx % 12 === 0;
      const line = Math.round((home.ortg + away.ortg + home.drtg + away.drtg) * (avgPace / 200) * 2) / 2;

      insertMatch({
        id: `demo_bb_${String(bbIdx).padStart(3, '0')}`,
        sport: 'basketball',
        league: 'Pro Basketball League (Demo)',
        matchDate: addDays(bbStart, round * 5 + Math.floor(g / 2)),
        season: '2026/27',
        venue: `${home.name} Arena`,
        surface: null,
        bestOf: null,
        homeId: home.id,
        homeName: home.name,
        awayId: away.id,
        awayName: away.name,
        status: 'completed',
        dataSource: 'demo',
        homeScore: homePts,
        awayScore: awayPts,
        extra: {
          homeRestDays: missingRest ? null : hRest,
          awayRestDays: missingRest ? null : aRest,
          totalPointsLine: line,
        },
        createdAt: '2026-12-13T10:00:00Z',
      });
      insertedMatches++;
      bbIdx++;
    }
  }

  const bbUpcoming = [
    [0, 1, '2026-12-14', 2, 1, 224.5],
    [2, 3, '2026-12-15', 3, 2, 226.5],
    [4, 5, '2026-12-16', 2, 2, 219.5],
    [6, 7, '2026-12-16', 1, 2, 231.5],
    [8, 9, '2026-12-17', 2, null, 222.5],
    [1, 3, '2026-12-18', 2, 3, 227.5],
  ] as const;

  bbUpcoming.forEach(([hIdx, aIdx, date, hRest, aRest, totalLine], idx) => {
    const home = bbTeams[hIdx];
    const away = bbTeams[aIdx];
    insertMatch({
      id: `demo_bb_up_${idx + 1}`,
      sport: 'basketball',
      league: 'Pro Basketball League (Demo)',
      matchDate: date,
      season: '2026/27',
      venue: `${home.name} Arena`,
      surface: null,
      bestOf: null,
      homeId: home.id,
      homeName: home.name,
      awayId: away.id,
      awayName: away.name,
      status: 'scheduled',
      dataSource: 'demo',
      homeScore: null,
      awayScore: null,
      extra: {
        homeRestDays: hRest,
        awayRestDays: aRest,
        totalPointsLine: totalLine,
        notes: 'Demo scheduled matchup',
      },
      createdAt: '2026-12-13T10:00:00Z',
    });
    insertedMatches++;
  });

  // 3. TENNIS DEMO PLAYERS & MATCHES
  const tnPlayers = [
    { id: 'tn_sinner', name: 'Jannik Sinner', code: 'SIN', elo: 2045, hard: 2085, clay: 1975, grass: 1990, srv: 76.4, ret: 32.8 },
    { id: 'tn_alcaraz', name: 'Carlos Alcaraz', code: 'ALC', elo: 2025, hard: 1995, clay: 2070, grass: 2045, srv: 74.2, ret: 34.1 },
    { id: 'tn_zverev', name: 'Alexander Zverev', code: 'ZVE', elo: 1965, hard: 1960, clay: 1985, grass: 1890, srv: 76.8, ret: 29.9 },
    { id: 'tn_djokovic', name: 'Novak Djokovic', code: 'DJO', elo: 1980, hard: 2005, clay: 1965, grass: 2010, srv: 75.5, ret: 33.4 },
    { id: 'tn_fritz', name: 'Taylor Fritz', code: 'FRI', elo: 1895, hard: 1925, clay: 1815, grass: 1910, srv: 77.1, ret: 27.6 },
    { id: 'tn_medvedev', name: 'Daniil Medvedev', code: 'MED', elo: 1915, hard: 1965, clay: 1825, grass: 1875, srv: 73.6, ret: 32.5 },
    { id: 'tn_ruud', name: 'Casper Ruud', code: 'RUU', elo: 1860, hard: 1820, clay: 1945, grass: 1750, srv: 72.8, ret: 29.4 },
    { id: 'tn_de_minaur', name: 'Alex de Minaur', code: 'ADM', elo: 1870, hard: 1890, clay: 1810, grass: 1885, srv: 71.2, ret: 33.1 },
    { id: 'tn_rublev', name: 'Andrey Rublev', code: 'RUB', elo: 1845, hard: 1855, clay: 1860, grass: 1795, srv: 73.9, ret: 28.8 },
    { id: 'tn_tsitsipas', name: 'Stefanos Tsitsipas', code: 'TSI', elo: 1830, hard: 1805, clay: 1915, grass: 1785, srv: 74.5, ret: 28.2 },
  ];

  for (const p of tnPlayers) {
    upsertCompetitor({
      id: p.id,
      sport: 'tennis',
      name: p.name,
      shortCode: p.code,
      leagueOrTour: 'ATP Tour Simulation (Demo)',
      dataSource: 'demo',
      elo: p.elo,
      surfaceElo: { hard: p.hard, clay: p.clay, grass: p.grass },
      firstServeWinPct: p.srv,
      returnWinPct: p.ret,
    });
  }

  const surfaces: Array<'Hard' | 'Clay' | 'Grass'> = ['Hard', 'Clay', 'Grass'];
  const tnStart = '2026-07-15';
  let tnIdx = 1;
  for (let round = 0; round < 14; round++) {
    const surface = surfaces[round % 3];
    const tourName =
      surface === 'Clay'
        ? 'European Clay Masters (Demo)'
        : surface === 'Grass'
          ? 'Grass Court Classic (Demo)'
          : 'Hard Court Open (Demo)';

    for (let g = 0; g < 5; g++) {
      const i = (round + g) % tnPlayers.length;
      const j = (round * 2 + g + 4) % tnPlayers.length;
      if (i === j) continue;
      const pA = tnPlayers[i];
      const pB = tnPlayers[j];

      const eloA = surface === 'Hard' ? pA.hard : surface === 'Clay' ? pA.clay : pA.grass;
      const eloB = surface === 'Hard' ? pB.hard : surface === 'Clay' ? pB.clay : pB.grass;
      const probA = 1 / (1 + Math.pow(10, (eloB - eloA) / 400));

      const aWins = rng() < probA;
      const straightSets = rng() < (Math.abs(probA - 0.5) > 0.16 ? 0.68 : 0.52);

      const setsA = aWins ? 2 : straightSets ? 0 : 1;
      const setsB = aWins ? (straightSets ? 0 : 1) : 2;

      const setScoresList: string[] = [];
      let totalGamesA = 0;
      let totalGamesB = 0;
      const numSets = setsA + setsB;
      for (let s = 0; s < numSets; s++) {
        const setWinnerIsA = numSets === 2 ? aWins : s === 0 ? aWins : s === 1 ? !aWins : aWins;
        const loserGamesOptions = [2, 3, 4, 4, 5, 6];
        const loserG = loserGamesOptions[Math.floor(rng() * loserGamesOptions.length)];
        const winnerG = loserG === 6 ? 7 : loserG === 5 ? 7 : 6;
        if (setWinnerIsA) {
          setScoresList.push(`${winnerG}-${loserG}`);
          totalGamesA += winnerG;
          totalGamesB += loserG;
        } else {
          setScoresList.push(`${loserG}-${winnerG}`);
          totalGamesA += loserG;
          totalGamesB += winnerG;
        }
      }

      insertMatch({
        id: `demo_tn_${String(tnIdx).padStart(3, '0')}`,
        sport: 'tennis',
        league: tourName,
        matchDate: addDays(tnStart, round * 10 + g),
        season: '2026',
        venue: `${surface} Court`,
        surface,
        bestOf: 3,
        homeId: pA.id,
        homeName: pA.name,
        awayId: pB.id,
        awayName: pB.name,
        status: 'completed',
        dataSource: 'demo',
        homeScore: setsA,
        awayScore: setsB,
        extra: {
          setScores: setScoresList.join(', '),
          homeTotalGames: totalGamesA,
          awayTotalGames: totalGamesB,
          totalGamesLine: 22.5,
          homeRestDays: tnIdx % 10 === 0 ? null : 2 + Math.floor(rng() * 3),
          awayRestDays: tnIdx % 10 === 0 ? null : 2 + Math.floor(rng() * 3),
        },
        createdAt: '2026-12-13T10:00:00Z',
      });
      insertedMatches++;
      tnIdx++;
    }
  }

  const tnUpcoming = [
    [0, 1, 'Hard', '2026-12-14', 22.5],
    [1, 2, 'Clay', '2026-12-15', 22.5],
    [3, 5, 'Hard', '2026-12-16', 23.5],
    [4, 7, 'Grass', '2026-12-17', 22.5],
    [6, 9, 'Clay', '2026-12-17', 21.5],
    [0, 3, 'Grass', '2026-12-18', 23.5],
  ] as const;

  tnUpcoming.forEach(([aIdx, bIdx, surface, date, gamesLine], idx) => {
    const pA = tnPlayers[aIdx];
    const pB = tnPlayers[bIdx];
    insertMatch({
      id: `demo_tn_up_${idx + 1}`,
      sport: 'tennis',
      league: `${surface} Court Masters (Demo)`,
      matchDate: date,
      season: '2026',
      venue: `Center Court (${surface})`,
      surface,
      bestOf: 3,
      homeId: pA.id,
      homeName: pA.name,
      awayId: pB.id,
      awayName: pB.name,
      status: 'scheduled',
      dataSource: 'demo',
      homeScore: null,
      awayScore: null,
      extra: {
        totalGamesLine: gamesLine,
        homeRestDays: 2,
        awayRestDays: 2,
        notes: 'Demo scheduled ATP-tier matchup',
      },
      createdAt: '2026-12-13T10:00:00Z',
    });
    insertedMatches++;
  });

  return { insertedMatches };
}
