import type {
  ExternalProviderFeedOption,
  ExternalProviderInfo,
  ImportReport,
  Sport,
} from '../../src/types/predictor.ts';
import { saveDatasetSourceLog } from '../db.ts';
import { validateAndImportMatches } from '../ml/dataManager.ts';
import type { ImportRowInput } from '../ml/engine.ts';

interface ProviderAdapter extends ExternalProviderInfo {
  fetchFeed: (feed: ExternalProviderFeedOption) => Promise<ImportRowInput[]>;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PREDICTOR-AI/1.0 (Free Open Sports Analytics)',
      },
    });
    if (!res.ok) {
      throw new Error(`Provider returned HTTP ${res.status} (${res.statusText})`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const OPENFOOTBALL_URLS: Record<string, string> = {
  openfb_epl: 'https://raw.githubusercontent.com/openfootball/football.json/master/2024-25/en.1.json',
  openfb_laliga: 'https://raw.githubusercontent.com/openfootball/football.json/master/2024-25/es.1.json',
  openfb_bundesliga: 'https://raw.githubusercontent.com/openfootball/football.json/master/2024-25/de.1.json',
  openfb_seriea: 'https://raw.githubusercontent.com/openfootball/football.json/master/2024-25/it.1.json',
};

const ESPN_URLS: Record<string, string> = {
  espn_epl: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard',
  espn_laliga: 'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard',
  espn_nba: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
  espn_atp: 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard',
};

const THESPORTSDB_IDS: Record<string, string> = {
  tsdb_epl: '4328',
  tsdb_laliga: '4335',
  tsdb_nba: '4387',
  tsdb_euroleague: '4546',
  tsdb_atp: '4464',
};

const PROVIDERS: ProviderAdapter[] = [
  {
    id: 'openfootball',
    name: 'OpenFootball Open JSON',
    description:
      'Open-source public domain football fixture & score JSON datasets hosted on GitHub (no API key or subscription required).',
    supportedSports: ['football'],
    isFree: true,
    requiresPaidKey: false,
    attribution: 'openfootball/football.json (CC0 / Public Domain)',
    feeds: [
      {
        id: 'openfb_epl',
        label: 'English Premier League (2024–25)',
        sport: 'football',
        league: 'Premier League',
        description: 'Official OpenFootball EPL match schedule & full-time scores',
      },
      {
        id: 'openfb_laliga',
        label: 'Spanish La Liga (2024–25)',
        sport: 'football',
        league: 'La Liga',
        description: 'Official OpenFootball La Liga match schedule & full-time scores',
      },
      {
        id: 'openfb_bundesliga',
        label: 'German Bundesliga (2024–25)',
        sport: 'football',
        league: 'Bundesliga',
        description: 'Official OpenFootball Bundesliga match schedule & scores',
      },
      {
        id: 'openfb_seriea',
        label: 'Italian Serie A (2024–25)',
        sport: 'football',
        league: 'Serie A',
        description: 'Official OpenFootball Serie A match schedule & scores',
      },
    ],
    async fetchFeed(feed) {
      const url = OPENFOOTBALL_URLS[feed.id];
      if (!url) throw new Error(`Unknown OpenFootball feed: ${feed.id}`);
      const json = (await fetchJsonWithTimeout(url)) as {
        name?: string;
        matches?: Array<{
          date?: string;
          team1?: string;
          team2?: string;
          score?: { ft?: [number, number] };
        }>;
      };
      const matches = Array.isArray(json?.matches) ? json.matches : [];
      const rows: ImportRowInput[] = [];
      for (const m of matches) {
        if (!m.date || !m.team1 || !m.team2) continue;
        const ft = Array.isArray(m.score?.ft) && m.score.ft.length === 2 ? m.score.ft : null;
        rows.push({
          sport: 'football',
          league: feed.league,
          matchDate: String(m.date).slice(0, 10),
          homeName: String(m.team1).trim(),
          awayName: String(m.team2).trim(),
          homeScore: ft ? ft[0] : null,
          awayScore: ft ? ft[1] : null,
        });
      }
      return rows;
    },
  },
  {
    id: 'espn_public',
    name: 'ESPN Public Scoreboard Feed',
    description:
      'Unauthenticated public scoreboard JSON API for live/recent Football, NBA Basketball, and ATP Tennis schedules & verified final scores.',
    supportedSports: ['football', 'basketball', 'tennis'],
    isFree: true,
    requiresPaidKey: false,
    attribution: 'ESPN Public Scoreboard JSON (No key required)',
    feeds: [
      {
        id: 'espn_epl',
        label: 'Premier League Scoreboard',
        sport: 'football',
        league: 'Premier League',
        description: 'Current & recent EPL fixtures and verified final scores',
      },
      {
        id: 'espn_laliga',
        label: 'La Liga Scoreboard',
        sport: 'football',
        league: 'La Liga',
        description: 'Current & recent La Liga fixtures and verified final scores',
      },
      {
        id: 'espn_nba',
        label: 'NBA Scoreboard',
        sport: 'basketball',
        league: 'NBA',
        description: 'Current & recent NBA games and verified final scores',
      },
      {
        id: 'espn_atp',
        label: 'ATP Tennis Scoreboard',
        sport: 'tennis',
        league: 'ATP Tour',
        description: 'Current & recent ATP singles matches and verified set scores',
      },
    ],
    async fetchFeed(feed) {
      const url = ESPN_URLS[feed.id];
      if (!url) throw new Error(`Unknown ESPN feed: ${feed.id}`);
      const json = (await fetchJsonWithTimeout(url)) as {
        events?: Array<{
          date?: string;
          competitions?: Array<{
            date?: string;
            venue?: { fullName?: string };
            status?: { type?: { completed?: boolean } };
            competitors?: Array<{
              homeAway?: string;
              score?: string;
              team?: { displayName?: string };
              athlete?: { displayName?: string };
              linescores?: Array<{ value?: number }>;
            }>;
          }>;
          groupings?: Array<{
            grouping?: { slug?: string };
            competitions?: Array<{
              date?: string;
              status?: { type?: { completed?: boolean } };
              competitors?: Array<{
                homeAway?: string;
                winner?: boolean;
                athlete?: { displayName?: string };
                linescores?: Array<{ value?: number }>;
              }>;
            }>;
          }>;
        }>;
      };

      const rows: ImportRowInput[] = [];
      const events = Array.isArray(json?.events) ? json.events : [];

      for (const ev of events) {
        // Tennis events store singles matches under groupings[].competitions
        if (feed.sport === 'tennis' && Array.isArray(ev.groupings)) {
          for (const g of ev.groupings) {
            if (g.grouping?.slug && !g.grouping.slug.includes('singles')) continue;
            for (const comp of g.competitions ?? []) {
              const pA = comp.competitors?.[0];
              const pB = comp.competitors?.[1];
              const nameA = pA?.athlete?.displayName?.trim();
              const nameB = pB?.athlete?.displayName?.trim();
              const dateStr = String(comp.date ?? ev.date ?? '').slice(0, 10);
              if (!nameA || !nameB || !dateStr) continue;

              const completed = Boolean(comp.status?.type?.completed);
              let setsA: number | null = null;
              let setsB: number | null = null;
              let setScores: string | null = null;

              if (completed && Array.isArray(pA?.linescores) && Array.isArray(pB?.linescores)) {
                const len = Math.min(pA.linescores.length, pB.linescores.length);
                if (len > 0) {
                  setsA = 0;
                  setsB = 0;
                  const pairs: string[] = [];
                  for (let i = 0; i < len; i++) {
                    const g1 = Number(pA.linescores[i]?.value);
                    const g2 = Number(pB.linescores[i]?.value);
                    if (Number.isFinite(g1) && Number.isFinite(g2)) {
                      pairs.push(`${g1}-${g2}`);
                      if (g1 > g2) setsA++;
                      else if (g2 > g1) setsB++;
                    }
                  }
                  if (pairs.length > 0) setScores = pairs.join(', ');
                  if (setsA === setsB) {
                    setsA = null;
                    setsB = null;
                  }
                }
              }

              rows.push({
                sport: 'tennis',
                league: feed.league,
                matchDate: dateStr,
                homeName: nameA,
                awayName: nameB,
                homeScore: setsA,
                awayScore: setsB,
                setScores,
              });
            }
          }
          continue;
        }

        for (const comp of ev.competitions ?? []) {
          const competitors = comp.competitors ?? [];
          const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
          const away = competitors.find((c) => c.homeAway === 'away') ?? competitors[1];
          const homeName = (home?.team?.displayName ?? home?.athlete?.displayName ?? '').trim();
          const awayName = (away?.team?.displayName ?? away?.athlete?.displayName ?? '').trim();
          const dateStr = String(comp.date ?? ev.date ?? '').slice(0, 10);
          if (!homeName || !awayName || !dateStr) continue;

          const completed = Boolean(comp.status?.type?.completed);
          const homeScore = completed && home?.score !== undefined ? Number(home.score) : null;
          const awayScore = completed && away?.score !== undefined ? Number(away.score) : null;

          rows.push({
            sport: feed.sport,
            league: feed.league,
            matchDate: dateStr,
            homeName,
            awayName,
            homeScore: homeScore !== null && Number.isFinite(homeScore) ? homeScore : null,
            awayScore: awayScore !== null && Number.isFinite(awayScore) ? awayScore : null,
            venue: comp.venue?.fullName ?? null,
          });
        }
      }

      return rows;
    },
  },
  {
    id: 'thesportsdb_free',
    name: 'TheSportsDB Public Free API (v1)',
    description:
      'Community sports metadata API using the public free test key (v1/json/3) for Football, Basketball, and Tennis league fixtures.',
    supportedSports: ['football', 'basketball', 'tennis'],
    isFree: true,
    requiresPaidKey: false,
    attribution: 'TheSportsDB Free Public API (Key v1/3)',
    feeds: [
      {
        id: 'tsdb_epl',
        label: 'English Premier League',
        sport: 'football',
        league: 'Premier League',
        description: 'Recent results and upcoming fixtures via TheSportsDB League 4328',
      },
      {
        id: 'tsdb_laliga',
        label: 'Spanish La Liga',
        sport: 'football',
        league: 'La Liga',
        description: 'Recent results and upcoming fixtures via TheSportsDB League 4335',
      },
      {
        id: 'tsdb_nba',
        label: 'NBA Basketball',
        sport: 'basketball',
        league: 'NBA',
        description: 'Recent results and upcoming fixtures via TheSportsDB League 4387',
      },
      {
        id: 'tsdb_euroleague',
        label: 'EuroLeague Basketball',
        sport: 'basketball',
        league: 'EuroLeague',
        description: 'Recent results and upcoming fixtures via TheSportsDB League 4546',
      },
      {
        id: 'tsdb_atp',
        label: 'ATP World Tour',
        sport: 'tennis',
        league: 'ATP Tour',
        description: 'Recent ATP tour fixtures via TheSportsDB League 4464',
      },
    ],
    async fetchFeed(feed) {
      const leagueId = THESPORTSDB_IDS[feed.id];
      if (!leagueId) throw new Error(`Unknown TheSportsDB feed: ${feed.id}`);

      const pastUrl = `https://www.thesportsdb.com/api/v1/json/3/eventspastleague.php?id=${leagueId}`;
      const nextUrl = `https://www.thesportsdb.com/api/v1/json/3/eventsnextleague.php?id=${leagueId}`;

      const [pastJson, nextJson] = await Promise.all([
        fetchJsonWithTimeout(pastUrl) as Promise<{ events?: Array<Record<string, unknown>> | null }>,
        fetchJsonWithTimeout(nextUrl).catch(() => ({ events: [] })) as Promise<{
          events?: Array<Record<string, unknown>> | null;
        }>,
      ]);

      const combined = [
        ...(Array.isArray(pastJson?.events) ? pastJson.events : []),
        ...(Array.isArray(nextJson?.events) ? nextJson.events : []),
      ];

      const rows: ImportRowInput[] = [];
      for (const ev of combined) {
        const homeName = String(ev.strHomeTeam ?? '').trim();
        const awayName = String(ev.strAwayTeam ?? '').trim();
        const dateEvent = String(ev.dateEvent ?? '').slice(0, 10);
        if (!homeName || !awayName || !dateEvent) continue;

        const rawH = ev.intHomeScore;
        const rawA = ev.intAwayScore;
        const hasScores =
          rawH !== null && rawH !== undefined && rawH !== '' && rawA !== null && rawA !== undefined && rawA !== '';

        rows.push({
          sport: feed.sport,
          league: String(ev.strLeague ?? feed.league).trim() || feed.league,
          matchDate: dateEvent,
          homeName,
          awayName,
          homeScore: hasScores ? Number(rawH) : null,
          awayScore: hasScores ? Number(rawA) : null,
          season: ev.strSeason ? String(ev.strSeason) : dateEvent.slice(0, 4),
          venue: ev.strVenue ? String(ev.strVenue) : null,
        });
      }
      return rows;
    },
  },
];

export function listExternalProviders(sport?: Sport): ExternalProviderInfo[] {
  return PROVIDERS.filter((p) => !sport || p.supportedSports.includes(sport)).map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    supportedSports: p.supportedSports,
    isFree: p.isFree,
    requiresPaidKey: p.requiresPaidKey,
    attribution: p.attribution,
    feeds: sport ? p.feeds.filter((f) => f.sport === sport) : p.feeds,
  }));
}

