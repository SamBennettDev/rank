import type { Edge, Ranking } from "../../src/engine/types";
import {
  type Ctx,
  benchName,
  METRIC_HINT,
  METRIC_LABEL,
  board,
  breakdown,
  fmtHeight,
  fmtScore,
  href,
  rankLabel,
  record,
  seasonLabel,
  teamHref,
} from "../ctx";
import { h, svg } from "../dom";
import { arrowLeft } from "../icons";
import { logo, shortConf, teamName, teamVars } from "../team";
import { loadRanking } from "../store";
import { matchupCard } from "./matchups";
import { explainer } from "./how";
import { strengthOfRecord } from "../../src/engine/springs";
import type { RankedTeam } from "../../src/engine/types";
import {
  GROUPS,
  GROUP_NAME,
  STAT_COLS,
  loadTeamPlayers,
  type TeamPlayersFile,
  fmtSigned,
  stat,
} from "../players";
import { boardHref, dataThrough, playerHref } from "../ctx";

export function teamView(ctx: Ctx, teamId: number): HTMLElement {
  const team = ctx.byId.get(teamId);
  const tl = ctx.teams.get(teamId);
  if (!team || !ctx.ranking.teams.some((t) => t.id === team.id))
    return h(
      "div",
      { class: "empty" },
      h("h2", {}, "Team not found"),
      h(
        "a",
        { class: "btn", href: href(ctx.entry.season, ctx.snapId, "list") },
        "Back to rankings",
      ),
    );

  const games = ctx.edges
    .filter((e) => e.winner === teamId || e.loser === teamId)
    .sort(
      (a, b) =>
        (a.seasonType === b.seasonType
          ? 0
          : a.seasonType === "regular"
            ? -1
            : 1) ||
        a.week - b.week ||
        a.gameId - b.gameId,
    );

  const stat = (label: string, value: Node | string, note?: string) =>
    h("div", { class: "tstat" }, h("b", {}, value), h("span", {}, label), note ? h("small", {}, note) : "");
  const div = team.classification.toUpperCase();
  const ofDivision = `of ${ctx.ranked.filter((t) => t.classification === team.classification).length} ${div}`;
  const hero = h(
    "section",
    { class: "thero tv", style: teamVars(tl?.color) },
    logo(tl, 520, { className: "wm" }),
    h(
      "div",
      { class: "thero-inner" },
      h(
        "a",
        { class: "back", href: href(ctx.entry.season, ctx.snapId, "list") },
        arrowLeft(),
        "All teams",
      ),
      h(
        "div",
        { class: "tid" },
        logo(tl, 96),
        h(
          "div",
          {},
          h("h1", { title: team.school }, team.school),
          h(
            "div",
            { class: "team-hero-meta" },
            `${shortConf(team.conference)}${ctx.entry.league ? "" : ` · ${team.classification.toUpperCase()}`} · ${seasonLabel(ctx.entry)}${((t) => (t ? ` · through ${t.short}` : ""))(dataThrough(ctx))}`,
          ),
        ),
      ),
      h(
        "div",
        { class: "tstats four" },
        stat(
          "Rank",
          team.resumeRank === null ? "—" : `#${team.resumeRank}`,
          team.resumeChange
            ? `${team.resumeChange > 0 ? "▲" : "▼"}${Math.abs(team.resumeChange)} this week`
            : `${ofDivision}`,
        ),
        stat("Record", record(team), `Résumé ${fmtScore(team.resume, 1)}`),
        stat(
          "Quality",
          team.height === null ? "—" : team.height.toFixed(1),
          team.rank === null ? "" : `#${rankLabel(team.rank, team.tied)} strength`,
        ),
        stat(
          "Schedule",
          team.scheduleRank === null ? "—" : `#${team.scheduleRank}`,
          team.schedule === null ? "" : `${team.schedule.toFixed(1)}/${team.wins + team.losses} avg wins`,
        ),
      ),
    ),
  );

  if (team.rank === null) {
    return h(
      "div",
      {},
      hero,
      h(
        "div",
        { class: "tbody" },
        h(
          "div",
          { class: "panel" },
          h("p", { class: "hint" }, "Awaiting the first counted result."),
        ),
      ),
    );
  }

  const history = h(
    "div",
    { class: "panel tv", style: teamVars(tl?.color) },
    h(
      "div",
      { class: "section-heading" },
      h("h2", {}, "Rank by week"),
      h("span", { class: "scope-label" }, ctx.ranking.snapshot.label),
    ),
    h("div", { class: "loading" }, h("span"), h("span"), h("span")),
  );
  void loadHistory(ctx, teamId).then((pts) =>
    history.lastElementChild!.replaceWith(historyChart(pts, ctx.snapId)),
  );

  const nextGames = ctx.ranking.predictions
    .filter((p) => p.home === teamId || p.away === teamId)
    .slice(0, 2);
  return h(
    "div",
    {},
    hero,
    h(
      "div",
      { class: "tbody" },
      nextGames.length
        ? h(
            "section",
            { class: "next-games" },
            h("div", { class: "section-heading" }, h("h2", {}, "Up next")),
            h(
              "div",
              { class: "matchup-list" },
              ...nextGames.map((p) => matchupCard(ctx, p)),
            ),
          )
        : "",
      gameLog(ctx, teamId, games),
      history,
      h(
        "section",
        { class: "team-how" },
        h("div", { class: "section-heading" }, h("h2", {}, `How ${team.school}'s numbers are built`), h("a", { class: "scope-label", href: href(ctx.entry.season, ctx.snapId, "about", teamId) }, "Method →")),
        explainer(ctx, { teamId, picker: false }),
      ),
      unitsPanel(ctx, teamId),
      ...(ctx.entry.players
        ? [h("details", { class: "method-accordion team-leaders" }, h("summary", {}, "Team leaders and passing & rushing"), playersPanel(ctx, teamId))]
        : []),
    ),
  );
}

