/**
 * ESPN's public JSON APIs (no key), the live source for results and play-by-play:
 *
 *   scoreboard  site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard
 *               (FBS = group 80, FCS = group 81; one request per group and week)
 *   plays       sports.core.api.espn.com/v2/.../events/<id>/competitions/<id>/plays
 *               (down, distance, yards to the end zone, play type, and every player in the play
 *               with his ESPN athlete id and role)
 *   box score   site.api.espn.com/.../summary?event=<id> (tackles, names and jerseys)
 *
 * These are the feeds the sportsdataverse releases are built from, without the day's delay. They
 * are undocumented, so callers keep the release files as the fallback. Requests send a browser
 * User-Agent (ESPN refuses some custom ones), pause between calls and retry with backoff.
 */
import type { Row } from "./ncaa";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SITE = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";
const CORE = "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function getJson<T = unknown>(url: string, tries = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    let status: number | string;
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return (await res.json()) as T;
      status = res.status;
      if (res.status === 404) throw new Error(`404 ${url}`);
    } catch (e) {
      if (String(e).startsWith("Error: 404")) throw e;
      status = String((e as Error)?.cause ?? e);
    }
    if (attempt >= tries) throw new Error(`${status} ${url}`);
    await sleep(1500 * attempt);
  }
}

/** Runs `job` over `items`, `width` at a time, with a short pause between starts. */
export async function pool<T, R>(items: readonly T[], width: number, job: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(width, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await job(items[i]!);
        await sleep(100);
      }
    }),
  );
  return out;
}

const idOf = (ref: unknown): string | undefined => {
  const s = typeof ref === "string" ? ref : (ref as { $ref?: string } | undefined)?.$ref;
  return s ? /\/(-?\d+)(?:\?|$)/.exec(s)?.[1] : undefined;
};

// ---------------------------------------------------------------- scoreboard --------------

export interface EspnEvent {
  id: number;
  date: string;
  week: number;
  postseason: boolean;
  status: string;
  completed: boolean;
  neutral: boolean;
  teams: { id: number; home: boolean; score: number; name: string }[];
}

interface ScoreboardJson {
  events?: {
    id: string;
    date: string;
    week?: { number?: number };
    season?: { type?: number };
    status?: { type?: { name?: string; completed?: boolean } };
    competitions: {
      neutralSite?: boolean;
      competitors: { id: string; homeAway: string; score?: string; team?: { location?: string } }[];
    }[];
  }[];
}

/**
 * Every FBS and FCS game ESPN lists for a season: regular-season weeks 1–16 and the postseason.
 * Throws if ESPN cannot be reached, so the caller can fall back.
 */
