/**
 * Head-to-head simulation for any two teams (the site's Compare tool).
 *
 * The win chance and the margin come straight from the two teams' published spring strengths
 * (qualityMatchup: Quality's own logistic, no home field), the same formula as the published
 * predictions, so a simulated game between two teams that really meet gives exactly the published
 * odds. The point total comes from the play-by-play
 * unit ratings: each side scores the season's average points per team, plus its offense, minus
 * the other side's defense (both in points per game better than average). The two scores are
 * then set so they differ by the model's margin.
 */
import { qualityMatchup } from "./model";
import type { RatedGame } from "./rating";
import type { Edge } from "./types";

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

/** Average points one team scores in a game, over the snapshot's counted games. */
export function averagePoints(edges: readonly Edge[]): number {
  const points = edges.reduce((s, e) => s + e.winnerPoints + e.loserPoints, 0);
  return edges.length ? points / (2 * edges.length) : 24;
}

export interface SimTeam {
  /** Published spring strength (null: no counted games). */
  strength: number | null;
  offense?: number | null;
  defense?: number | null;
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
  a: SimTeam,
  b: SimTeam,
  qualityScale: number,
  basePoints: number,
): Simulation | null {
  if (a === b || a.strength === null || b.strength === null) return null;
  const { homeProbability: aWin, strengthEdge: margin } = qualityMatchup(a.strength, b.strength, qualityScale);
  const off = (t: SimTeam) => t.offense ?? 0,
    def = (t: SimTeam) => t.defense ?? 0;
  const total = basePoints + off(a) - def(b) + (basePoints + off(b) - def(a));
  const [aPoints, bPoints] = predictedScore(total, margin, aWin >= 0.5);
  return { aWin, margin, aPoints, bPoints };
}
