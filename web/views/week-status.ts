/**
 * Whether the week on screen is final: a "Final" chip, or an "In progress" chip that opens the
 * games still waiting for a result, and a note on the rankings board. The engine decides what is
 * pending from the data (src/engine/graph.ts weekStatus); whether a pending game is being played
 * right now or has not started is worked out here from the viewer's clock.
 */
import { type Ctx, teamHref } from "../ctx";
import { h } from "../dom";
import type { PendingGame, WeekStatus } from "../../src/engine/types";
import { logo } from "../team";

/** A game normally ends within about four and a half hours of kickoff. */
const GAME_MS = 4.5 * 3600 * 1000;

export type PendingState = "live" | "awaiting" | "upcoming";
export function pendingState(g: PendingGame, now = Date.now()): PendingState {
  const t = Date.parse(g.startDate);
  if (!Number.isFinite(t) || t > now) return "upcoming";
  return now - t < GAME_MS ? "live" : "awaiting";
}

const kickoffLabel = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Time TBA";
  return `${d.toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET`;
};
const STATE_TEXT: Record<PendingState, string> = { live: "In progress", awaiting: "Awaiting final", upcoming: "" };

export const weekStatus = (ctx: Ctx): WeekStatus | undefined => ctx.ranking.snapshot.status;

/** "Week 13" / "Bowls": the snapshot's name as the picker shows it. */
const weekName = (ctx: Ctx) => ctx.ranking.snapshot.label;

function gameRow(ctx: Ctx, g: PendingGame, now: number): HTMLElement {
  const state = pendingState(g, now);
  const side = (id: number, name: string) => {
    const t = ctx.teams.get(id);
    const inner = [logo(t, 18, { lazy: true }), h("span", {}, t?.school ?? name)];
    return ctx.byId.has(id) ? h("a", { class: "wk-team", href: teamHref(ctx, id) }, ...inner) : h("span", { class: "wk-team" }, ...inner);
  };
  return h(
    "li",
    { class: `wk-game ${state}` },
    h("span", { class: "wk-teams" }, side(g.awayId, g.awayTeam), h("span", { class: "wk-at" }, "at"), side(g.homeId, g.homeTeam)),
    h(
      "span",
      { class: "wk-when" },
      state === "upcoming" ? kickoffLabel(g.startDate) : h("span", {}, h("i", { class: "wk-dot" }), STATE_TEXT[state]),
    ),
  );
}

const summary = (s: WeekStatus) =>
  `${s.completed} of ${s.games} games final${s.notPlayed ? ` · ${s.notPlayed} not played` : ""}`;

// A click outside an open chip, or Escape, closes it.
if (typeof document !== "undefined") {
  const close = (keep?: EventTarget | null) => {
    for (const d of document.querySelectorAll<HTMLDetailsElement>("details.wkstat[open]"))
      if (!(keep instanceof Node && d.contains(keep))) d.open = false;
  };
  document.addEventListener("click", (e) => close(e.target));
  document.addEventListener("keydown", (e) => e.key === "Escape" && close());
}

/** The chip beside the week picker. */
export function weekStatusChip(ctx: Ctx): HTMLElement | "" {
  const s = weekStatus(ctx);
  if (!s) return "";
  if (s.final)
    return h(
      "span",
      { class: "wkstat final", title: `${weekName(ctx)} is final: ${summary(s)}. These rankings will not change.` },
      h("i", { class: "wk-check", "aria-hidden": "true" }, "✓"),
      "Final",
    );
  const now = Date.now();
  const live = s.pending.some((g) => pendingState(g, now) !== "upcoming");
  return h(
    "details",
    { class: `wkstat open${live ? " live" : ""}` },
    h(
      "summary",
      { title: `${weekName(ctx)} is still in progress: ${s.pending.length} game${s.pending.length === 1 ? "" : "s"} to go` },
      h("i", { class: "wk-dot", "aria-hidden": "true" }),
      h("span", { class: "long" }, "In progress · "),
      `${s.pending.length} left`,
    ),
    h(
      "div",
      { class: "wk-pop" },
      h("div", { class: "wk-head" }, h("b", {}, `${weekName(ctx)} is in progress`), h("span", {}, summary(s))),
      h("ul", { class: "wk-list" }, ...s.pending.map((g) => gameRow(ctx, g, now))),
      h("p", { class: "wk-foot" }, "Rankings update within the hour after each final."),
    ),
  );
}

/** The note at the top of the rankings board while the week is still being played. */
export function weekStatusNote(ctx: Ctx): HTMLElement | "" {
  const s = weekStatus(ctx);
  if (!s || s.final) return "";
  const now = Date.now();
  return h(
    "section",
    { class: "wknote", role: "status" },
    h(
      "p",
      {},
      h("b", {}, `${weekName(ctx)} is still in progress.`),
      ` ${summary(s)}. These rankings will move as the last ${s.pending.length === 1 ? "game finishes" : `${s.pending.length} finish`}.`,
    ),
    h("ul", { class: "wk-list wk-inline" }, ...s.pending.map((g) => gameRow(ctx, g, now))),
  );
}
