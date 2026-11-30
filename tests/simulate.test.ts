import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig, parseGames, parseTeams } from "../src/engine/data";
import { computeSeason } from "../src/engine/season";
import { predictedScore, simulate, snapshotMatchups } from "../src/engine/simulate";
import type { Ranking } from "../src/engine/types";

const dir = join(import.meta.dirname, "fixtures/demo");
const read = (f: string) => readFileSync(join(dir, f), "utf8");

describe("simulated games", () => {
  it("give exactly the published prediction for every scheduled game", async () => {
    const out = await computeSeason({ season: "demo", teamsCsv: read("teams.csv"), gamesCsv: read("games.csv"), configJson: read("config.json") });
    const config = parseConfig(read("config.json"));
    let checked = 0;
    for (const f of out.files) {
      const r = JSON.parse(f.json) as Ranking;
      const mm = snapshotMatchups(parseTeams(read("teams.csv")), parseGames(read("games.csv")), r.snapshot, config);
      for (const p of r.predictions) {
        const s = simulate(mm, config, p.home, p.away, p.neutralSite ? "neutral" : "a")!;
        expect(s.aWin).toBeCloseTo(p.homeProbability, 6);
        expect(s.margin).toBeCloseTo(p.strengthEdge, 6);
        // The same game from the other side.
        const back = simulate(mm, config, p.away, p.home, p.neutralSite ? "neutral" : "b")!;
        expect(back.aWin).toBeCloseTo(1 - p.homeProbability, 6);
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
