/**
 * Head-to-head simulation for any two teams (the site's Compare tool).
 *
 * The win chance and the margin come from the same matchup model the published predictions use
 * (rateTeams / predictMatchup over the snapshot's games), so a simulated game between two teams
 * that really meet gives exactly the published odds. The point total comes from the play-by-play
 * unit ratings: each side scores the season's average points per team, plus its offense, minus
 * the other side's defense (both in points per game better than average). The two scores are
 * then set so they differ by the model's margin.
 */
import { buildEdges } from "./graph";
import { makeMatchupContext } from "./matchup";
import { predictMatchup, rateTeams } from "./model";
import type { RatedGame } from "./rating";
import type { Edge, Game, SeasonConfig, SnapshotSpec, Team } from "./types";

/** Edges as rated games, from the home team's side. */
export function ratedGames(edges: readonly Edge[], index: ReadonlyMap<number, number>): RatedGame[] {
  return edges.map((e) => {
    const home = e.winnerIsHome ? e.winner : e.loser;
    const away = e.winnerIsHome ? e.loser : e.winner;
    const diff = e.winnerPoints - e.loserPoints;
    return {
      home: index.get(home)!,
      away: index.get(away)!,
      margin: e.winnerIsHome ? diff : -diff,
      neutral: e.neutralSite,
    };
  });
}

/** The snapshot's matchup model, fitted exactly as scripts/compute.ts fits it. */
export function snapshotMatchups(
  allTeams: readonly Team[],
  games: readonly Game[],
  snap: SnapshotSpec,
  config: SeasonConfig,
) {
  const classes = new Set([...config.classifications, ...(config.opponentClassifications ?? [])]);
  const teams = allTeams.filter((t) => classes.has(t.classification)).sort((a, b) => a.id - b.id);
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const { edges } = buildEdges(games, teams, snap);
  const model = rateTeams(teams.length, ratedGames(edges, index), config, makeMatchupContext(teams, config));
  const points = edges.reduce((s, e) => s + e.winnerPoints + e.loserPoints, 0);
  /** Average points one team scores in a game this season. */
  const basePoints = edges.length ? points / (2 * edges.length) : 24;
  return { teams, index, model, basePoints };
}

export type Site = "neutral" | "a" | "b";
export interface Units {
  offense: number | null;
  defense: number | null;
}
export interface Simulation {
  /** Chance that A wins, 0–1. */
  aWin: number;
  /** Expected margin, A minus B, in points. */
  margin: number;
  /** Predicted whole-point score (never a tie). */
  aPoints: number;
  bPoints: number;
}

/** Whole-point score with the given total and margin (A minus B); never a tie, never negative. */
export function predictedScore(total: number, margin: number, aFavoured: boolean): [number, number] {
  let m = Math.round(margin);
  if (m === 0) m = aFavoured ? 1 : -1;
  const t = Math.max(Math.round(total), Math.abs(m));
  let a = Math.round((t + m) / 2);
  let b = a - m;
  if (b < 0) [a, b] = [a - b, 0];
  if (a < 0) [a, b] = [0, b - a];
  return [a, b];
}

export function simulate(
  mm: ReturnType<typeof snapshotMatchups>,
  config: SeasonConfig,
  aId: number,
  bId: number,
  site: Site,
  units: { a?: Units; b?: Units } = {},
): Simulation | null {
  const a = mm.index.get(aId),
    b = mm.index.get(bId);
  if (a === undefined || b === undefined || a === b) return null;
  if (mm.model.heights[a] === null || mm.model.heights[b] === null) return null;
  // predictMatchup is from the home side; on a neutral field A stands in as "home".
  const bHome = site === "b";
  const p = bHome
    ? predictMatchup(mm.model, b, a, false, config)
    : predictMatchup(mm.model, a, b, site === "neutral", config);
  const aWin = bHome ? 1 - p.homeProbability : p.homeProbability;
  const margin = bHome ? -p.strengthEdge : p.strengthEdge;
  const base = mm.basePoints;
  const off = (u?: Units) => u?.offense ?? 0,
    def = (u?: Units) => u?.defense ?? 0;
  const total =
    base + off(units.a) - def(units.b) + (base + off(units.b) - def(units.a));
  const [aPoints, bPoints] = predictedScore(total, margin, aWin >= 0.5);
  return { aWin, margin, aPoints, bPoints };
}