// ---------------------------------------------------------------------------
// Offense, defense and special teams from play-by-play.
function unitsPanel(ctx: Ctx, teamId: number): HTMLElement | "" {
  const me = ctx.byId.get(teamId)!;
  if (me.offense === null) {
    return ctx.ranked.some((t) => t.offense !== null)
      ? h(
          "div",
          { class: "panel unitsp" },
          h("h2", {}, "Performance"),
          h("p", { class: "hint" }, "Play-by-play unavailable."),
        )
      : "";
  }
  const card = (m: "offense" | "defense" | "special") => {
    const b = board(ctx, m);
    const e = b.find((x) => x.team.id === teamId)!;
    const bound = Math.max(1, ...b.map((x) => Math.abs(x.value)));
    const width = (Math.abs(e.value) / bound) * 50;
    return h(
      "div",
      { class: "unit", title: METRIC_HINT[m] },
      h("div", { class: "k" }, METRIC_LABEL[m]),
      h(
        "div",
        { class: "rk" },
        `#${rankLabel(e.rank, e.tied)}`,
        h("small", {}, `of ${b.length}`),
      ),
      h("div", { class: "v" }, h("b", {}, fmtHeight(e.value)), " vs avg"),
      h(
        "div",
        { class: "unit-meter", "aria-hidden": "true" },
        h("i", {
          class: e.value < 0 ? "negative" : "",
          style: `left:${e.value < 0 ? 50 - width : 50}%;width:${width}%`,
        }),
      ),
    );
  };
  return h(
    "div",
    { class: "panel unitsp" },
    h("h2", {}, "Performance"),
    h(
      "p",
      { class: "hint" },
      "Opponent-adjusted play-by-play · points per game",
    ),
    h(
      "div",
      { class: "units" },
      card("offense"),
      card("defense"),
      card("special"),
    ),
  );
}

