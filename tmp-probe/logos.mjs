// Temporary: downloads team logos (ESPN) and bowl logos (Wikipedia page images) for a graphic.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const log = [];
const say = (s) => { console.log(s); log.push(s); writeFileSync(new URL("log.txt", OUT), log.join("\n") + "\n"); };
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" };
const WIKI_UA = { "User-Agent": "rank-graphic-probe/1.0 (GitHub Actions)" };
async function save(url, name, headers = UA) {
  const r = await fetch(url, { headers }).catch((e) => ({ ok: false, status: String(e) }));
  if (!r.ok) { say(`FAIL ${r.status} ${url}`); return false; }
  writeFileSync(new URL(name, OUT), Buffer.from(await r.arrayBuffer()));
  say(`ok ${name}`);
  return true;
}
const ids = readFileSync(new URL("./ids.txt", import.meta.url), "utf8").trim().split(/\s+/);
for (const id of ids) {
  await save(`https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa/500/${id}.png&h=200&w=200`, `team-${id}.png`);
  await save(`https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa/500-dark/${id}.png&h=200&w=200`, `team-${id}-dark.png`);
}
const BOWLS = ["Fiesta_Bowl", "Cotton_Bowl_Classic", "Peach_Bowl", "Rose_Bowl_Game", "Orange_Bowl", "Sugar_Bowl", "College_Football_Playoff_National_Championship", "College_Football_Playoff"];
for (const b of BOWLS) {
  const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${b}`, { headers: WIKI_UA });
  if (!r.ok) { say(`FAIL summary ${b} ${r.status}`); continue; }
  const j = await r.json();
  const src = j.originalimage?.source ?? j.thumbnail?.source;
  say(`${b}: ${src}`);
  if (src) await save(src, `bowl-${b}${src.match(/\.(svg|png|jpg|jpeg)$/i)?.[0].toLowerCase() ?? ".img"}`, WIKI_UA);
  // A PNG rendering too, in case the SVG uses features Chromium draws differently.
  if (src?.endsWith(".svg") && j.thumbnail?.source) await save(j.thumbnail.source.replace(/\/\d+px-/, "/600px-"), `bowl-${b}-600.png`, WIKI_UA);
}
say("done");
