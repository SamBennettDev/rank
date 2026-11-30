import { choleskyFactor, choleskySolve, inverseFactor } from "./linalg";
import { expFixed } from "./probability";
import type { SpringSettings } from "./types";

export type { SpringSettings };

/** One game: a spring from the loser up to the winner. */
export interface Spring {
  winner: number;
  loser: number;
  /** Winner's points minus loser's points (always > 0). */
  margin: number;
}

/** Points a 1-point win is worth: the scale of the springs' gaps. */
export const WIN_POINTS = 100;

/** The top of the 0–100 quality scale. */
export const QUALITY_POINTS = 100;

/**
 * How far above its loser a spring wants the winner, in points:
 * WIN_POINTS × margin^0.75, computed as √margin × √√margin so it uses only √.
 * A 1-point win is worth 100, 2 points 168.2, 3 points 228.0, 7 points 430.4,
 * 14 points 723.8, 28 points 1217.2: each extra point counts a little less.
 */
export function marginGap(margin: number) {
  if (!Number.isInteger(margin) || margin < 1)
    throw new Error("margin must be a positive whole number");
  const root = Math.sqrt(margin);
  return WIN_POINTS * root * Math.sqrt(root);
}

/** Chance a team at this strength beats an average (height 0) team. */
export const quality = (strength: number, scale: number) => {
  const e = expFixed(-Math.abs(strength) * scale);
  return strength >= 0 ? 1 / (1 + e) : e / (1 + e);
};

/** A team's quality points: QUALITY_POINTS × its chance of beating an average team (0–100). */
export const qualityPoints = (q: number) => QUALITY_POINTS * q;

/**
 * Benchmarks within a team's division: the résumé's (the average strength of its 25 strongest
 * teams) and the schedule's (its average team).
 */
export const RESUME_BENCHMARK = { label: "Top-25 team", top: 25 } as const;
export const SCHEDULE_BENCHMARK = { label: "Average team", top: 0 } as const;
export const BENCHMARKS = [RESUME_BENCHMARK, SCHEDULE_BENCHMARK] as const;

/** Benchmark strengths among the member teams (strongest first, summed in that order), in BENCHMARKS order. */
export function benchmarkStrengths(strength: ArrayLike<number>, members: ArrayLike<boolean>): number[] {
  const order = Array.from(strength, (s, i) => ({ s, i }))
    .filter((x) => members[x.i])
    .sort((a, b) => b.s - a.s || a.i - b.i);
  return BENCHMARKS.map(({ top }) => {
    if (order.length === 0) return 0;
    const k = top === 0 ? order.length : Math.min(top, order.length);
    let sum = 0;
    for (let j = 0; j < k; j++) sum += order[j]!.s;
    return sum / k;
  });
}

/**
 * How likely a team of strength `bench` would be to do worse than this record against this
 * schedule, half-counting an equal record: 100 × (P(fewer wins) + ½ P(as many)).
 * Each game's chance comes from the calibrated quality logistic; the benchmark's distribution
 * of wins is built game by game (Poisson-binomial), with only + − × /.
 */
export function strengthOfRecord(
  games: readonly { opponent: number; won: boolean }[],
  bench: number,
  strength: ArrayLike<number>,
  scale: number,
  /** Each game's opponent strength, if not `strength[opponent]` (leave-one-out ratings). */
  opponentStrength?: readonly number[],
): { score: number; expectedWins: number; wins: number; worse: number; same: number } {
  let dist = [1],
    expectedWins = 0,
    wins = 0;
  for (const [j, g] of games.entries()) {
    const p = quality(bench - (opponentStrength ? opponentStrength[j]! : strength[g.opponent]!), scale);
    expectedWins += p;
    if (g.won) wins++;
    const next = new Array<number>(dist.length + 1).fill(0);
    for (let k = 0; k < dist.length; k++) {
      next[k]! += dist[k]! * (1 - p);
      next[k + 1]! += dist[k]! * p;
    }
    dist = next;
  }
  let below = 0;
  for (let k = 0; k < wins; k++) below += dist[k]!;
  return { score: QUALITY_POINTS * (below + dist[wins]! / 2), expectedWins, wins, worse: below, same: dist[wins]! };
}