export async function espnScoreboard(year: number): Promise<EspnEvent[]> {
  const queries: string[] = [];
  for (const group of [80, 81]) {
    for (let week = 1; week <= 16; week++) queries.push(`groups=${group}&seasontype=2&week=${week}`);
    queries.push(`groups=${group}&seasontype=3&week=1`);
  }
  const pages = await pool(queries, 4, (q) =>
    getJson<ScoreboardJson>(`${SITE}/scoreboard?${q}&year=${year}&limit=500`),
  );
  const byId = new Map<number, EspnEvent>();
  for (const page of pages)
    for (const e of page.events ?? []) {
      const c = e.competitions[0];
      const id = Number(e.id);
      if (!c || byId.has(id)) continue;
      byId.set(id, {
        id,
        date: e.date,
        week: e.week?.number ?? 0,
        postseason: e.season?.type === 3,
        status: e.status?.type?.name ?? "",
        completed: e.status?.type?.completed === true,
        neutral: c.neutralSite === true,
        teams: c.competitors.map((t) => ({
          id: Number(t.id),
          home: t.homeAway === "home",
          score: Number(t.score),
          name: t.team?.location ?? "",
        })),
      });
    }
  if (byId.size === 0) throw new Error(`ESPN scoreboard for ${year} is empty`);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// ---------------------------------------------------------------- one game ----------------

export interface EspnPlay {
  id: string;
  seq: string;
  type: string;
  typeText: string;
  text: string;
  period: number;
  home: number;
  away: number;
  scoring: boolean;
  team?: string;
  yards: number;
  start?: { down: number; distance: number; ytg: number; team?: string };
  who: { id?: string; type: string; order: number; pos?: string; team?: string }[];
  sides: string[];
}
export interface EspnBoxAthlete {
  id: string;
  name: string;
  jersey: string;
  stats: string[];
}
export interface EspnBoxTeam {
  team: string;
  stats: { name: string; keys: string[]; athletes: EspnBoxAthlete[] }[];
}
export interface EspnGame {
  id: string;
  status?: string;
  competitors?: { id: string; homeAway: string; score: string }[];
  plays: EspnPlay[];
  box: EspnBoxTeam[];
}

interface CorePlay {
  id: string;
  sequenceNumber: string;
  type?: { id?: string; text?: string };
  text?: string;
  period?: { number?: number };
  homeScore?: number;
  awayScore?: number;
  scoringPlay?: boolean;
  team?: unknown;
  statYardage?: number;
  start?: { down?: number; distance?: number; yardsToEndzone?: number; team?: unknown };
  participants?: { athlete?: unknown; type: string; order: number; position?: unknown; statistics?: { $ref?: string } }[];
  teamParticipants?: { type: string; id: string }[];
}

/** Plays and box score of one game, compacted to the fields the site uses. */
export async function espnGame(id: number): Promise<EspnGame> {
  const items: CorePlay[] = [];
  for (let page = 1; ; page++) {
    const d = await getJson<{ items: CorePlay[]; pageCount?: number }>(
      `${CORE}/events/${id}/competitions/${id}/plays?limit=300&page=${page}`,
    );
    items.push(...d.items);
    if (page >= (d.pageCount ?? 1)) break;
  }
  const plays: EspnPlay[] = items.map((p) => ({
    id: p.id,
    seq: p.sequenceNumber,
    type: p.type?.id ?? "",
    typeText: p.type?.text ?? "",
    text: p.text ?? "",
    period: p.period?.number ?? 0,
    home: p.homeScore ?? 0,
    away: p.awayScore ?? 0,
    scoring: p.scoringPlay === true,
    team: idOf(p.team),
    yards: p.statYardage ?? 0,
    start: p.start && {
      down: p.start.down ?? 0,
      distance: p.start.distance ?? 0,
      ytg: p.start.yardsToEndzone ?? 0,
      team: idOf(p.start.team),
    },
    who: (p.participants ?? []).map((x) => ({
      id: idOf(x.athlete),
      type: x.type,
      order: x.order,
      pos: idOf(x.position),
      team: /competitors\/(\d+)/.exec(x.statistics?.$ref ?? "")?.[1],
    })),
    sides: (p.teamParticipants ?? []).map((t) => `${t.type}:${t.id}`),
  }));
  type Summary = {
    header?: { competitions?: { status?: { type?: { name?: string } }; competitors?: { id: string; homeAway: string; score: string }[] }[] };
    boxscore?: { players?: { team?: { id?: string }; statistics?: { name: string; keys: string[]; athletes?: { athlete?: { id?: string; displayName?: string; jersey?: string }; stats: string[] }[] }[] }[] };
  };
  const s = await getJson<Summary>(`${SITE}/summary?event=${id}`);
  const header = s.header?.competitions?.[0];
  return {
    id: String(id),
    status: header?.status?.type?.name,
    competitors: header?.competitors?.map((c) => ({ id: c.id, homeAway: c.homeAway, score: c.score })),
    plays,
    box: (s.boxscore?.players ?? []).map((t) => ({
      team: t.team?.id ?? "",
      stats: (t.statistics ?? []).map((c) => ({
        name: c.name,
        keys: c.keys,
        athletes: (c.athletes ?? []).map((a) => ({
          id: a.athlete?.id ?? "",
          name: a.athlete?.displayName ?? "",
          jersey: a.athlete?.jersey ?? "",
          stats: a.stats,
        })),
      })),
    })),
  };
}

// ---------------------------------------------------------------- plays -> rows -----------

/** ESPN position ids, folded to the abbreviations the player boards group by. */
const POSITIONS: Record<string, string> = {
  "1": "WR", "100": "WR", "111": "WR",
  "7": "TE",
  "8": "QB",
  "9": "RB", "101": "RB", "102": "RB", "103": "RB", "104": "RB", "10": "FB",
  "2": "OL", "3": "OL", "4": "OL", "5": "OL", "6": "OL", "45": "OL", "46": "OL", "47": "OL", "73": "OL", "74": "OL", "91": "OL",
  "11": "DE", "13": "DE", "31": "DE", "264": "EDGE",
  "12": "NT", "75": "NT", "110": "NT",
  "24": "DT", "25": "DT", "32": "DT", "33": "DT", "37": "DL",
  "14": "OLB", "17": "OLB", "105": "OLB", "106": "OLB", "107": "OLB",
  "15": "LB", "16": "LB", "26": "LB", "27": "LB", "28": "LB", "30": "LB", "90": "LB",
  "18": "CB", "19": "CB", "29": "CB", "34": "NB", "35": "DB",
  "20": "S", "21": "S", "36": "S", "108": "S", "109": "S",
  "22": "PK", "80": "PK", "23": "P", "94": "P", "39": "LS", "78": "LS", "96": "LS",
};
export const espnPosition = (id: string | undefined) => (id ? (POSITIONS[id] ?? "") : "");

const T = {
  rush: new Set(["5", "68"]),
  passComplete: new Set(["24", "67"]),
  passIncomplete: new Set(["3"]),
  sack: new Set(["7"]),
  interception: new Set(["26", "36", "63"]),
  /** Fumbles and safeties: a run or a pass, told apart by who is in the play. */
  mixed: new Set(["9", "29", "39", "69", "20"]),
  punt: new Set(["52", "14", "17", "34", "37"]),
  fieldGoal: new Set(["59", "60", "18", "38", "40"]),
  kickoff: new Set(["53", "12", "32"]),
  /** Not plays: timeouts, coin toss, ends of periods. */
  skip: new Set(["21", "70", "2", "65", "66", "79", "0"]),
};

/**
 * One game's ESPN plays as rows with the cfbfastR column names scripts/plays-sequence.ts reads
 * (team ids stand in for team names). `names` gives athlete names from the box score.
 */
export function espnRows(g: EspnGame, homeId: number, awayId: number): Row[] {
  const home = String(homeId),
    away = String(awayId);
  const { people } = espnBox(g);
  const rows: Row[] = [];
  const plays = [...g.plays]
    .filter((p) => !T.skip.has(p.type) && p.start)
    .sort((a, b) => Number(a.seq) - Number(b.seq));
  const after = scoresAfter(plays);
  for (const [i, p] of plays.entries()) {
    if (!p.start) continue;
    const role = (type: string) => p.who.filter((w) => w.type === type && w.id).sort((a, b) => a.order - b.order)[0];
    const passer = role("passer"),
      receiver = role("receiver"),
      rusher = role("rusher"),
      sackedBy = role("sackedBy"),
      defender = role("passDefender") ?? interceptorFromText(p, people),
      kicker = role("kicker"),
      forcer = role("forcedBy");
    const kickoff = T.kickoff.has(p.type);
    // The team with the ball: the kicking side's opponent on kickoffs (as cfbfastR), else the
    // team the play starts with.
    const offenseSide = p.sides.find((s) => s.startsWith("offense:"))?.slice(8);
    const offense = (kickoff ? offenseSide : p.start.team) ?? p.team ?? "";
    const mixed = T.mixed.has(p.type);
    const sack = T.sack.has(p.type) || (mixed && !!sackedBy);
    const int = T.interception.has(p.type);
    const textComplete = mixed && /pass complete/i.test(p.text);
    const textIncomplete = mixed && /pass incomplete/i.test(p.text);
    const pass =
      T.passComplete.has(p.type) || T.passIncomplete.has(p.type) || sack || int || (mixed && !!passer);
    const rush = T.rush.has(p.type) || (mixed && !pass && !!rusher);
    const completion = T.passComplete.has(p.type) || textComplete;
    const gainedPoints = Math.max(after[i]![0] - (after[i - 1]?.[0] ?? 0), after[i]![1] - (after[i - 1]?.[1] ?? 0));
    const touchdown = /touchdown/i.test(p.typeText) || (scores(p) && /touchdown/i.test(p.text) && gainedPoints >= 6);
    const offenseIsHome = offense === home;
    const put = (r: Row, cols: [string, string, string], w: typeof passer) => {
      if (!w?.id) return;
      r[cols[0]] = w.id;
      r[cols[1]] = people.get(w.id)?.name ?? "";
      r[cols[2]] = espnPosition(w.pos);
    };
    const r: Row = {
      game_id: Number(g.id),
      period: p.period,
      half: p.period <= 2 ? 1 : p.period <= 4 ? 2 : 3,
      pos_team: offense,
      home,
      away,
      home_team_id: home,
      away_team_id: away,
      pos_team_score: offenseIsHome ? after[i]![0] : after[i]![1],
      def_pos_team_score: offenseIsHome ? after[i]![1] : after[i]![0],
      down: kickoff ? NaN : p.start.down,
      distance: kickoff ? NaN : p.start.distance,
      yards_to_goal: p.start.ytg,
      yards_gained: p.yards,
      play_type: p.typeText,
      rush,
      pass,
      sack,
      int,
      completion,
      pass_attempt: completion || T.passIncomplete.has(p.type) || textIncomplete || int,
      target: pass && !sack && !!receiver,
      pass_td: touchdown && pass && !int && !sack && completion,
      rush_td: touchdown && rush,
      touchdown,
      punt_play: T.punt.has(p.type),
      fg_inds: T.fieldGoal.has(p.type),
      fg_made: p.type === "59",
      kickoff_play: kickoff,
      penalty_no_play: /no play/i.test(p.text),
    };
    put(r, ["completion_player_id", "completion_player", "position_completion"], pass ? passer : undefined);
    put(r, ["reception_player_id", "reception_player", "position_reception"], pass && !sack ? receiver : undefined);
    put(r, ["rush_player_id", "rush_player", "position_rush"], rush ? rusher : undefined);
    put(r, ["field_goal_attempt_player_id", "field_goal_attempt_player", "position_fga"], T.fieldGoal.has(p.type) ? kicker : undefined);
    put(r, ["sack_player_id", "sack_player", "position_sack"], sack ? sackedBy : undefined);
    put(r, ["interception_player_id", "interception_player", "position_interception"], int ? defender : undefined);
    put(r, ["pass_breakup_player_id", "pass_breakup_player", "position_pass_breakup"], T.passIncomplete.has(p.type) ? defender : undefined);
    put(r, ["fumble_forced_player_id", "fumble_forced_player", "position_fumble_forced"], forcer);
    rows.push(r);
  }
  return rows;
}

/**
 * Home and away score after each play. ESPN's running score sometimes changes a play early or
 * late (after plays are edited), so each change is moved to the nearest scoring play: the play
 * itself if it scores, else the next scoring play within three plays, else the previous one.
 */
/** A scoring play: flagged by ESPN, or a touchdown in the text of a play that stands. */
const scores = (p: EspnPlay) => p.scoring || (/touchdown/i.test(p.text) && !/no play/i.test(p.text));

export function scoresAfter(plays: readonly EspnPlay[]): [number, number][] {
  const moved = plays.map(() => [0, 0] as [number, number]);
  let prev: [number, number] = [0, 0];
  for (const [i, p] of plays.entries()) {
    const d: [number, number] = [Math.max(0, p.home - prev[0]), Math.max(0, p.away - prev[1])];
    prev = [Math.max(prev[0], p.home), Math.max(prev[1], p.away)];
    if (!d[0] && !d[1]) continue;
    let at = i;
    if (!scores(p)) {
      const ahead = [1, 2, 3].map((k) => i + k).find((j) => plays[j] && scores(plays[j]));
      const behind = [1, 2, 3].map((k) => i - k).find((j) => j >= 0 && scores(plays[j]!));
      at = ahead ?? behind ?? i;
    }
    moved[at]![0] += d[0];
    moved[at]![1] += d[1];
  }
  const out: [number, number][] = [];
  let run: [number, number] = [0, 0];
  for (const m of moved) out.push((run = [run[0] + m[0], run[1] + m[1]]));
  return out;
}

/** "intercepted by #7 K.Barnes": the defender with that jersey in the box score. */
function interceptorFromText(p: EspnPlay, people: ReadonlyMap<string, { jersey: string; team: number }>) {
  if (!T.interception.has(p.type)) return undefined;
  const jersey = /intercepted by #(\d+)/i.exec(p.text)?.[1];
  const defense = p.sides.find((s) => s.startsWith("defense:"))?.slice(8);
  if (!jersey || !defense) return undefined;
  for (const [id, b] of people)
    if (b.jersey === jersey && String(b.team) === defense) return { id, type: "passDefender", order: 1 };
  return undefined;
}

/** Defensive box-score lines (every FBS and FCS game) and the names and jerseys in the box. */
export function espnBox(g: EspnGame) {
  const people = new Map<string, { name: string; jersey: string; team: number }>();
  const defense: { team: number; id: string; tackles: number; solo: number; tfl: number; hurries: number }[] = [];
  for (const t of g.box) {
    for (const c of t.stats)
      for (const a of c.athletes) {
        if (!a.id) continue;
        if (!people.has(a.id)) people.set(a.id, { name: a.name, jersey: a.jersey, team: Number(t.team) });
        if (c.name !== "defensive") continue;
        const v = (k: string) => Number(a.stats[c.keys.indexOf(k)]) || 0;
        defense.push({
          team: Number(t.team),
          id: a.id,
          tackles: v("totalTackles"),
          solo: v("soloTackles"),
          tfl: v("tacklesForLoss"),
          hurries: v("hurries"),
        });
      }
  }
  return { people, defense };
}
