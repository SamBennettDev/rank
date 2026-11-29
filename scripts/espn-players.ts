/**
 * plays.csv, players.csv, roster.csv and sources.csv for one season, from ESPN's play-by-play
 * (scripts/espn-api.ts) and our expected-points model (data/models/ep.json). Called by
 * scripts/fetch-espn.ts.
 *
 * Every row belongs to one game, so the files are updated game by game: a finished game is
 * fetched from ESPN once (and again while it is less than 36 hours old, for stat corrections),
 * and its rows replace whatever the files held for it. sources.csv records where each game's
 * plays came from. If ESPN cannot give a game's plays, the sportsdataverse cfbfastR release
 * fills in and ESPN is tried again on the next run. FULL=1 refetches every game.
 *
 * - Offense (passers, rushers, receivers) and kickers: every down-and-distance play, by ESPN
 *   athlete id; garbage time is left out.
 * - Defense: sacks, interceptions and pass breakups credited in the play-by-play; tackles, solo
 *   tackles, tackles for loss and QB hurries from the box score.
 * - Bios from espn_cfb_rosters; a player missing there gets the name and jersey of the box score
 *   and the position his plays carry.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsvObjects, toCsv } from "../src/engine/csv";
import { parsePlays, playsToCsv } from "../src/engine/data";
import { type EpModel, fieldGoalChance } from "../src/engine/ep";
import {
  PLAYER_COLUMNS,
  type PlayerGame,
  ROSTER_COLUMNS,
  type RosterPlayer,
  parsePlayerGames,
  parseRoster,
} from "../src/engine/players-data";
import type { Game, TeamGamePlays } from "../src/engine/types";
import { type EspnGame, espnBox, espnGame, espnRows, pool } from "./espn-api";
import { DATA_DIR } from "./lib";
import { num, release, text } from "./ncaa";
import { addEpa, espnSeasonPlays, garbage, type Play, sequence, type Who } from "./plays-sequence";

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const CLASS: Record<string, string> = { FR: "Fr.", SO: "So.", JR: "Jr.", SR: "Sr.", GR: "Gr." };
/** ESPN's 6' 2" as 6-2. */
const height = (h: string) => {
  const m = /(\d+)'\s*(\d+)/.exec(h);
  return m ? `${m[1]}-${m[2]}` : "";
};
/** Games are fetched again until they are this old (ESPN corrects stats for a day or so). */
const REFRESH_MS = 36 * 3600 * 1000;

type Source = "espn" | "cfbfastr";

/** Team-game and player-game rows, keyed by game. */
export class Production {
  teamGames = new Map<string, TeamGamePlays>();
  lines = new Map<string, PlayerGame>();
  constructor(
    readonly ep: EpModel,
    private readonly person: (w: Who, team: number) => RosterPlayer | undefined,
  ) {}

  private tg(game: number, t: number, o: number) {
    const k = `${game}:${t}`;
    let r = this.teamGames.get(k);
    if (!r) this.teamGames.set(k, (r = { gameId: game, teamId: t, opponentId: o, snaps: 0, epa: 0, success: 0, specialEpa: 0 }));
    return r;
  }
  pg(game: number, p: RosterPlayer, opponent: number) {
    const k = `${game}:${p.id}`;
    let r = this.lines.get(k);
    if (!r) this.lines.set(k, (r = emptyGame(game, p.teamId, opponent, p.id)));
    return r;
  }