export async function syncExternalProviderFeed(
  providerId: string,
  feedId: string
): Promise<{
  provider: ExternalProviderInfo;
  feed: ExternalProviderFeedOption;
  report: ImportReport;
}> {
  const provider = PROVIDERS.find((p) => p.id === providerId);
  if (!provider) {
    throw new Error(`Unknown free sports provider "${providerId}".`);
  }
  const feed = provider.feeds.find((f) => f.id === feedId);
  if (!feed) {
    throw new Error(`Feed "${feedId}" is not configured for provider "${provider.name}".`);
  }

  const nowIso = new Date().toISOString();
  try {
    const rawRows = await provider.fetchFeed(feed);
    if (rawRows.length === 0) {
      saveDatasetSourceLog({
        id: `sync_${feed.sport}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sport: feed.sport,
        providerId: provider.id,
        providerName: provider.name,
        dataTier: 'real',
        leagueOrFeed: feed.label,
        lastUpdatedAt: nowIso,
        recordsImported: 0,
        duplicatesSkipped: 0,
        validationRejected: 0,
        status: 'empty',
        errorMessage: 'Provider returned 0 scheduled or completed matches for this feed.',
      });
      throw new Error(
        `${provider.name} returned 0 matches for ${feed.label}. No synthetic fixtures were generated.`
      );
    }

    const report = validateAndImportMatches(rawRows, {
      sourceLabel: 'imported',
      sourceDetail: `${provider.name} · ${feed.label}`,
      defaultSport: feed.sport,
      providerId: provider.id,
      providerName: provider.name,
      leagueOrFeed: feed.label,
    });

    return {
      provider: {
        id: provider.id,
        name: provider.name,
        description: provider.description,
        supportedSports: provider.supportedSports,
        isFree: provider.isFree,
        requiresPaidKey: provider.requiresPaidKey,
        attribution: provider.attribution,
        feeds: provider.feeds,
      },
      feed,
      report,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'External provider fetch failed';
    // Avoid double-logging if we already logged 'empty' above
    if (!msg.includes('returned 0 matches')) {
      saveDatasetSourceLog({
        id: `sync_${feed.sport}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sport: feed.sport,
        providerId: provider.id,
        providerName: provider.name,
        dataTier: 'real',
        leagueOrFeed: feed.label,
        lastUpdatedAt: nowIso,
        recordsImported: 0,
        duplicatesSkipped: 0,
        validationRejected: 0,
        status: 'error',
        errorMessage: msg,
      });
    }
    throw new Error(msg);
  }
}
