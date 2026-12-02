import { benchName, type Ctx, fmtScore, href, rankLabel, record, teamHref } from "../ctx";
import type { RankedTeam } from "../../src/engine/types";
import { h } from "../dom";
import { weekStatusNote } from "./week-status";
import { searchIcon } from "../icons";
import { logo, shortConf } from "../team";
import { provisionalFlag } from "../visuals";

type Board = "quality" | "resume" | "schedule";
type Division = "all" | "fbs" | "fcs";

const BOARDS: [Board, string][] = [
  ["resume", "Résumé"],
  ["quality", "Quality"],
  ["schedule", "Schedule"],
];
const DIVISIONS: [Division, string][] = [
  ["all", "All"],
  ["fbs", "FBS"],
  ["fcs", "FCS"],
];

const fmt2 = (v: number | null) => (v === null ? "—" : v.toFixed(2));
const place = (t: RankedTeam, b: Board) =>
  b === "resume" ? t.resumeRank : b === "schedule" ? t.scheduleRank : t.rank;
const placeLabel = (t: RankedTeam, b: Board) =>
  b === "quality"
    ? rankLabel(t.rank, t.tied)
    : place(t, b) === null
      ? "—"
      : String(place(t, b));
/** Schedule: games the division's average team would win against it, of the games played. */
const fmtSchedule = (t: RankedTeam) =>
  t.schedule === null ? "—" : `${t.schedule.toFixed(1)}/${t.wins + t.losses}`;
const value = (t: RankedTeam, b: Board) =>
  b === "resume" ? fmtScore(t.resume) : b === "schedule" ? fmtSchedule(t) : fmt2(t.height);

const change = (t: RankedTeam, b: Board) =>
  b === "resume"
    ? t.resumeChange
    : b === "schedule"
      ? t.scheduleChange
      : t.change;

function moveCell(t: RankedTeam, b: Board) {
  const c = change(t, b);
  if (!c) return h("span", { class: "hr-move" }, c === 0 ? "–" : "");
  return h(
    "span",
    {
      class: `hr-move ${c > 0 ? "up" : "down"}`,
      "aria-label": `${c > 0 ? "Up" : "Down"} ${Math.abs(c)}`,
    },
    `${c > 0 ? "▲" : "▼"}${Math.abs(c)}`,
  );
}