  /** Adds sequenced plays (with EPA) to the team-game and player-game rows. */
  addPlays(plays: readonly Play[]) {
    const { ep, person } = this;
    for (const p of plays) {
      const h = Number(p.homeId),
        a = Number(p.awayId);
      if (!Number.isSafeInteger(h) || !Number.isSafeInteger(a)) continue;
      if (p.offense !== p.home && p.offense !== p.away) continue;
      const off = p.offense === p.home ? h : a,
        def = off === h ? a : h;
      if (p.kickoff) {
        if (!p.kicking) continue;
        const kick = p.kicking === p.home ? h : a,
          recv = kick === h ? a : h;
        this.tg(p.game, kick, recv).specialEpa += p.epa;
        this.tg(p.game, recv, kick).specialEpa -= p.epa;
        continue;
      }
      if (!p.state) continue;
      if (p.punt || p.fieldGoal) {
        this.tg(p.game, off, def).specialEpa += p.epa;
        this.tg(p.game, def, off).specialEpa -= p.epa;
        const k = p.who.kicker && person(p.who.kicker, off);
        if (p.fieldGoal && !p.noPlay && k) {
          const g = this.pg(p.game, k, def);
          g.fga++;
          if (p.fieldGoalMade) g.fgm++;
          g.fgValue += 3 * ((p.fieldGoalMade ? 1 : 0) - fieldGoalChance(ep, p.ytg + 17));
        }
        continue;
      }
      if (!(p.rush || p.pass) || p.noPlay || garbage(p)) continue;
      const t = this.tg(p.game, off, def);
      t.snaps++;
      t.epa += p.epa;
      if (p.success) t.success++;
      const ok = p.success ? 1 : 0;
      const qb = p.pass && p.who.passer && person(p.who.passer, off);
      if (qb) {
        const g = this.pg(p.game, qb, def);
        g.dropbacks++;
        g.passEpa += p.epa;
        g.passSuccess += ok;
        if (p.sack) g.sacksTaken++;
        else if (p.attempt || p.completion || p.int) g.attempts++;
        if (p.completion) {
          g.completions++;
          g.passYards += p.gained;
        }
        if (p.passTd && p.scoredByOffense) g.passTd++;
        if (p.int) g.interceptions++;
      }
      const wr = p.pass && !p.sack && p.who.receiver && person(p.who.receiver, off);
      if (wr) {
        const g = this.pg(p.game, wr, def);
        g.targets++;
        g.targetEpa += p.epa;
        g.targetSuccess += ok;
        if (p.completion) {
          g.receptions++;
          g.recYards += p.gained;
          if (p.passTd && p.scoredByOffense) g.recTd++;
        }
      }
      const rb = p.rush && p.who.rusher && person(p.who.rusher, off);
      if (rb) {
        const g = this.pg(p.game, rb, def);
        g.rushes++;
        g.rushEpa += p.epa;
        g.rushSuccess += ok;
        g.rushYards += p.gained;
        if (p.rushTd && p.scoredByOffense) g.rushTd++;
      }
      // Defensive credits (the defense is the other side).
      const credit = (w: Who | undefined, field: "sacks" | "defInt" | "pbu") => {
        const d = w && person(w, def);
        if (d) this.pg(p.game, d, off)[field]++;
      };
      if (p.sack) credit(p.who.sacker, "sacks");
      if (p.int) credit(p.who.interceptor, "defInt");
      credit(p.who.breakup, "pbu");
    }
  }

  /** Adds a box-score defensive line (tackles are shown on the site, not rated). */
  addTackles(game: number, opponent: number, pl: RosterPlayer, v: { tackles: number; solo: number; tfl: number; hurries: number }) {
    if (!(v.tackles || v.solo || v.tfl || v.hurries)) return;
    const g = this.pg(game, pl, opponent);
    g.tackles += v.tackles;
    g.solo += v.solo;
    g.tfl += v.tfl;
    g.hurries += v.hurries;
  }
}