/**
 * Heights that minimise
 *
 *   ½ Σ_games (h[winner] − h[loser] − gap)²  +  ½ shrink · Σ_teams h²
 *
 * One symmetric positive-definite system, solved by Cholesky with + − × / and sqrt
 * in a fixed order. Each team's height is the average of what its games say
 * (opponent + gap after a win, opponent − gap after a loss), with `shrink` games'
 * weight on 0.
 */
export function springSystem(
  n: number,
  springs: readonly Spring[],
  gaps: readonly number[],
  shrink: number,
): { matrix: Float64Array; rhs: Float64Array } {
  if (!(shrink > 0)) throw new Error("spring shrink must be > 0");
  const matrix = new Float64Array(n * n),
    rhs = new Float64Array(n);
  springs.forEach(({ winner: w, loser: l }, e) => {
    matrix[w * n + w]! += 1;
    matrix[l * n + l]! += 1;
    matrix[w * n + l]! -= 1;
    matrix[l * n + w]! -= 1;
    const g = gaps[e]!;
    if (!Number.isFinite(g)) throw new Error("spring gap must be finite");
    rhs[w]! += g;
    rhs[l]! -= g;
  });
  for (let i = 0; i < n; i++) matrix[i * n + i]! += shrink;
  return { matrix, rhs };
}

export function solveSprings(
  n: number,
  springs: readonly Spring[],
  gaps: readonly number[],
  shrink: number,
): Float64Array {
  const { matrix, rhs } = springSystem(n, springs, gaps, shrink);
  return choleskySolve(matrix, rhs, n);
}

/**
 * Margin SpringRank: every game wants its winner `marginGap(margin)` points above its
 * loser, every spring equally strong, so one solve gives every team's strength.
 */
export function solveStrength(
  n: number,
  springs: readonly Spring[],
  settings: SpringSettings,
) {
  const gaps = springs.map((s) => marginGap(s.margin));
  return solveSprings(n, springs, gaps, settings.strengthShrink);
}

/**
 * Leave-one-out opponents: for each team, its opponents' strengths with that team's own games
 * left out of the solve, so its margins cannot move the ratings its record is judged against
 * (a blowout would otherwise drag the beaten opponent down and lower the winner's own résumé).
 * An opponent with no other game keeps its full strength.
 *
 * Removing team i's k springs is a rank-k change to the system matrix A, so with G = A⁻¹
 * (Woodbury): s' = s + Y z, Y = G U, z = −g + (I − Uᵀ Y)⁻¹ (Uᵀ s − Uᵀ Y g), where U's columns
 * are e_winner − e_loser of i's springs and g their gaps. Each team costs one k×k Cholesky solve.
 * Returns, per team, the opponent strengths in the order of its springs.
 */
export function leaveOneOutOpponents(
  n: number,
  springs: readonly Spring[],
  strength: ArrayLike<number>,
  settings: SpringSettings,
  /** Called with each team's whole strength vector without its games (s + Y z). */
  onTeam?: (team: number, without: Float64Array) => void,
): number[][] {
  const gaps = springs.map((s) => marginGap(s.margin));
  const { matrix } = springSystem(n, springs, gaps, settings.strengthShrink);
  // G = A⁻¹ = L⁻ᵀ L⁻¹ (symmetric; both triangles filled), summed in a fixed order.
  const linv = inverseFactor(choleskyFactor(matrix, n), n);
  const G = new Float64Array(n * n);
  for (let r = 0; r < n; r++)
    for (let c = 0; c <= r; c++) {
      let sum = 0;
      for (let k = r; k < n; k++) sum += linv[k * n + r]! * linv[k * n + c]!;
      G[r * n + c] = sum;
      G[c * n + r] = sum;
    }
  const incident: number[][] = Array.from({ length: n }, () => []);
  const degree = new Int32Array(n);
  springs.forEach((s, e) => {
    incident[s.winner]!.push(e);
    incident[s.loser]!.push(e);
    degree[s.winner]!++;
    degree[s.loser]!++;
  });
  return incident.map((E, i) => {
    const k = E.length;
    if (!k) return [];
    const W = E.map((e) => springs[e]!.winner),
      Lo = E.map((e) => springs[e]!.loser),
      g = E.map((e) => gaps[e]!);
    // Y's entry for row r and spring c: G[r][w_c] − G[r][l_c].
    const y = (r: number, c: number) => G[r * n + W[c]!]! - G[r * n + Lo[c]!]!;
    const M = new Float64Array(k * k),
      rhs = new Float64Array(k);
    for (let a = 0; a < k; a++) {
      let cg = 0;
      for (let c = 0; c < k; c++) {
        const C = y(W[a]!, c) - y(Lo[a]!, c);
        M[a * k + c] = (a === c ? 1 : 0) - C;
        cg += C * g[c]!;
      }
      rhs[a] = strength[W[a]!]! - strength[Lo[a]!]! - cg;
    }
    const zPart = choleskySolve(M, rhs, k);
    const z = Array.from(zPart, (v, c) => v - g[c]!);
    if (onTeam) {
      const without = new Float64Array(n);
      for (let r = 0; r < n; r++) {
        let v = strength[r]!;
        for (let c = 0; c < k; c++) v += y(r, c) * z[c]!;
        without[r] = v;
      }
      onTeam(i, without);
    }
    return E.map((_, a) => {
      const o = W[a] === i ? Lo[a]! : W[a]!;
      let shared = 0;
      for (const f of E) if (springs[f]!.winner === o || springs[f]!.loser === o) shared++;
      if (degree[o]! <= shared) return strength[o]!;
      let v = strength[o]!;
      for (let c = 0; c < k; c++) v += y(o, c) * z[c]!;
      return v;
    });
  });
}

