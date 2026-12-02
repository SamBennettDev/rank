import { h } from "./dom";
import { navIcons } from "./icons";
import {
  type Ctx,
  type View,
  href,
  makeCtx,
  postseasonName,
  seasonLabel,
} from "./ctx";
import { loadGames, loadIndex, loadRanking, loadTeams } from "./store";
import { aboutView } from "./views/about";
import { graphView } from "./views/graph";
import { listView } from "./views/list";
import { teamView } from "./views/team";
import { matchupsView } from "./views/matchups";
import { playersView } from "./views/players";
import { playerView } from "./views/player";
import { applyLeaderTheme } from "./theme";
import { weekStatusChip } from "./views/week-status";
import { useLogos } from "./team";
import type { SeasonIndexEntry } from "../src/engine/types";

const app = document.getElementById("app")!;
const nav = document.getElementById("nav")!;
const picker = document.getElementById("picker")!;
let seasons: SeasonIndexEntry[] = [];
let cleanup: (() => void) | null = null;

function defaultEntry(): SeasonIndexEntry {
  // College football is the home page; the NFL is one pick away in the season picker.
  const real = seasons.filter(
    (s) => !s.demo && !s.league && s.snapshots.length > 0,
  );
  const pool =
    real.length > 0 ? real : seasons.filter((s) => s.snapshots.length > 0);
  const entry = pool.at(-1);
  if (!entry) throw new Error("No ranking data has been published yet.");
  return entry;
}

function renderChrome(ctx: Ctx, view: View, teamId?: number, extra?: string) {
  const s = ctx.entry.season;
  // Icons always; labels hide on narrow screens so the header stays on one row.
  const link = (label: string, icon: SVGSVGElement, v: View, on: boolean) =>
    h(
      "a",
      {
        href: href(s, ctx.snapId, v),
        class: on ? "on" : "",
        "aria-current": on ? "page" : false,
        "aria-label": label,
        title: label,
      },
      icon,
      h("span", { class: "lbl" }, label),
    );
  nav.replaceChildren(
    link(
      "Rankings",
      navIcons.list(),
      "list",
      view === "list" || view === "team",
    ),
    ...(ctx.entry.players
      ? [link("Players", navIcons.players(), "players", view === "players" || view === "player")]
      : []),
    link("Graph", navIcons.graph(), "graph", view === "graph"),
    link("Matchups", navIcons.matchups(), "matchups", view === "matchups"),
    link("Method", navIcons.about(), "about", view === "about"),
  );
  document
    .getElementById("foot-method")
    ?.setAttribute("href", href(s, ctx.snapId, "about"));

  // Season + week pickers keep the current view (and team) when changed.
  const go = (season: string, snap: string) =>
    (location.hash = href(
      season,
      snap,
      view,
      view === "team" || view === "player" ? teamId : undefined,
      view === "player" || view === "players" || view === "graph" || view === "matchups" || view === "about" ? extra : undefined,
    ));
  // College football and the NFL switch from the header at every screen width.
  const leagueOf = (x: SeasonIndexEntry) => x.league ?? "cfb";
  const here = leagueOf(ctx.entry);
  const leagues = [...new Set(seasons.map(leagueOf))].sort();
  const leagueSwitch =
    leagues.length > 1
      ? h(
          "div",
          { class: "leagues", role: "group", "aria-label": "League" },
          ...leagues.map((lg) =>
            h(
              "button",
              {
                class: lg === here ? "on" : "",
                "aria-pressed": lg === here,
                onclick: () => {
                  if (lg === here) return;
                  const next = seasons
                    .filter((x) => leagueOf(x) === lg && x.snapshots.length > 0)
                    .at(-1);
                  if (next) go(next.season, next.snapshots.at(-1)!.id);
                },
              },
              lg === "nfl" ? "NFL" : "CFB",
            ),
          ),
        )
      : null;
  const sameLeague = seasons.filter((x) => leagueOf(x) === here);
  const seasonSel = h(
    "select",
    {
      "aria-label": "Season",
      onchange: (e: Event) => {
        const next = seasons.find(
          (x) => x.season === (e.target as HTMLSelectElement).value,
        )!;
        go(
          next.season,
          (
            next.snapshots.find((x) => x.id === ctx.snapId) ??
            next.snapshots.at(-1)!
          ).id,
        );
      },
    },
    ...sameLeague.map((x) =>
      h(
        "option",
        { value: x.season, selected: x.season === s },
        seasonLabel(x),
      ),
    ),
  );
  const idx = ctx.entry.snapshots.findIndex((x) => x.id === ctx.snapId);
  const step = (d: number) => {
    const next = ctx.entry.snapshots[idx + d];
    return h(
      "button",
      {
        class: "step",
        disabled: !next,
        "aria-label": d < 0 ? "Previous week" : "Next week",
        onclick: () => next && go(s, next.id),
      },
      d < 0 ? "‹" : "›",
    );
  };
  const weekSel = h(
    "select",
    {
      "aria-label": "Week",
      onchange: (e: Event) => go(s, (e.target as HTMLSelectElement).value),
    },
    ...[...ctx.entry.snapshots]
      .reverse()
      .map((x) =>
        h(
          "option",
          { value: x.id, selected: x.id === ctx.snapId },
          x.final === false ? `${x.label} (in progress)` : x.label,
        ),
      ),
  );
  // The native select sits invisibly over a styled face, so narrow screens can show "Wk 4".
  const label = ctx.entry.snapshots[idx]?.label ?? ctx.snapId;
  const weekFace = h(
    "label",
    { class: "sel week" },
    h(
      "span",
      { class: "face" },
      h("span", { class: "long" }, label),
      h(
        "span",
        { class: "short" },
        label
          .replace(/^Week /, "Wk ")
          .replace(/^Postseason$/, postseasonName(ctx.entry)),
      ),
    ),
    weekSel,
  );
  picker.replaceChildren(
    ...(leagueSwitch ? [leagueSwitch] : []),
    weekStatusChip(ctx),
    sameLeague.length > 1
      ? h("div", { class: "sel season" }, seasonSel)
      : h("span", { class: "season-tag" }, seasonLabel(ctx.entry)),
    h("div", { class: "weekpick" }, step(-1), weekFace, step(1)),
  );
}

