// Temporary: downloads FBS team logos (ESPN) for a graphic.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const OUT = new URL("./out/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" };
const ids = readFileSync(new URL("./ids.txt", import.meta.url), "utf8").trim().split(/\s+/);
const log = [];
for (const id of ids) {
  const url = `https://a.espncdn.com/combiner/i?img=/i/teamlogos/ncaa/500/${id}.png&h=160&w=160`;
  const r = await fetch(url, { headers: UA }).catch((e) => ({ ok: false, status: String(e) }));
  if (r.ok) { writeFileSync(new URL(`team-${id}.png`, OUT), Buffer.from(await r.arrayBuffer())); log.push(`ok ${id}`); }
  else log.push(`FAIL ${r.status} ${id}`);
}
writeFileSync(new URL("log.txt", OUT), log.join("\n") + "\n");
