"""Two proposed résumé changes, measured on past seasons:

  python3 research/resume_loo.py 2014-2019
  python3 research/resume_loo.py 2021-2026
  python3 research/resume_loo.py 2008-2013

1. Leave-one-out opponents: when scoring team i's résumé, rate i's opponents from every game
   except i's own. With all games in, a blowout drags the beaten opponent down (and an
   underwhelming win props it up), so margin leaks back into résumé: running up the score
   lowered a team's own résumé slightly. Leaving i's games out removes that. An opponent with
   no other game keeps its full rating.
2. One benchmark instead of five: strength of record against a single benchmark team (the
   division's top-10, top-25 or top-50 team) instead of the average of five.

Leave-one-out uses the Woodbury identity on the one spring solve: removing team i's k springs
is a rank-k change to the matrix, so each team costs a k×k solve, not a new n×n one. Scores
are as research/springs.py: next-week picks from week 4 and season-end agreement, on games
within a division (résumé ranks FBS and FCS separately). Needs numpy.
"""
import os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import springs as sp  # noqa: E402

TOPS = {"blend": (10, 25, 50, 100, 0), "top10": (10,), "top25": (25,), "top50": (50,)}


def system(n, w, l, gap):
    A = np.zeros((n, n)); b = np.zeros(n)
    np.add.at(A, (w, w), 1.0); np.add.at(A, (l, l), 1.0); np.add.at(A, (w, l), -1.0); np.add.at(A, (l, w), -1.0)
    np.add.at(b, w, gap); np.add.at(b, l, -gap)
    A[np.diag_indices(n)] += sp.STRENGTH_SHRINK
    return A, b


def opponent_strengths(n, w, l, margin, loo, full=False):
    """For each team, {game index: opponent strength} (leave-one-out or full). With full=True,
    also each team's whole strength vector without its games (for a leave-one-out benchmark)."""
    gap = sp.margin_gap(margin)
    A, b = system(n, w, l, gap)
    s = np.linalg.solve(A, b)
    games = [[] for _ in range(n)]
    for e, (a, c) in enumerate(zip(w, l)):
        games[a].append(e); games[c].append(e)
    degree = np.bincount(np.concatenate([w, l]), minlength=n)
    if not loo:
        return s, [{e: s[l[e]] if w[e] == i else s[w[e]] for e in games[i]} for i in range(n)], games
    G = np.linalg.inv(A)
    out, vectors = [], []
    for i in range(n):
        E = games[i]
        if not E:
            out.append({}); vectors.append(s); continue
        Wi, Li, g = w[E], l[E], gap[E]
        Y = G[:, Wi] - G[:, Li]                       # G U, U's columns e_w − e_l
        C = Y[Wi, :] - Y[Li, :]                       # Uᵀ G U
        t = s[Wi] - s[Li]                             # Uᵀ s
        M = np.eye(len(E)) - C
        z = -g + np.linalg.solve(M, t - C @ g)
        opp = {}
        for e in E:
            o = l[e] if w[e] == i else w[e]
            # Shared opponent games all count; an opponent with nothing else keeps its full rating.
            mine = sum(1 for f in E if o in (w[f], l[f]))
            opp[e] = s[o] if degree[o] <= mine else s[o] + Y[o, :] @ z
        out.append(opp)
        if full:
            vectors.append(s + Y @ z)
    return (s, out, games, vectors) if full else (s, out, games)


def resume(n, w, l, margin, division, tops, loo, loo_bench=False):
    if loo_bench:
        s, opp, games, vectors = opponent_strengths(n, w, l, margin, True, full=True)
    else:
        s, opp, games = opponent_strengths(n, w, l, margin, loo)
    played = np.zeros(n, bool); played[w] = played[l] = True
    total = np.zeros(n)
    for top in tops:
        bench = np.zeros(n)
        if loo_bench:
            # Each team's benchmark from the strengths without its games, the team itself left out.
            for i in range(n):
                member = played & (division == division[i]); member[i] = False
                ranked = np.sort(vectors[i][member])[::-1]
                k = len(ranked) if top == 0 else min(top, len(ranked))
                bench[i] = ranked[:k].mean() if k else 0.0
        for d in ([] if loo_bench else set(division.tolist())):
            member = played & (division == d)
            ranked = np.sort(s[member])[::-1]
            k = len(ranked) if top == 0 else min(top, len(ranked))
            bench[division == d] = ranked[:k].mean() if k else 0.0
        for i in range(n):
            E = games[i]
            if not E:
                continue
            dist = np.zeros(len(E) + 1); dist[0] = 1.0
            for e in E:
                p = 1 / (1 + np.exp(-sp.QUALITY_SCALE * (bench[i] - opp[i][e])))
                dist[1:] = dist[1:] * (1 - p) + dist[:-1] * p
                dist[0] *= 1 - p
            wins = sum(1 for e in E if w[e] == i)
            total[i] += 100 * (dist[:wins].sum() + 0.5 * dist[wins])
    return total / len(tops)


def evaluate(years, name, loo, loo_bench=False):
    right = games = agree = counted = 0
    for y in years:
        S = sp.load(y)
        W, L, M, O, D = S["winner"], S["loser"], S["margin"], S["order"], S["division"]
        same = D[W] == D[L]
        for wk in sorted(set(O)):
            if wk < 4:
                continue
            p = O < wk
            h = resume(S["n"], W[p], L[p], M[p], D, TOPS[name], loo, loo_bench)
            played = np.zeros(S["n"], bool); played[W[p]] = played[L[p]] = True
            c = (O == wk) & played[W] & played[L] & same
            d = h[W[c]] - h[L[c]]
            right += np.sum(d > 0) + 0.5 * np.sum(d == 0); games += c.sum()
        h = resume(S["n"], W, L, M, D, TOPS[name], loo, loo_bench)
        agree += np.sum((h[W] > h[L]) & same); counted += same.sum()
    return 100 * right / games, 100 * agree / counted, games, counted


def run(job):
    name, loo, years = job
    os.environ["OMP_NUM_THREADS"] = "1"
    return name, loo, evaluate(years, name, loo != False, loo == "all")


if __name__ == "__main__":
    first, _, last = sys.argv[1].partition("-")
    years = [y for y in range(int(first), int(last or first) + 1) if y != 2020]
    for y in years:
        sp.load(y)
    variants = [(name, loo) for name in TOPS for loo in (False, True)]
    if "--bench" in sys.argv:  # leave-one-out benchmark too, top-25 only
        variants = [("top25", True), ("top25", "all")]
    jobs = [(name, loo, years) for name, loo in variants]
    from multiprocessing import Pool
    with Pool(min(4, len(jobs))) as pool:
        print(f"{years[0]}-{years[-1]}: résumé next-week picks / season-end agreement (same-division games)")
        for name, loo, (pick, final, g, c) in pool.imap(run, jobs):
            label = {False: "all games    ", True: "leave-one-out", "all": "loo + bench  "}[loo]
            print(f"  {name:<6} {label}  {pick:6.2f}%  {final:6.2f}%   ({g} next-week, {c} season games)", flush=True)
