import type { MatchupPrediction } from "../../src/engine/types";
import { type Ctx, seasonLabel, teamHref } from "../ctx";
import { h } from "../dom";
import { searchIcon } from "../icons";
import { logo, teamName, teamVars } from "../team";
import { provisionalFlag } from "../visuals";
import { comparePanel } from "./compare";

export function matchupCard(ctx: Ctx, p: MatchupPrediction) {
  const homeWin = p.homeProbability;
  const fav = homeWin >= 0.5 ? p.home : p.away;
  const favTeam = ctx.byId.get(fav)!;
  const by = Math.max(1, Math.round(Math.abs(p.strengthEdge)));
  const row = (id: number, chance: number) => {
    const team = ctx.byId.get(id)!;
    const published = ctx.ranking.teams.some((t) => t.id === id);
    const rank = published && team.resumeRank !== null ? `#${team.resumeRank}` : team.classification.toUpperCase();
    return h(
      published ? "a" : "div",
      {
        ...(published ? { href: teamHref(ctx, id) } : {}),
        class: `mc-team tv${id === fav ? " fav" : ""}`,
        style: teamVars(ctx.teams.get(id)?.color),
      },
      logo(ctx.teams.get(id), 30, { lazy: true }),
      h(
        "span",
        { class: "mc-name" },
        h("small", {}, rank),
        h("b", {}, teamName(ctx.entry.league, team.school)),
        id === p.home && !p.neutralSite ? h("em", { title: "Home team", "aria-label": "home" }, homeIcon()) : "",
      ),
      h("span", { class: "mc-pct" }, `${Math.round(chance * 100)}%`),
    );
  };
  return h(
    "article",
    { class: "panel mc" },
    h(
      "div",
      { class: "mc-meta" },
      h(
        "time",
        { datetime: p.startDate },
        new Date(p.startDate).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      ),
      h("span", {}, p.neutralSite ? "Neutral site" : "", p.provisional ? provisionalFlag() : ""),
    ),
    row(p.away, 1 - homeWin),
    row(p.home, homeWin),
    h(
      "div",
      { class: "mc-bar", role: "img", "aria-label": `${ctx.byId.get(p.away)!.school} ${Math.round((1 - homeWin) * 100)}%, ${ctx.byId.get(p.home)!.school} ${Math.round(homeWin * 100)}%` },
      h("i", { class: "tv", style: `${teamVars(ctx.teams.get(p.away)?.color)};width:${((1 - homeWin) * 100).toFixed(1)}%` }),
      h("i", { class: "tv", style: `${teamVars(ctx.teams.get(p.home)?.color)};width:${(homeWin * 100).toFixed(1)}%` }),
    ),
    h("p", { class: "mc-line" }, h("b", {}, `${favTeam.school} by ${by}`), ` · wins ${Math.round(Math.max(homeWin, 1 - homeWin) * 100)}% of the time`),
  );
}

export function matchupsView(ctx: Ctx, extra?: string) {
  let query = "";
  const list = h("div", { class: "matchup-list" }),
    count = h("span", { class: "count", "aria-live": "polite" });
  const draw = () => {
    const predictions = ctx.ranking.predictions.filter((p) => {
      const home = ctx.byId.get(p.home)!,
        away = ctx.byId.get(p.away)!;
      return (
        !query ||
        home.school.toLowerCase().includes(query) ||
        away.school.toLowerCase().includes(query)
      );
    });
    list.replaceChildren(...predictions.map((p) => matchupCard(ctx, p)));
    if (!predictions.length)
      list.append(h("div", { class: "empty" }, "No scheduled matchups match."));
    count.textContent = `${predictions.length} games`;
  };
  const root = h(
    "div",
    { class: "matchups-page" },
    h(
      "section",
      { class: "page-heading" },
      h(
        "div",
        {},
        h(
          "div",
          { class: "eyebrow" },
          `${seasonLabel(ctx.entry)} · ${ctx.ranking.snapshot.label}`,
        ),
        h("h1", {}, "Matchups"),
      ),
      h(
        "span",
        { class: "scope-pill" },
        h("span", { class: "status-dot" }),
        "Current scores",
      ),
    ),
    comparePanel(ctx, extra),
    h("h2", { class: "cmp-upnext" }, "Scheduled games"),
    h(
      "div",
      { class: "toolbar schedule-tools" },
      h(
        "label",
        { class: "search" },
        searchIcon(),
        h("input", {
          type: "search",
          placeholder: "Find a team",
          "aria-label": "Filter matchups by team",
          oninput: (e: Event) => {
            query = (e.target as HTMLInputElement).value.trim().toLowerCase();
            draw();
          },
        }),
        count,
      ),
    ),
    list,
  );
  draw();
  return root;
}

/** A small house for the home team. */
function homeIcon(): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(NS, "svg");
  s.setAttribute("viewBox", "0 0 12 12"); s.setAttribute("width", "11"); s.setAttribute("height", "11"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", "M1.5 6 6 2l4.5 4M3 5v5h2.2V7.5h1.6V10H9V5");
  p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.4"); p.setAttribute("stroke-linejoin", "round");
  s.append(p);
  return s;
}
