/**
 * Compare: simulate a game between any two teams. Win chances and the margin come from the
 * matchup model behind the published predictions (src/engine/simulate.ts); the point total from
 * each side's offense and defense ratings. The pick lives in the URL
 * (#/season/snap/matchups/<a>-<b>[-a|-b]) so a matchup can be shared.
 */
import { parseConfig } from "../../src/engine/data";
import { type Site, simulate, snapshotMatchups } from "../../src/engine/simulate";
import type { RankedTeam, Ranking, SeasonConfig } from "../../src/engine/types";
import { type Ctx, href, rankLabel, record } from "../ctx";
import { h } from "../dom";
import { fetchText, seasonFiles } from "../store";
import { logo, teamVars } from "../team";

type Model = { config: SeasonConfig; mm: ReturnType<typeof snapshotMatchups> };
const models = new WeakMap<Ranking, Promise<Model>>();
function modelFor(ctx: Ctx): Promise<Model> {
  let m = models.get(ctx.ranking);
  if (!m) {
    m = fetchText(seasonFiles(ctx.entry.season).configJson).then((json) => {
      const config = parseConfig(json);
      return { config, mm: snapshotMatchups([...ctx.teams.values()], ctx.games, ctx.ranking.snapshot, config) };
    });
    models.set(ctx.ranking, m);
  }
  return m;
}

/** "254-61", "254-61-a" (first team at home) or "254-61-b". */
export function parsePick(extra?: string): { a: number; b: number; site: Site } | null {
  const m = /^(\d+)-(\d+)(?:-([ab]))?$/.exec(extra ?? "");
  return m ? { a: Number(m[1]), b: Number(m[2]), site: (m[3] as Site) ?? "neutral" } : null;
}
const pickPath = (a: number, b: number, site: Site) => `${a}-${b}${site === "neutral" ? "" : `-${site}`}`;

export function comparePanel(ctx: Ctx, extra?: string): HTMLElement {
  const body = h("div", { class: "cmp-body" }, h("div", { class: "loading pad" }, h("span"), h("span"), h("span")));
  const root = h(
    "section",
    { class: "panel cmp", "aria-label": "Simulate a game" },
    h(
      "div",
      { class: "cmp-head" },
      h("h2", {}, "Simulate a game"),
      h("span", { class: "muted" }, "Pick any two teams"),
    ),
    body,
  );
  void modelFor(ctx)
    .then((model) => body.replaceWith(build(ctx, model, extra)))
    .catch((e: unknown) => body.replaceWith(h("p", { class: "muted pad" }, `Simulation unavailable: ${String(e)}`)));
  return root;
}

