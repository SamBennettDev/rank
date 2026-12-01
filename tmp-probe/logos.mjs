// Temporary: downloads conference logos (ESPN) for a graphic.
import { mkdirSync, writeFileSync } from "node:fs";
const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" };
const log = [];
for (const c of ["sec", "big_12", "big_ten", "acc", "pac_12", "american", "sun_belt", "mountain_west", "conference_usa", "mid_american", "fbs_independents"])
  for (const v of ["500", "500-dark"]) {
    const url = `https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa_conf/${v}/${c}.png&h=240&w=240`;
    const r = await fetch(url, { headers: UA }).catch((e) => ({ ok: false, status: String(e) }));
    if (r.ok) { writeFileSync(new URL(`conf-${c}${v === "500" ? "" : "-dark"}.png`, OUT), Buffer.from(await r.arrayBuffer())); log.push(`ok ${c} ${v}`); }
    else log.push(`FAIL ${r.status} ${c} ${v}`);
  }
writeFileSync(new URL("log.txt", OUT), log.join("\n") + "\n");
console.log(log.join("\n"));
