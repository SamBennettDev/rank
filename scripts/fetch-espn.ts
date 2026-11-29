/**
 * Builds one season's data from ESPN's live APIs (scripts/espn-api.ts) and the sportsdataverse
 * ESPN-based releases (https://github.com/sportsdataverse/sportsdataverse-data/releases), no key:
 *
 *   npm run fetch -- 2026          (FULL=1 refetches every game's plays from ESPN)
 *
 * writes data/seasons/<year>/
 *   teams.csv    FBS and FCS teams (espn_cfb_teams): ESPN id, school, conference, colour
 *   games.csv    every game with an FBS or FCS team: schedule from cfb_schedules, results from
 *                ESPN's scoreboard within minutes of the final (cfb_schedules alone if ESPN fails;
 *                a result already published is never taken back to unplayed)
 *   plays.csv    per team-game scrimmage EPA and success from our expected-points model
 *   players.csv  per player-game production (ESPN play-by-play and box scores)
 *   roster.csv   player bios (espn_cfb_rosters; box-score names and play positions otherwise)
 *   sources.csv  where each played game's plays came from (espn, or cfbfastr as the fallback)
 *
 * Everything is written in a canonical order so reruns are byte-identical.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gamesToCsv, parseConfig, parseGames, parseTeams, teamsToCsv } from "../src/engine/data";
import { DEFAULT_SETTINGS } from "../src/engine/defaults";
import type { Game, SeasonConfig, Team } from "../src/engine/types";
import { type EspnEvent, espnScoreboard } from "./espn-api";
import { buildEspnPlayers } from "./espn-players";
import { DATA_DIR } from "./lib";
import { flag, num, release, text } from "./ncaa";

const year = Number(process.argv[2]);
if (!Number.isInteger(year) || year < 2014) {
  console.error("usage: npm run fetch -- <year>   (2014 or later)");
  process.exit(2);
}

const dir = join(DATA_DIR, "seasons", String(year));
const teamsPath = join(dir, "teams.csv");
let teams: Team[];
try {
  const teamRows = await release("espn_cfb_teams", `cfb_teams_${year}.parquet`);
  const ranked = new Set(["fbs", "fcs"]);
  teams = teamRows
    // Real programs only: not the all-star, exhibition or "TBA" placeholder entries.
    .filter(
      (t) =>
        ranked.has(text(t.division).toLowerCase()) &&
        !flag(t.is_all_star) &&
        !flag(t.is_exhibition) &&
        text(t.school || t.location).toUpperCase() !== "TBA",
    )
    .map((t) => ({
      id: num(t.team_id),
      school: text(t.school) || text(t.location),
      abbreviation: text(t.abbreviation),
      conference: text(t.cfbd_conference) || text(t.conference_short_name),
      classification: text(t.division).toLowerCase(),
      color: text(t.color) ? `#${text(t.color).replace(/^#/, "")}` : "",
    }))
    .filter((t) => Number.isSafeInteger(t.id) && t.id > 0);
} catch (e) {
  if (!existsSync(teamsPath)) throw e;
  console.warn(`fetch ${year}: espn_cfb_teams unavailable (${String(e)}); keeping teams.csv`);
  teams = parseTeams(readFileSync(teamsPath, "utf8"));
}
const model = new Set(teams.map((t) => t.id));

const gamesPath = join(dir, "games.csv");
const previous = existsSync(gamesPath) ? parseGames(readFileSync(gamesPath, "utf8")) : [];
const school = new Map(teams.map((t) => [t.id, t.school]));

// Schedule (kickoffs, sites, names) from cfb_schedules; the games already published fill in if
// it cannot be read.
const byId = new Map<number, Game>();
try {
  for (const r of await release("cfb_schedules", `cfb_schedules_${year}.parquet`)) {
    const id = num(r.game_id),
      home = num(r.home_id),
      away = num(r.away_id);
    if (!Number.isSafeInteger(id) || byId.has(id)) continue;
    if (!model.has(home) && !model.has(away)) continue;
    if (!Number.isSafeInteger(home) || !Number.isSafeInteger(away) || home === away) continue;
    const hp = num(r.home_points),
      ap = num(r.away_points);
    const scored = flag(r.completed) && Number.isInteger(hp) && Number.isInteger(ap);
    byId.set(id, {
      id,
      season: String(year),
      week: Math.max(0, num(r.week) || 0),
      seasonType: text(r.season_type) === "postseason" ? "postseason" : "regular",
      startDate: text(r.start_date),
      neutralSite: flag(r.neutral_site),
      completed: scored,
      homeId: home,
      homeTeam: text(r.home_team),
      homePoints: scored ? hp : null,
      awayId: away,
      awayTeam: text(r.away_team),
      awayPoints: scored ? ap : null,
    });
  }
} catch (e) {
  console.warn(`fetch ${year}: cfb_schedules unavailable (${String(e)}); keeping the published schedule`);
}
for (const g of previous) if (!byId.has(g.id)) byId.set(g.id, { ...g });

// Results from ESPN's scoreboard: finals within minutes, and games the schedule file lacks.
let events: EspnEvent[] = [];
try {
  events = await espnScoreboard(year);
} catch (e) {
  console.warn(`fetch ${year}: ESPN scoreboard unavailable (${String(e)}); results from cfb_schedules`);
}
let fromEspn = 0;
for (const e of events) {
  if (/CANCEL|POSTPONE/.test(e.status) || e.teams.length !== 2) continue;
  const h = e.teams.find((t) => t.home) ?? e.teams[0]!,
    a = e.teams.find((t) => t !== h)!;
  if (!(h.id > 0 && a.id > 0) || h.id === a.id || /^(TBD|TBA)$/i.test(h.name) || /^(TBD|TBA)$/i.test(a.name)) continue;
  if (!model.has(h.id) && !model.has(a.id)) continue;
  const scored = e.completed && Number.isInteger(h.score) && Number.isInteger(a.score);
  const g = byId.get(e.id);
  if (g) {
    // Match ESPN's sides to the schedule's by team id (neutral-site games can be listed either way).
    if (!scored) continue;
    const pts = new Map([[h.id, h.score], [a.id, a.score]]);
    if (!pts.has(g.homeId) || !pts.has(g.awayId)) continue;
    if (!g.completed || g.homePoints !== pts.get(g.homeId) || g.awayPoints !== pts.get(g.awayId)) fromEspn++;
    g.completed = true;
    g.homePoints = pts.get(g.homeId)!;
    g.awayPoints = pts.get(g.awayId)!;
  } else {
    if (scored) fromEspn++;
    byId.set(e.id, {
      id: e.id,
      season: String(year),
      week: e.week,
      seasonType: e.postseason ? "postseason" : "regular",
      startDate: new Date(e.date).toISOString(),
      neutralSite: e.neutral,
      completed: scored,
      homeId: h.id,
      homeTeam: school.get(h.id) ?? h.name,
      homePoints: scored ? h.score : null,
      awayId: a.id,
      awayTeam: school.get(a.id) ?? a.name,
      awayPoints: scored ? a.score : null,
    });
  }
}
// A result already published is never taken back.
for (const p of previous) {
  const g = byId.get(p.id)!;
  if (p.completed && !g.completed) Object.assign(g, { completed: true, homePoints: p.homePoints, awayPoints: p.awayPoints });
}
const games = [...byId.values()].sort((a, b) => a.id - b.id);
if (games.length === 0) throw new Error(`fetch ${year}: no games from any source`);

mkdirSync(dir, { recursive: true });
const configPath = join(dir, "config.json");
if (!existsSync(configPath)) {
  const config: SeasonConfig = {
    label: `${year} season`,
    demo: false,
    ...DEFAULT_SETTINGS,
    classifications: ["fbs", "fcs"],
  };
  writeFileSync(configPath, JSON.stringify(config, null, 2) + "\n");
}
parseConfig(readFileSync(configPath, "utf8"));
writeFileSync(teamsPath, teamsToCsv(teams));
writeFileSync(gamesPath, gamesToCsv(games));
console.log(
  `fetch ${year}: ${teams.length} teams, ${games.length} games (${games.filter((g) => g.completed).length} played; ` +
    `${events.length ? `ESPN scoreboard: ${events.length} games, ${fromEspn} results ahead of cfb_schedules` : "no ESPN scoreboard"})`,
);

await buildEspnPlayers(year, dir, model, games, events.length > 0);
