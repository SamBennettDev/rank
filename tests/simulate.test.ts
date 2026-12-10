import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeSeason } from "../src/engine/season";
import { predictedScore, simulate } from "../src/engine/simulate";
import type { Ranking } from "../src/engine/types";

const dir = join(import.meta.dirname, "fixtures/demo");
const read = (f: string) => readFileSync(join(dir, f), "utf8");

describe("simulated games", () => {
  it("give exactly the published prediction for every scheduled game", async () => {
    const out = await computeSeason({ season: "demo", teamsCsv: read("teams.csv"), gamesCsv: read("games.csv"), configJson: read("config.json") });
    let checked = 0;
    for (const f of out.files) {
      const r = JSON.parse(f.json) as Ranking;
      const byId = new Map([...r.teams, ...(r.opponents ?? [])].map((t) => [t.id, t]));
      const scale = r.manifest.springs.qualityScale;
      for (const p of r.predictions) {
        const home = byId.get(p.home)!,
          away = byId.get(p.away)!;
        const s = simulate(home, away, scale, 24)!;
        expect(s.aWin).toBeCloseTo(p.homeProbability, 6);
        expect(s.margin).toBeCloseTo(p.strengthEdge, 6);
        // The same game from the other side; there is no home field.
        const back = simulate(away, home, scale, 24)!;
        expect(back.aWin).toBeCloseTo(1 - p.homeProbability, 6);
        // Higher Quality is always the favourite.
        expect(p.homeProbability >= 0.5).toBe(home.strength! >= away.strength!);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("predicts whole-point scores that never tie and match the margin", () => {
    expect(predictedScore(50, 7.2, true)).toEqual([29, 22]);
    expect(predictedScore(50, -0.3, true)).toEqual([26, 25]);
    expect(predictedScore(20, 40, true)).toEqual([40, 0]);
    expect(predictedScore(44, -10, false)).toEqual([17, 27]);
  });
});