function build(ctx: Ctx, { config, mm }: Model, extra?: string): HTMLElement {
  // Teams with at least one counted game, FBS then FCS, alphabetical.
  const playable = ctx.ranking.teams.filter((t) => {
    const i = mm.index.get(t.id);
    return i !== undefined && mm.model.heights[i] !== null;
  });
  const byId = new Map(playable.map((t) => [t.id, t]));
  const ranked = [...playable].sort((x, y) => (x.resumeRank ?? 1e9) - (y.resumeRank ?? 1e9) || x.id - y.id);
  const top = ranked.filter((t) => t.classification === (ctx.entry.league ? t.classification : "fbs"));
  const pick = parsePick(extra);
  let a = pick && byId.has(pick.a) ? pick.a : (top[0]?.id ?? playable[0]!.id);
  let b = pick && byId.has(pick.b) && pick.b !== a ? pick.b : (top.find((t) => t.id !== a) ?? playable[1]!).id;
  let site: Site = pick?.site ?? "neutral";

  const groups = [...new Set(playable.map((t) => t.classification))];
  const select = (which: "a" | "b") => {
    const s = h(
      "select",
      {
        "aria-label": which === "a" ? "First team" : "Second team",
        onchange: (e: Event) => {
          const v = Number((e.target as HTMLSelectElement).value);
          if (which === "a") {
            if (v === b) b = a;
            a = v;
          } else {
            if (v === a) a = b;
            b = v;
          }
          draw();
        },
      },
      ...groups.map((g) =>
        h(
          "optgroup",
          { label: g.toUpperCase() },
          ...playable
            .filter((t) => t.classification === g)
            .sort((x, y) => x.school.localeCompare(y.school))
            .map((t) => h("option", { value: String(t.id) }, t.school)),
        ),
      ),
    ) as HTMLSelectElement;
    return s;
  };
  const selA = select("a"),
    selB = select("b");
  const siteSeg = h("div", { class: "seg cmp-site", role: "group", "aria-label": "Where the game is played" });
  const result = h("div", { class: "cmp-result" });

  const short = (t: RankedTeam) => ctx.teams.get(t.id)?.abbreviation || t.school;
  const side = (t: RankedTeam, points: number, win: number, home: boolean, fav: boolean) =>
    h(
      "a",
      { class: `cmp-side tv${fav ? " fav" : ""}`, href: href(ctx.entry.season, ctx.snapId, "team", t.id), style: teamVars(ctx.teams.get(t.id)?.color) },
      logo(ctx.teams.get(t.id), 64, { className: "wm" }),
      h(
        "div",
        { class: "cmp-team" },
        logo(ctx.teams.get(t.id), 44),
        h("b", {}, t.school),
        h(
          "span",
          {},
          `${record(t)}${t.resumeRank ? ` · Résumé #${t.resumeRank}` : ""} · Quality #${rankLabel(t.rank, t.tied)}${home ? " · Home" : ""}`,
        ),
      ),
      h("div", { class: "cmp-score" }, String(points)),
      h("div", { class: "cmp-pct" }, `${fmtPct(win)} to win`),
    );

  const draw = () => {
    selA.value = String(a);
    selB.value = String(b);
    const A = byId.get(a)!,
      B = byId.get(b)!;
    siteSeg.replaceChildren(
      ...(["neutral", "a", "b"] as const).map((s) =>
        h(
          "button",
          {
            class: site === s ? "on" : "",
            "aria-pressed": site === s,
            onclick: () => {
              site = s;
              draw();
            },
          },
          s === "neutral" ? "Neutral" : `At ${short(s === "a" ? A : B)}`,
        ),
      ),
    );
    const sim = simulate(mm, config, a, b, site, { a: A, b: B });
    history.replaceState(null, "", href(ctx.entry.season, ctx.snapId, "matchups", pickPath(a, b, site)));
    if (!sim) {
      result.replaceChildren(h("p", { class: "muted" }, "Not enough games to simulate this matchup yet."));
      return;
    }
    const aFav = sim.aWin >= 0.5;
    const fav = aFav ? A : B,
      favPct = Math.max(sim.aWin, 1 - sim.aWin);
    const colA = ctx.teams.get(a)?.color || "#888",
      colB = ctx.teams.get(b)?.color || "#888";
    result.replaceChildren(
      h(
        "div",
        { class: "cmp-sides" },
        side(A, sim.aPoints, sim.aWin, site === "a", aFav),
        h("span", { class: "cmp-vs", "aria-hidden": "true" }, "vs"),
        side(B, sim.bPoints, 1 - sim.aWin, site === "b", !aFav),
      ),
      h(
        "div",
        { class: "cmp-bar", role: "img", "aria-label": `${A.school} ${fmtPct(sim.aWin)}, ${B.school} ${fmtPct(1 - sim.aWin)}` },
        h("i", { style: `width:${(sim.aWin * 100).toFixed(1)}%;background:${colA}` }),
        h("i", { style: `width:${((1 - sim.aWin) * 100).toFixed(1)}%;background:${colB}` }),
      ),
      h(
        "p",
        { class: "cmp-line" },
        h("b", {}, `${fav.school} by ${Math.max(1, Math.round(Math.abs(sim.margin)))}`),
        ` · wins ${fmtOdds(favPct)} ${site === "neutral" ? "on a neutral field" : `at ${site === "a" ? A.school : B.school}`}.`,
      ),
    );
  };
  draw();

  return h(
    "div",
    { class: "cmp-body" },
    h(
      "div",
      { class: "cmp-pick" },
      h("label", { class: "cmp-sel" }, selA),
      h(
        "button",
        {
          class: "cmp-swap",
          "aria-label": "Swap teams",
          title: "Swap teams",
          onclick: () => {
            [a, b] = [b, a];
            site = site === "a" ? "b" : site === "b" ? "a" : site;
            draw();
          },
        },
        "⇄",
      ),
      h("label", { class: "cmp-sel" }, selB),
    ),
    siteSeg,
    result,
    h(
      "details",
      { class: "cmp-how" },
      h("summary", {}, "How is this calculated?"),
      h(
        "p",
        { class: "hint" },
        "Win chances come from the same model as the game predictions below, fitted to every score this season. The predicted score uses each side's offense and defense ratings for the total and the model's margin for the gap.",
      ),
    ),
  );
}

const fmtPct = (p: number) => `${p > 0.995 ? ">99" : p < 0.005 ? "<1" : Math.round(p * 100)}%`;
/** "about 2 in 3" style odds for the favourite. */
function fmtOdds(p: number) {
  if (p > 0.995) return "more than 99 times in 100";
  for (const d of [2, 3, 4, 5, 10]) {
    const n = Math.round(p * d);
    if (Math.abs(n / d - p) < 0.02 && n < d) return `about ${n} in ${d} times`;
  }
  return `about ${Math.round(p * 100)} times in 100`;
}