export async function buildEspnPlayers(
  year: number,
  dir: string,
  model: ReadonlySet<number>,
  games: readonly Game[],
  espnUp = true,
) {
  const ep = JSON.parse(readFileSync(join(DATA_DIR, "models", "ep.json"), "utf8")) as EpModel;
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : "");

  // ---- what we have -------------------------------------------------------------------
  const sources = new Map<number, Source>();
  for (const r of read("sources.csv") ? parseCsvObjects(read("sources.csv")) : [])
    sources.set(Number(r.game_id), r.plays as Source);
  const oldTeamRows = read("plays.csv") ? parsePlays(read("plays.csv")) : [];
  const oldLines = read("players.csv") ? parsePlayerGames(read("players.csv")) : [];

  const people = new Map<number, RosterPlayer>();
  for (const p of read("roster.csv") ? parseRoster(read("roster.csv")) : []) people.set(p.id, p);
  try {
    const fresh = new Map<number, RosterPlayer>();
    for (const r of await release("espn_cfb_rosters", `cfb_rosters_${year}.parquet`)) {
      const id = num(r.athlete_id),
        team = num(r.team_id);
      if (!Number.isSafeInteger(id) || !model.has(team) || fresh.has(id)) continue;
      const city = text(r.birth_place_city),
        state = text(r.birth_place_state);
      fresh.set(id, {
        id,
        teamId: team,
        name: text(r.full_name) || text(r.display_name),
        jersey: text(r.jersey),
        position: text(r.position_abbreviation),
        year: CLASS[text(r.experience_abbreviation).toUpperCase()] ?? text(r.experience_abbreviation),
        height: height(text(r.display_height)),
        weight: num(r.weight) || 0,
        hometown: [city, state].filter(Boolean).join(", "),
        highSchool: "",
        gamesPlayed: 0,
        gamesStarted: 0,
      });
    }
    for (const [id, p] of fresh) people.set(id, p);
  } catch (e) {
    console.warn(`fetch ${year}: rosters not refreshed (${String(e)})`);
  }
  /** Box-score names and jerseys for players without a bio, by athlete id. */
  const boxPeople = new Map<string, { name: string; jersey: string }>();
  /** The player behind an id seen on a team's play, adding him if he has no bio. */
  const person = (w: Who, team: number): RosterPlayer | undefined => {
    const id = Number(w.id);
    if (!Number.isSafeInteger(id) || id <= 0 || !model.has(team)) return undefined;
    const box = boxPeople.get(w.id);
    let p = people.get(id);
    if (!p) {
      p = { id, teamId: team, name: w.name || box?.name || `Player ${id}`, jersey: box?.jersey ?? "", position: w.position, year: "", height: "", weight: 0, hometown: "", highSchool: "", gamesPlayed: 0, gamesStarted: 0 };
      people.set(id, p);
    } else {
      if (!p.position && w.position) p.position = w.position;
      if (p.name.startsWith("Player ") && (w.name || box?.name)) p.name = w.name || box!.name;
      if (!p.jersey && box?.jersey) p.jersey = box.jersey;
    }
    return p;
  };

  // ---- which games to (re)build ---------------------------------------------------------
  const now = Date.now();
  const full = !!process.env.FULL;
  const played = games.filter((g) => g.completed && (model.has(g.homeId) || model.has(g.awayId)));
  const todo = played.filter(
    (g) => full || sources.get(g.id) !== "espn" || now - Date.parse(g.startDate) < REFRESH_MS,
  );
  const prod = new Production(ep, person);
  const rebuilt = new Set<number>();

  // After 8 failures in a row ESPN is taken to be down for this run; the rest fall back at once.
  let failures = 0;
  const fetched = await pool(espnUp ? todo : [], 4, async (g) => {
    if (failures >= 8) return { g, error: "skipped: ESPN is not answering" };
    try {
      const data = await espnGame(g.id);
      failures = 0;
      return { g, data };
    } catch (e) {
      failures++;
      return { g, error: String(e) };
    }
  });
  if (!espnUp) for (const g of todo) fetched.push({ g, error: "skipped: ESPN scoreboard failed" });
  const fallback: Game[] = [];
  for (const { g, data, error } of fetched) {
    if (!data || data.plays.length === 0) {
      if (error && !error.startsWith("skipped")) console.warn(`fetch ${year}: ESPN plays for ${g.id} failed (${error})`);
      fallback.push(g);
      continue;
    }
    addEspnGame(prod, data, g, boxPeople, person);
    sources.set(g.id, "espn");
    rebuilt.add(g.id);
  }

  // ---- cfbfastR for what ESPN could not give --------------------------------------------
  const needFallback = fallback.filter((g) => sources.get(g.id) !== "espn" || !oldTeamRows.some((r) => r.gameId === g.id));
  if (needFallback.length) {
    try {
      const want = new Set(needFallback.map((g) => g.id));
      const plays = (await espnSeasonPlays(year)).filter((p) => want.has(p.game));
      addEpa(plays, ep);
      prod.addPlays(plays);
      const got = new Set(plays.map((p) => p.game));
      const sides = new Map(needFallback.map((g) => [g.id, [g.homeId, g.awayId] as const]));
      for (const r of await release("espn_cfb_player_box", `player_box_${year}.parquet`)) {
        if (text(r.category) !== "defensive") continue;
        const game = num(r.game_id),
          team = num(r.team_id),
          id = num(r.athlete_id);
        const s = sides.get(game);
        if (!s || !got.has(game) || !Number.isSafeInteger(id)) continue;
        const pl = person({ id: String(id), name: text(r.athlete_name), position: "" }, team);
        if (!pl) continue;
        if (!pl.jersey && text(r.jersey)) pl.jersey = text(r.jersey);
        prod.addTackles(game, s[0] === team ? s[1] : s[0], pl, {
          tackles: num(r.totalTackles) || 0,
          solo: num(r.soloTackles) || 0,
          tfl: num(r.tacklesForLoss) || 0,
          hurries: num(r.hurries) || 0,
        });
      }
      for (const id of got) {
        sources.set(id, "cfbfastr");
        rebuilt.add(id);
      }
    } catch (e) {
      console.warn(`fetch ${year}: cfbfastR fallback failed (${String(e)})`);
    }
  }

  // ---- merge and write ----------------------------------------------------------------------
  const teamRows = [
    ...oldTeamRows.filter((r) => !rebuilt.has(r.gameId)),
    ...[...prod.teamGames.values()]
      .filter((r) => model.has(r.teamId) || model.has(r.opponentId))
      .map((r) => ({ ...r, epa: r6(r.epa), specialEpa: r6(r.specialEpa) })),
  ];
  writeFileSync(join(dir, "plays.csv"), playsToCsv(teamRows));
  const rows = [...oldLines.filter((g) => !rebuilt.has(g.gameId)), ...prod.lines.values()].sort(
    (a, b) => a.gameId - b.gameId || a.playerId - b.playerId,
  );
  const camel = (c: string) => c.replace(/_([a-z])/g, (_, x: string) => x.toUpperCase());
  writeFileSync(
    join(dir, "players.csv"),
    toCsv(PLAYER_COLUMNS, rows.map((g) => PLAYER_COLUMNS.map((c) => r6((g as unknown as Record<string, number>)[camel(c)]!)))),
  );
  const used = new Set(rows.map((g) => g.playerId));
  const roster = [...people.values()].filter((p) => used.has(p.id)).sort((a, b) => a.id - b.id);
  writeFileSync(
    join(dir, "roster.csv"),
    toCsv(
      ROSTER_COLUMNS,
      roster.map((p) => [p.id, p.teamId, p.name, p.jersey, p.position, p.year, p.height, p.weight || "", p.hometown, p.highSchool, p.gamesPlayed, p.gamesStarted]),
    ),
  );
  const playedIds = new Set(played.map((g) => g.id));
  writeFileSync(
    join(dir, "sources.csv"),
    toCsv(
      ["game_id", "plays"],
      [...sources].filter(([id]) => playedIds.has(id)).sort((a, b) => a[0] - b[0]),
    ),
  );
  const espn = [...sources.values()].filter((s) => s === "espn").length;
  console.log(
    `fetch ${year}: plays for ${rebuilt.size} games rebuilt (${todo.length} asked of ESPN, ${fallback.length} fell back); ` +
      `${espn} of ${played.length} played games from ESPN; ${teamRows.length} team-games, ${rows.length} player-games, ${roster.length} players`,
  );
}