function segment<T extends string>(
  label: string,
  options: [T, string][],
  current: () => T,
  pick: (v: T) => void,
  className = "",
) {
  const group = h("div", {
    class: `home-seg ${className}`.trim(),
    role: "group",
    "aria-label": label,
  });
  const paint = () => {
    for (const b of group.children) {
      const on = (b as HTMLElement).dataset.value === current();
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
  };
  group.append(
    ...options.map(([v, text]) =>
      h(
        "button",
        {
          type: "button",
          "data-value": v,
          onclick: () => {
            pick(v);
            paint();
          },
        },
        text,
      ),
    ),
  );
  paint();
  return group;
}

/**
 * Conferences ordered by the average quality of their ranked teams, strongest first. Quality is
 * one scale for FBS and FCS, so FBS and FCS conferences compare fairly.
 */
function conferencesByStrength(teams: RankedTeam[]) {
  const sums = new Map<string, { total: number; n: number }>();
  for (const t of teams) {
    if (t.height === null) continue;
    const s = sums.get(t.conference) ?? { total: 0, n: 0 };
    s.total += t.height;
    s.n++;
    sums.set(t.conference, s);
  }
  return [...sums]
    .map(([name, s]) => ({ name, avg: s.total / s.n }))
    .sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
}

export function listView(ctx: Ctx, _onCleanup: (fn: () => void) => void) {
  let query = "",
    board: Board = "resume",
    // Résumé is ranked within FBS and within FCS, so its board has no combined view.
    division: Division = ctx.entry.league ? "all" : "fbs",
    conference = "";
  const field = ctx.ranking.teams;
  const body = h("div", { class: "home-rows" });
  const root = h("div", { class: "home", "data-board": board });

  const row = (t: RankedTeam) =>
    h(
      "a",
      {
        class: "hrow",
        href: teamHref(ctx, t.id),
        "aria-label": `${placeLabel(t, board)}. ${t.school}, ${record(t)}, ${value(t, board)}`,
      },
      h("b", { class: "hr-rank" }, placeLabel(t, board)),
      logo(ctx.teams.get(t.id), 32, { lazy: true }),
      h(
        "span",
        { class: "hr-name" },
        h("b", {}, t.school),
        t.provisional ? provisionalFlag() : "",
        h("span", { class: "hr-rec" }, record(t)),
      ),
      h("span", { class: "hr-conf" }, shortConf(t.conference)),
      h(
        "span",
        { class: `hr-col${board === "resume" ? " on" : ""}` },
        fmtScore(t.resume),
        h("small", {}, t.resumeRank ?? "—"),
      ),
      h(
        "span",
        { class: `hr-col${board === "quality" ? " on" : ""}` },
        fmt2(t.height),
        h("small", {}, rankLabel(t.rank, t.tied)),
      ),
      h(
        "span",
        { class: `hr-col${board === "schedule" ? " on" : ""}` },
        fmtSchedule(t),
        h("small", {}, t.scheduleRank ?? "—"),
      ),
      h("span", { class: "hr-val" }, value(t, board)),
      moveCell(t, board),
    );

  // Conferences of the division shown, by average quality.
  const confSelect = h("select", {
    "aria-label": "Conference, strongest first by average quality",
    onchange: (event: Event) => {
      conference = (event.target as HTMLSelectElement).value;
      draw();
    },
  });
  const paintConferences = () => {
    const list = conferencesByStrength(field.filter((t) => division === "all" || t.classification === division));
    if (conference && !list.some((c) => c.name === conference)) conference = "";
    confSelect.replaceChildren(
      h("option", { value: "" }, ctx.entry.league ? "All divisions" : "All conferences"),
      ...list.map((c) =>
        h("option", { value: c.name, selected: c.name === conference }, `${c.name} · quality ${c.avg.toFixed(1)}`),
      ),
    );
  };
  paintConferences();

  // The division switch: All, FBS, FCS. Résumé and schedule are measured within a division,
  // so their boards offer FBS and FCS only.
  const divisionSlot = h("div", { class: "division-slot" });
  const paintDivisions = () =>
    divisionSlot.replaceChildren(
      segment(
        "Division",
        DIVISIONS.filter(([v]) => board === "quality" || v !== "all"),
        () => division,
        (v) => {
          division = v;
          paintConferences();
          draw();
        },
        "division",
      ),
    );
  paintDivisions();

  const NOTE: Record<string, string> = {
    resume: `What each team has earned: could ${benchName(ctx).short} match this record against this schedule?`,
    quality: "How strong each team plays, from scoring margins. Best for predicting games.",
    schedule: "How hard each team's games were: fewer expected wins for an average team means harder.",
  };
  const note = h("p", { class: "board-note" });
  const draw = () => {
    root.dataset.board = board;
    note.replaceChildren(
      h("span", {}, NOTE[board] ?? ""),
      h("a", { href: href(ctx.entry.season, ctx.snapId, "about", board) }, "How it works →"),
    );
    const teams = field
      .filter(
        (t) =>
          (division === "all" || t.classification === division) &&
          (!conference || t.conference === conference) &&
          (!query ||
            t.school.toLowerCase().includes(query) ||
            t.abbreviation.toLowerCase() === query),
      )
      .sort(
        (a, b) =>
          (place(a, board) ?? Infinity) - (place(b, board) ?? Infinity) ||
          (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
          a.id - b.id,
      );
    body.replaceChildren(...teams.map(row));
    if (!teams.length)
      body.append(
        h(
          "div",
          { class: "home-empty", role: "status" },
          searchIcon(),
          "No teams",
        ),
      );
  };

  root.append(
    weekStatusNote(ctx),
    h(
      "div",
      { class: "home-tools" },
      h(
        "label",
        { class: "home-search" },
        searchIcon(),
        h("input", {
          type: "search",
          placeholder: "Search",
          "aria-label": "Search teams",
          oninput: (event: Event) => {
            query = (event.target as HTMLInputElement).value
              .trim()
              .toLowerCase();
            draw();
          },
        }),
      ),
      h("label", { class: "sel home-conf" }, confSelect),
      ...(ctx.entry.league ? [] : [divisionSlot]),
      segment(
        "Ranking board",
        BOARDS,
        () => board,
        (v) => {
          board = v;
          if (board !== "quality" && division === "all") {
            division = "fbs";
            paintConferences();
          }
          paintDivisions();
          draw();
        },
        "boards",
      ),
    ),
    note,
    h(
      "div",
      { class: "home-scroll", tabindex: "0", "aria-label": "Teams" },
      h(
        "div",
        { class: "hrow hhead", "aria-hidden": "true" },
        h("span", {}, "#"),
        h("span", {}),
        h("span", {}, "Team"),
        h("span", { class: "hr-conf" }, "Conf"),
        h("span", { class: "hr-col" }, "Résumé"),
        h("span", { class: "hr-col" }, "Quality"),
        h("span", { class: "hr-col" }, "Schedule"),
        h("span", { class: "hr-val" }),
        h("span", { class: "hr-move" }, "Move"),
      ),
      body,
    ),
  );
  draw();
  return root;
}
