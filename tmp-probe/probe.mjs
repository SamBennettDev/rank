// Temporary research probe, run from GitHub Actions by .github/workflows/data-probe.yml (the dev
// sandbox cannot reach sports data hosts). For each candidate source: can Actions reach it, are
// the 12 late Saturday (Nov 28) games that the sportsdataverse schedule still lacks final there,
// and does it have play-by-play with down/distance/yard line and player ids?
// Writes a log and raw samples to tmp-probe/out/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const log = [];
const say = (s) => {
  console.log(s);
  log.push(s);
  writeFileSync(new URL("log.txt", OUT), log.join("\n") + "\n");
};
const save = (name, v) =>
  writeFileSync(new URL(name, OUT), (typeof v === "string" ? v : JSON.stringify(v, null, 1)).slice(0, 400_000));
process.on("unhandledRejection", (e) => {
  say(`FATAL ${e?.stack ?? e}`);
  process.exit(1);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
say(`probe start ${new Date().toISOString()}`);

const missing = readFileSync(new URL("./missing.csv", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((l) => {
    const [id, homeId, home, awayId, away] = l.split(",");
    return { id, homeId, home, awayId, away };
  });

const BROWSER =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function get(url, headers = {}) {
  const t = Date.now();
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": BROWSER, Accept: "application/json, text/plain, */*", ...headers },
      signal: AbortSignal.timeout(25_000),
    });
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: r.status, ms: Date.now() - t, text, json, lastModified: r.headers.get("last-modified") };
  } catch (e) {
    return { status: String(e?.cause?.code ?? e?.name ?? e), ms: Date.now() - t, text: "", json: null };
  }
}
const short = (r) => `HTTP ${r.status} in ${r.ms} ms, ${r.text.length} bytes`;
const results = {};
const note = (src, k, v) => ((results[src] ??= {})[k] = v);

// Text search used for sources whose format is not known in advance: does each missing game
// appear with what look like two scores near the names?
function textCoverage(src, text) {
  let found = 0;
  const hits = [];
  for (const g of missing) {
    const a = text.indexOf(g.home), b = text.indexOf(g.away);
    if (a >= 0 && b >= 0 && Math.abs(a - b) < 3000) {
      found++;
      const lo = Math.max(0, Math.min(a, b) - 200);
      hits.push(`${g.away} @ ${g.home}: …${text.slice(lo, lo + 600).replace(/\s+/g, " ")}…`);
    }
  }
  note(src, "missingGamesMentioned", `${found}/${missing.length}`);
  save(`${src}_hits.txt`, hits.join("\n\n"));
  say(`  ${src}: ${found}/${missing.length} missing games mentioned (context in ${src}_hits.txt)`);
}

// ---------------------------------------------------------------- ESPN (many hosts) ----------
say("\n== ESPN ==");
const ESPN = {
  "site.api scoreboard FBS": "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=20261128&groups=80&limit=300",
  "site.api scoreboard FCS": "https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=20261128&groups=81&limit=300",
  "site.web.api scoreboard": "https://site.web.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=20261128&groups=80&limit=300",
  "site.api summary": "https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=401856757",
  "site.web.api summary": "https://site.web.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=401856757",
  "cdn.espn.com scoreboard": "https://cdn.espn.com/core/college-football/scoreboard?xhr=1&dates=20261128&groups=80",
  "cdn.espn.com playbyplay": "https://cdn.espn.com/core/college-football/playbyplay?xhr=1&gameId=401856757",
  "core.api event": "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/401856757",
  "core.api plays": "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/events/401856757/competitions/401856757/plays?limit=400",
  "core.api week events": "https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/2026/types/2/weeks/13/events?groups=81&limit=300",
  "now.core.api": "https://now.core.api.espn.com/v1/sports/news?sport=football&league=college-football&limit=1",
  "www.espn.com game page": "https://www.espn.com/college-football/game/_/gameId/401856757",
};
for (const [label, url] of Object.entries(ESPN)) {
  for (const ua of ["browser", "plain"]) {
    const r = await get(url, ua === "plain" ? { "User-Agent": "rank-data-fetch" } : {});
    say(`  ${label} (${ua} UA): ${short(r)}`);
    note("espn", `${label} ${ua}`, r.status);
    if (r.status === 200) {
      save(`espn_${label.replace(/\W+/g, "_")}.json`, r.text);
      break;
    }
    await sleep(300);
  }
}

// ---------------------------------------------------------------- ncaa.com ---------------------
say("\n== ncaa.com (sdataprod GraphQL) ==");
const GQL = "https://sdataprod.ncaa.com/";
const q = (hash, vars) =>
  `${GQL}?extensions=${encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: hash } }))}&variables=${encodeURIComponent(JSON.stringify(vars))}`;
const SCOREBOARD = "7287cda610a9326931931080cb3a604828febe6fe3c9016a7e4a36db99efdb7c";
const PBP_FB = "47928f2cabc7a164f0de0ed535a623bdf5a852cce7c30d6a6972a38609ba46a2";
const BOX_FB = "babb939def47c602a6e81af7aa3f6b35197fb1f1b1a2f2b081f3a3e4924be82e";
const ncaaContests = [];
for (const [div, code] of [["fbs", 11], ["fcs", 12]]) {
  const r = await get(q(SCOREBOARD, { sportCode: "MFB", division: code, seasonYear: 2026, week: 13 }));
  const contests = r.json?.data?.contests ?? [];
  say(`  scoreboard ${div} week 13: ${short(r)}, ${contests.length} contests`);
  ncaaContests.push(...contests);
  if (div === "fbs") save("ncaa_scoreboard_fbs_w13.json", r.json ?? r.text);
  await sleep(300);
}
textCoverage("ncaa", JSON.stringify(ncaaContests));
const bama = ncaaContests.find((c) => /Alabama/.test(JSON.stringify(c.teams ?? c)) && /Auburn/.test(JSON.stringify(c.teams ?? c)));
if (bama) {
  const id = String(bama.contestId ?? bama.id);
  say(`  Alabama-Auburn contest ${id}: ${JSON.stringify(bama).slice(0, 600)}`);
  const p = await get(q(PBP_FB, { contestId: id, staticTestEnv: null }));
  const plays = (p.json?.data?.playbyplay?.periods ?? []).reduce((a, x) => a + (x.playbyplayStats?.length ?? 0), 0);
  say(`  play-by-play: ${short(p)}, ${plays} play groups`);
  save("ncaa_pbp_bama.json", p.json ?? p.text);
  const b = await get(q(BOX_FB, { contestId: id, staticTestEnv: null }));
  say(`  box score: ${short(b)}`);
  save("ncaa_box_bama.json", b.json ?? b.text);
}
const legacy = await get("https://data.ncaa.com/casablanca/scoreboard/football/fbs/2026/13/scoreboard.json");
say(`  legacy casablanca scoreboard: ${short(legacy)}`);
if (legacy.status === 200) textCoverage("ncaa_casablanca", legacy.text);
const henry = await get("https://ncaa-api.henrygd.me/scoreboard/football/fbs/2026/13/all-conf");
say(`  henrygd ncaa-api (public instance) FBS: ${short(henry)}`);
if (henry.status === 200) {
  save("henrygd_fbs.json", henry.text);
  textCoverage("henrygd", henry.text);
}

// ---------------------------------------------------------------- CFBD -------------------------
say("\n== CollegeFootballData (repository key) ==");
const KEY = process.env.CFBD_API_KEY;
const cf = (path) =>
  get(`https://api.collegefootballdata.com${path}`, { Authorization: `Bearer ${KEY}`, Accept: "application/json" });
if (!KEY) say("  no CFBD_API_KEY secret in this run");
else {
  const info = await cf("/info");
  say(`  /info: ${short(info)} ${info.text.slice(0, 300)}`);
  const games = [];
  for (const cls of ["fbs", "fcs"]) {
    const r = await cf(`/games?year=2026&week=13&classification=${cls}`);
    const arr = Array.isArray(r.json) ? r.json : [];
    games.push(...arr);
    say(`  /games week 13 ${cls}: ${short(r)}, ${arr.length} games, ${arr.filter((g) => g.completed).length} completed`);
  }
  const byId = new Map(games.map((g) => [String(g.id), g]));
  let have = 0;
  for (const g of missing) {
    const x = byId.get(g.id);
    if (x?.completed) have++;
    say(`    ${g.away} @ ${g.home}: ${x ? `${x.completed ? "final" : "not final"} ${x.awayPoints ?? x.away_points}-${x.homePoints ?? x.home_points}` : "not listed"}`);
  }
  note("cfbd", "missingFinal", `${have}/${missing.length}`);
  save("cfbd_games_sample.json", games.slice(0, 2));
  const sb = await cf("/scoreboard?classification=fbs");
  say(`  /scoreboard fbs: ${short(sb)}`);
  save("cfbd_scoreboard.json", sb.json ?? sb.text);
  const plays = await cf("/plays?year=2026&week=13&team=Alabama");
  const parr = Array.isArray(plays.json) ? plays.json : [];
  say(`  /plays Alabama week 13: ${short(plays)}, ${parr.length} plays`);
  save("cfbd_plays_bama.json", parr.slice(0, 5));
  const ps = await cf("/plays/stats?gameId=401856757");
  const sarr = Array.isArray(ps.json) ? ps.json : [];
  say(`  /plays/stats Alabama-Auburn: ${short(ps)}, ${sarr.length} rows`);
  save("cfbd_playstats_bama.json", sarr.slice(0, 8));
  const after = await cf("/info");
  say(`  /info after: ${after.text.slice(0, 300)}`);
}

// ---------------------------------------------------------------- Others ----------------------
say("\n== Others ==");
const OTHERS = {
  yahoo: "https://api-secure.sports.yahoo.com/v1/editorial/s/scoreboard?leagues=ncaaf&date=2026-11-28",
  fox: "https://api.foxsports.com/bifrost/v1/cfb/scoreboard/segment/2026-13-1?apikey=jE7yBJVRNAwdDesMgTzTXUUSx1It41Fq",
  cbs: "https://www.cbssports.com/college-football/scoreboard/FBS/2026/regular/13/",
  massey: "https://masseyratings.com/scores.php?s=cfb2026&sub=11604&all=1&mode=2&format=0",
  sportsref: "https://www.sports-reference.com/cfb/years/2026-schedule.html",
  thesportsdb: "https://www.thesportsdb.com/api/v1/json/3/eventsday.php?d=2026-11-28&l=4479",
};
for (const [label, url] of Object.entries(OTHERS)) {
  const r = await get(url);
  say(`  ${label}: ${short(r)}${r.lastModified ? `, last-modified ${r.lastModified}` : ""}`);
  note(label, "status", r.status);
  if (r.status === 200) {
    save(`${label}.txt`, r.text);
    textCoverage(label, r.text);
  }
  await sleep(300);
}

// The sportsdataverse files the site uses now, for comparison.
say("\n== sportsdataverse (current source) ==");
for (const f of ["cfb_schedules/cfb_schedules_2026.parquet", "cfbfastR_cfb_pbp/play_by_play_2026.parquet", "espn_cfb_schedules/espn_cfb_schedules_2026.parquet"]) {
  const r = await fetch(`https://github.com/sportsdataverse/sportsdataverse-data/releases/download/${f}`, { method: "HEAD" }).catch((e) => ({ status: String(e), headers: new Headers() }));
  say(`  ${f}: HTTP ${r.status}, last-modified ${r.headers.get("last-modified")}`);
}

save("summary.json", results);
say(`\nprobe done ${new Date().toISOString()}`);
