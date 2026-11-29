// Temporary: saves compact ESPN samples (core plays, summary box scores, every scoreboard of the
// season, the position list) to tmp-probe/out/ so the ESPN parser can be built offline.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const OUT = new URL("./out/", import.meta.url);
mkdirSync(new URL("./games/", OUT), { recursive: true });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function json(url) {
  for (let i = 1; ; i++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(30000) }).catch((e) => ({ ok: false, status: String(e) }));
    if (r.ok) return r.json();
    if (i >= 4) throw new Error(`${r.status} ${url}`);
    await sleep(1500 * i);
  }
}
const idOf = (ref) => (ref ? /\/(\d+)(?:\?|$)/.exec(ref.$ref ?? ref)?.[1] : undefined);
const log = [];
const say = (s) => { console.log(s); log.push(s); writeFileSync(new URL("log.txt", OUT), log.join("\n") + "\n"); };

const CORE = "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football";
const SITE = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";

// Positions: id -> abbreviation.
const pos = {};
const plist = await json(`${CORE}/positions?limit=300`);
for (const it of plist.items) {
  const p = await json(it.$ref.replace("http://", "https://"));
  pos[p.id] = { abbreviation: p.abbreviation, name: p.name, parent: idOf(p.parent) ?? null };
  await sleep(50);
}
writeFileSync(new URL("positions.json", OUT), JSON.stringify(pos, null, 1));
say(`positions: ${Object.keys(pos).length}`);

// Every scoreboard of the season (compact).
const boards = [];
for (const [type, weeks] of [[2, 16], [3, 1]])
  for (let w = 1; w <= weeks; w++)
    for (const g of [80, 81]) {
      const d = await json(`${SITE}/scoreboard?groups=${g}&seasontype=${type}&week=${w}&year=2026&limit=500`);
      for (const e of d.events ?? []) {
        const c = e.competitions[0];
        boards.push({
          q: `${g}/${type}/${w}`, id: e.id, date: e.date, week: e.week?.number, seasonType: e.season?.type, slug: e.season?.slug,
          status: e.status?.type?.name, completed: e.status?.type?.completed, neutral: c.neutralSite, conf: c.conferenceCompetition,
          teams: c.competitors.map((t) => ({ id: t.id, homeAway: t.homeAway, score: t.score, location: t.team?.location, short: t.team?.shortDisplayName, winner: t.winner })),
        });
      }
      await sleep(150);
    }
writeFileSync(new URL("scoreboards.json", OUT), JSON.stringify(boards));
say(`scoreboard rows: ${boards.length}, distinct games ${new Set(boards.map((b) => b.id)).size}`);

// Plays and box scores for the sample games.
const ids = readFileSync(new URL("./games.txt", import.meta.url), "utf8").trim().split("\n");
for (const id of ids) {
  const items = [];
  for (let page = 1; ; page++) {
    const d = await json(`${CORE}/events/${id}/competitions/${id}/plays?limit=300&page=${page}`);
    items.push(...d.items);
    if (page >= (d.pageCount ?? 1)) break;
  }
  const plays = items.map((p) => ({
    id: p.id, seq: p.sequenceNumber, type: p.type?.id, typeText: p.type?.text, text: p.text,
    period: p.period?.number, clock: p.clock?.value, home: p.homeScore, away: p.awayScore,
    scoring: p.scoringPlay, scoreValue: p.scoreValue, team: idOf(p.team), yards: p.statYardage,
    penalty: p.isPenalty, turnover: p.isTurnover, drive: idOf(p.drive),
    start: p.start && { down: p.start.down, distance: p.start.distance, ytg: p.start.yardsToEndzone, yardLine: p.start.yardLine, team: idOf(p.start.team) },
    end: p.end && { down: p.end.down, distance: p.end.distance, ytg: p.end.yardsToEndzone, yardLine: p.end.yardLine, team: idOf(p.end.team) },
    who: (p.participants ?? []).map((x) => ({ id: idOf(x.athlete), type: x.type, order: x.order, pos: idOf(x.position), team: /competitors\/(\d+)/.exec(x.statistics?.$ref ?? "")?.[1] })),
    sides: (p.teamParticipants ?? []).map((t) => `${t.type}:${t.id}`),
  }));
  const s = await json(`${SITE}/summary?event=${id}`);
  const box = (s.boxscore?.players ?? []).map((t) => ({
    team: t.team?.id,
    stats: (t.statistics ?? []).map((c) => ({ name: c.name, keys: c.keys, athletes: (c.athletes ?? []).map((a) => ({ id: a.athlete?.id, name: a.athlete?.displayName, jersey: a.athlete?.jersey, pos: a.athlete?.position?.abbreviation, stats: a.stats })) })),
  }));
  const header = s.header?.competitions?.[0];
  writeFileSync(new URL(`games/${id}.json`, OUT), JSON.stringify({ id, status: header?.status?.type?.name, competitors: header?.competitors?.map((c) => ({ id: c.id, homeAway: c.homeAway, score: c.score })), plays, box }));
  say(`${id}: ${plays.length} plays, ${box.length} box teams`);
  await sleep(150);
}
say("done");