async function route() {
  try {
    if (seasons.length === 0) seasons = await loadIndex();
    const [path = ""] = location.hash.replace(/^#\/?/, "").split("?");
    const parts = path.split("/").filter(Boolean);
    const [season, snapId] = parts;
    let view = (parts[2] ?? "list") as View;

    if (!season || !seasons.some((x) => x.season === season)) {
      const e = defaultEntry();
      location.replace(
        href(
          e.season,
          e.snapshots.at(-1)!.id,
          season === "about" ? "about" : "list",
        ),
      );
      return;
    }
    const entry = seasons.find((x) => x.season === season)!;
    if (!snapId || !entry.snapshots.some((x) => x.id === snapId)) {
      location.replace(href(season, entry.snapshots.at(-1)!.id, view));
      return;
    }
    if (!["list", "graph", "team", "about", "matchups", "players", "player"].includes(view))
      view = "list";
    const teamId = view === "team" || view === "player" ? Number(parts[3]) : undefined;
    const extra = view === "player" ? parts[4] : view === "players" || view === "graph" || view === "matchups" || view === "about" ? parts[3] : undefined;

    const [ranking, games, teams] = await Promise.all([
      loadRanking(season, snapId),
      loadGames(season),
      loadTeams(season),
    ]);
    useLogos(entry.league, teams.values());
    const ctx = makeCtx({ seasons, entry, snapId, ranking, games, teams });
    applyLeaderTheme(ctx);
    renderChrome(ctx, view, teamId, extra);

    cleanup?.();
    cleanup = null;
    document.body.dataset.view = view;
    const node =
      view === "players"
        ? playersView(ctx, extra)
        : view === "player"
          ? playerView(ctx, teamId!, Number(extra))
          : view === "graph"
        ? graphView(ctx, (fn) => (cleanup = fn), extra)
        : view === "team"
          ? teamView(ctx, teamId!)
          : view === "about"
            ? aboutView(ctx, extra, parts[4])
            : view === "matchups"
              ? matchupsView(ctx, extra)
              : listView(ctx, (fn) => (cleanup = fn));
    app.replaceChildren(node);
    if (view !== "graph") window.scrollTo(0, 0);
  } catch (err) {
    app.replaceChildren(
      h(
        "div",
        { class: "empty" },
        h("h2", {}, "Couldn’t load rankings"),
        h(
          "p",
          { class: "muted" },
          err instanceof Error ? err.message : String(err),
        ),
      ),
    );
  }
}

window.addEventListener("hashchange", route);
void route();