// ---------------------------------------------------------------------------
// Rank history across the season's snapshots, up to the one being viewed.
async function loadHistory(
  ctx: Ctx,
  teamId: number,
): Promise<{ id: string; label: string; rank: number | null }[]> {
  const upto = ctx.entry.snapshots.findIndex((s) => s.id === ctx.snapId);
  const snaps = ctx.entry.snapshots.slice(0, upto + 1);
  const rankings: Ranking[] = await Promise.all(
    snaps.map((s) => loadRanking(ctx.entry.season, s.id)),
  );
  return snaps.map((s, i) => ({
    id: s.id,
    label: s.label.replace("Week ", "W").replace("Postseason", "Post"),
    rank: rankings[i]!.teams.find((t) => t.id === teamId)?.resumeRank ?? null,
  }));
}

function historyChart(
  pts: { id: string; label: string; rank: number | null }[],
  current: string,
): SVGSVGElement {
  const W = 480;
  const H = 300;
  const pad = { l: 40, r: 20, t: 26, b: 30 };
  const ranks = pts.map((p) => p.rank).filter((r): r is number => r !== null);
  const best = Math.max(1, Math.min(...ranks) - 5);
  const worst = Math.max(...ranks) + 5;
  const x = (i: number) =>
    pad.l +
    (pts.length === 1
      ? (W - pad.l - pad.r) / 2
      : (i / (pts.length - 1)) * (W - pad.l - pad.r));
  const y = (r: number) =>
    pad.t + ((r - best) / Math.max(1, worst - best)) * (H - pad.t - pad.b);
  const root = svg("svg", {
    class: "hist",
    viewBox: `0 0 ${W} ${H}`,
    role: "img",
    "aria-label": "Rank by week",
  });
  const defs = svg("defs");
  defs.innerHTML = `<linearGradient id="histfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--ta);stop-opacity:.3"/><stop offset="1" style="stop-color:var(--ta);stop-opacity:0"/></linearGradient>`;
  root.appendChild(defs);
  const nice: number[] = [];
  for (const r of [1, 5, 10, 25, 50, 75, 100, 150, 200, 250]) {
    if (
      r >= best &&
      r <= worst &&
      (nice.length === 0 || y(r) - y(nice.at(-1)!) >= 22)
    )
      nice.push(r);
  }
  for (const r of nice) {
    root.appendChild(
      svg("line", {
        class: "grid",
        x1: pad.l,
        x2: W - pad.r,
        y1: y(r),
        y2: y(r),
      }),
    );
    const t = svg("text", {
      class: "gl",
      x: pad.l - 8,
      y: y(r) + 4,
      "text-anchor": "end",
    });
    t.textContent = `#${r}`;
    root.appendChild(t);
  }
  pts.forEach((p, i) => {
    const t = svg("text", {
      class: "gl",
      x: x(i),
      y: H - 8,
      "text-anchor": "middle",
    });
    t.textContent = p.label;
    if (p.id === current) t.setAttribute("style", "fill:var(--text)");
    root.appendChild(t);
  });
  const valid = pts.map((p, i) => ({ ...p, i })).filter((p) => p.rank !== null);
  if (valid.length > 1) {
    const d = valid
      .map((p, k) => `${k ? "L" : "M"}${x(p.i)},${y(p.rank!)}`)
      .join(" ");
    root.appendChild(
      svg("path", {
        class: "area",
        d: `${d} L${x(valid.at(-1)!.i)},${H - pad.b} L${x(valid[0]!.i)},${H - pad.b} Z`,
      }),
    );
    root.appendChild(svg("path", { class: "line", d }));
  }
  for (const p of valid) {
    root.appendChild(
      svg("circle", { class: "pt", cx: x(p.i), cy: y(p.rank!), r: 5 }),
    );
    const t = svg("text", { class: "pv", x: x(p.i), y: y(p.rank!) - 11 });
    t.textContent = String(p.rank);
    root.appendChild(t);
  }
  return root;
}