/**
 * The ranking and its two companions. Quality (0–100 points) comes from one margin
 * SpringRank. Résumé is strength of record against the top-25 team of the team's own division
 * (`group[i]`, 0, 1, …; −1 or omitted: benchmarks from every team that played), see
 * `strengthOfRecord`; schedule is how many of its games its division's average team would be
 * expected to win (fewer means harder), and scheduleShare that number per game played. Both
 * judge a team's games by its opponents rated without that team's games (`opponents`, per team
 * in spring order; see `leaveOneOutOpponents`), against benchmarks from the same ratings with
 * the team itself left out (`ownBenchmarks`; `benchmarks` are the division's, from every game).
 */
export function rankByQuality(
  n: number,
  springs: readonly Spring[],
  settings: SpringSettings,
  group?: ArrayLike<number>,
) {
  const strength = solveStrength(n, springs, settings);
  const q = Array.from(strength, (s) =>
    qualityPoints(quality(s, settings.qualityScale)),
  );
  const games = new Float64Array(n);
  const schedules: { opponent: number; won: boolean }[][] = Array.from({ length: n }, () => []);
  springs.forEach((s) => {
    games[s.winner]!++;
    games[s.loser]!++;
    schedules[s.winner]!.push({ opponent: s.loser, won: true });
    schedules[s.loser]!.push({ opponent: s.winner, won: false });
  });
  const groupOf = (i: number) => (group ? group[i]! : -1);
  const groups = [...new Set(Array.from({ length: n }, (_, i) => groupOf(i)))].sort((a, b) => a - b);
  const benchmarks = new Map<number, number[]>(
    groups.map((gr) => [
      gr,
      benchmarkStrengths(strength, Array.from(games, (count, i) => count > 0 && (gr < 0 || groupOf(i) === gr))),
    ]),
  );
  // Every team's record is judged against its opponents rated without its own games, and
  // against benchmarks built from those same ratings (the team itself left out), so nothing
  // about its own scores beyond wins and losses reaches its résumé or schedule.
  const own = Array.from({ length: n }, () => [0, 0]);
  const opponents = leaveOneOutOpponents(n, springs, strength, settings, (i, without) => {
    own[i] = benchmarkStrengths(without, Array.from(games, (count, j) => j !== i && count > 0 && (groupOf(i) < 0 || groupOf(j) === groupOf(i))));
  });
  const sor = (i: number, k: 0 | 1) =>
    strengthOfRecord(schedules[i]!, own[i]![k]!, strength, settings.qualityScale, opponents[i]);
  const resume = Float64Array.from(schedules, (g, i) => (g.length ? sor(i, 0).score : 0));
  const schedule = Float64Array.from(schedules, (g, i) => (g.length ? sor(i, 1).expectedWins : 0));
  return {
    strength,
    quality: Float64Array.from(q),
    benchmarks,
    ownBenchmarks: own,
    opponents,
    resume,
    schedule,
    scheduleShare: schedule.map((v, i) => (games[i]! > 0 ? v / games[i]! : 0)),
  };
}