/** Sequences one ESPN game, adds its EPA, plays and box-score tackles. */
export function addEspnGame(
  prod: Production,
  data: EspnGame,
  g: Pick<Game, "id" | "homeId" | "awayId">,
  boxPeople: Map<string, { name: string; jersey: string }>,
  person: (w: Who, team: number) => RosterPlayer | undefined,
) {
  const box = espnBox(data);
  for (const [id, b] of box.people) boxPeople.set(id, { name: b.name, jersey: b.jersey });
  const plays = sequence(espnRows(data, g.homeId, g.awayId), true);
  addEpa(plays, prod.ep);
  prod.addPlays(plays);
  for (const d of box.defense) {
    const pl = person({ id: d.id, name: box.people.get(d.id)?.name ?? "", position: "" }, d.team);
    if (pl) prod.addTackles(g.id, d.team === g.homeId ? g.awayId : g.homeId, pl, d);
  }
}

function emptyGame(gameId: number, teamId: number, opponentId: number, playerId: number): PlayerGame {
  return {
    gameId, teamId, opponentId, playerId,
    dropbacks: 0, passEpa: 0, passSuccess: 0, attempts: 0, completions: 0, passYards: 0,
    passTd: 0, interceptions: 0, sacksTaken: 0,
    rushes: 0, rushEpa: 0, rushSuccess: 0, rushYards: 0, rushTd: 0,
    targets: 0, targetEpa: 0, targetSuccess: 0, receptions: 0, recYards: 0, recTd: 0,
    fga: 0, fgm: 0, fgValue: 0,
    tackles: 0, solo: 0, tfl: 0, hurries: 0, sacks: 0, pbu: 0, defInt: 0,
  };
}