// ---------------------------------------------------------------------------
function gameLog(ctx: Ctx, teamId: number, games: Edge[]): HTMLElement {
  const me = ctx.byId.get(teamId)!;
  const byGame = new Map(
    breakdown(ctx, teamId).lines.map((l) => [l.edge.gameId, l]),
  );
  const rows = games.map((e) => {
    const l = byGame.get(e.gameId)!;
    const o = l.opponent;
    const upset =
      o.height !== null &&
      ((l.won && me.height! < o.height) || (!l.won && o.height < me.height!));
    const published = ctx.ranking.teams.some((t) => t.id === o.id);
    return h(
      published ? "a" : "div",
      {
        class: "grow2",
        ...(published ? { href: teamHref(ctx, o.id) } : {}),
      },
      h(
        "span",
        { class: "wk" },
        e.seasonType === "postseason"
          ? ctx.entry.league
            ? "Playoff"
            : "Bowl"
          : `Wk ${e.week}`,
      ),
      logo(ctx.teams.get(o.id), 34, { lazy: true }),
      h(
        "span",
        { class: "op" },
        h(
          "span",
          { class: "n" },
          `${l.where === -1 ? "at" : "vs"} `,
          teamName(ctx.entry.league, o.school),
        ),
        h(
          "span",
          { class: "c" },
          `${published ? `#${rankLabel(o.rank, o.tied)}` : o.classification.toUpperCase()} · ${shortConf(o.conference)}`,
          upset ? " " : "",
          upset ? h("span", { class: "tag-up" }, "UPSET") : "",
        ),
      ),
      h(
        "span",
        { class: `pill ${l.won ? "w" : "l"}` },
        h("i", {}, l.won ? "W" : "L"),
        `${l.won ? e.winnerPoints : e.loserPoints}–${l.won ? e.loserPoints : e.winnerPoints}`,
      ),
      h(
        "span",
        {
          class: `r ${l.won ? "pos" : "neg"}`,
          title: `${benchName(ctx).cap} beats ${o.school} ${(100 * l.chance).toFixed(0)}% of the time; ${l.won ? "winning gains" : "losing costs"} ${Math.abs(l.value).toFixed(2)}.`,
        },
        `${l.value >= 0 ? "+" : "−"}${Math.abs(l.value).toFixed(2)}`,
      ),
    );
  });
  return h(
    "section",
    { class: "ladder games" },
    h("h2", { class: "games-title" }, "Season"),
    h(
      "div",
      { class: "lhead" },
      h("div", {}, "When"),
      h("div"),
      h("div", {}, "Opponent"),
      h("div", {}, "Result"),
      h("div", { class: "r", title: `What the game did for the résumé, against ${benchName(ctx).short}: a win gains 1 − that team's chance of winning it, a loss costs that chance` }, "Résumé +/−"),
    ),
    ...rows,
  );
}

/** The résumé's benchmark for the team's division ("Top-25 FBS team"). */
function benchmarkFor(ctx: Ctx, me: RankedTeam) {
  const bm = ctx.ranking.manifest.resumeBenchmarks.find((b) => b.classification === me.classification && b.label === "Top-25 team");
  return { strength: me.resumeBenchmark ?? bm?.strength ?? 0, label: `Top-25 ${me.classification.toUpperCase()} team` };
}

/** Strength of record against the division's top-25 team, from the published leave-one-out opponent ratings. */
export function resumeSor(ctx: Ctx, me: RankedTeam) {
  const lines = breakdown(ctx, me.id).lines;
  const games = lines.map((l, j) => ({ opponent: j, won: l.won }));
  return strengthOfRecord(games, benchmarkFor(ctx, me).strength, lines.map((l) => l.opponentStrength), ctx.ranking.manifest.springs.qualityScale);
}

// ---------------------------------------------------------------------------
// Pass and rush units and the team's best players, from the player files.
function playersPanel(ctx: Ctx, teamId: number): HTMLElement {
  const box = h("section", { class: "tplayers" }, h("div", { class: "loading pad" }, h("span"), h("span"), h("span")));
  void loadTeamPlayers(ctx.entry.season, teamId)
    .then((tf) => box.replaceChildren(...teamPlayers(ctx, tf)))
    .catch(() => box.replaceChildren());
  return box;
}

function teamPlayers(ctx: Ctx, tf: TeamPlayersFile): HTMLElement[] {
  const u = tf.units;
  const of = ctx.ranked.length;
  const unit = (label: string, v: number, rank: number | null, hint: string) =>
    h(
      "div",
      { class: "unit", title: hint },
      h("div", { class: "k" }, label),
      h("div", { class: "rk" }, rank === null ? "—" : `#${rank}`, h("small", {}, `of ${of}`)),
      h("div", { class: "v" }, h("b", {}, fmtSigned(v, 3)), " EPA / play vs avg"),
    );
  const units = h(
    "div",
    { class: "panel unitsp" },
    h("h2", {}, "Passing and rushing"),
    h("p", { class: "hint" }, "Opponent-adjusted expected points per play from our model · higher is better on both sides of the ball"),
    h(
      "div",
      { class: "units four" },
      unit("Pass offense", u.passOffense, u.passOffenseRank, "EPA per dropback above average, adjusted for the defenses faced"),
      unit("Rush offense", u.rushOffense, u.rushOffenseRank, "EPA per rush above average, adjusted for the defenses faced"),
      unit("Pass defense", u.passDefense, u.passDefenseRank, "EPA per dropback prevented, adjusted for the offenses faced"),
      unit("Rush defense", u.rushDefense, u.rushDefenseRank, "EPA per rush prevented, adjusted for the offenses faced"),
    ),
  );
  const best = GROUPS.map((g) => tf.players.filter((p) => p.group === g).sort((a, b) => a.rank - b.rank)[0]).filter((p) => p !== undefined);
  const leaders = h(
    "div",
    { class: "panel leaders" },
    h("div", { class: "section-heading" }, h("h2", {}, "Team leaders"), h("span", { class: "scope-label" }, "Rank among all FBS + FCS players")),
    h(
      "div",
      { class: "lcards" },
      ...best.map((p) => {
        const s = (n: string) => stat(tf.groupStats[p.group], p.totals, n);
        return h(
          "a",
          { class: "lcard", href: playerHref(ctx, p.teamId, p.id) },
          h("div", { class: "lc-top" }, h("span", { class: "lc-g" }, p.group), h("span", { class: "lc-rk" }, `#${p.rank}`)),
          h("div", { class: "lc-name" }, p.name),
          h("div", { class: "lc-meta" }, [p.position, p.year].filter(Boolean).join(" · ")),
          h("div", { class: "lc-line" }, STAT_COLS[p.group].slice(0, 3).map((c) => `${c.value(s)} ${c.label}`).join(" · ")),
          h("div", { class: "lc-val" }, h("b", {}, fmtSigned(p.valuePerGame)), " pts / game"),
        );
      }),
    ),
  );
  const roster = h(
    "details",
    { class: "panel rosterp" },
    h("summary", {}, h("span", {}, "Every rated player"), h("span", { class: "muted" }, `${tf.players.length} players`)),
    ...GROUPS.filter((g) => tf.players.some((p) => p.group === g)).map((g) =>
      h(
        "div",
        { class: "rgroup" },
        h("h3", {}, h("a", { href: boardHref(ctx, g) }, GROUP_NAME[g])),
        ...tf.players
          .filter((p) => p.group === g)
          .sort((a, b) => a.rank - b.rank)
          .map((p) =>
            h(
              "a",
              { class: "rrow", href: playerHref(ctx, p.teamId, p.id) },
              h("span", { class: "nm" }, p.name, h("small", {}, ` ${[p.position, p.year].filter(Boolean).join(" · ")}`)),
              h("span", { class: "n" }, `#${p.rank}`),
              h("span", { class: "n" }, fmtSigned(p.valuePerGame)),
            ),
          ),
      ),
    ),
  );
  return [units, leaders, roster];
}
