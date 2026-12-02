/**
 * The visual explainer: pick a team and a number (quality, résumé, schedule) and watch it get
 * built in three steps from that team's own games. Every figure is recomputed here from the
 * published ranking file, so it always matches the number on the rankings page.
 * Used on the method page (with a team picker) and on each team page (fixed team).
 */
import { marginGap, quality } from "../../src/engine/springs";
import type { RankedTeam } from "../../src/engine/types";
import { benchName, breakdown, type Ctx, rankLabel, record } from "../ctx";
import { h, svg } from "../dom";
import { logo, teamVars } from "../team";

export type HowMetric = "resume" | "quality" | "schedule";
export const HOW_METRICS: HowMetric[] = ["resume", "quality", "schedule"];

const fmt = (x: number) => Math.round(x).toLocaleString("en-US");
const pct = (p: number, d = 0) => `${(100 * p).toFixed(d)}%`;

/** Distribution of wins over independent games with these chances (Poisson binomial). */
function winDistribution(ps: number[]): number[] {
  let dist = [1];
  for (const p of ps) {
    const next = new Array<number>(dist.length + 1).fill(0);
    dist.forEach((v, k) => {
      next[k]! += v * (1 - p);
      next[k + 1]! += v * p;
    });
    dist = next;
  }
  return dist;
}

/** The division's average team, as the schedule number uses it: the strength whose expected wins match. */
function scheduleBenchmark(target: number, opp: number[], scale: number): number {
  let lo = -5000,
    hi = 5000;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (opp.reduce((s, o) => s + quality(m - o, scale), 0) < target) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

const step = (n: number, title: string, body: Node, caption?: Node | string, wide = false) =>
  h(
    "figure",
    { class: `hx-step${wide ? " wide" : ""}` },
    h("figcaption", {}, h("span", { class: "hx-n" }, String(n)), h("b", {}, title)),
    body,
    caption ? h("p", { class: "hx-cap" }, caption) : "",
  );

export function explainer(
  ctx: Ctx,
  opts: { teamId?: number; metric?: HowMetric; picker: boolean; onChange?: (teamId: number, metric: HowMetric) => void },
): HTMLElement {
  const scale = ctx.ranking.manifest.springs.qualityScale;
  const shrink = ctx.ranking.manifest.springs.strengthShrink;
  const pool = ctx.ranked.filter((t) => t.strength !== null && t.resume !== null);
  const main = ctx.entry.league ? pool : pool.filter((t) => t.classification === (pool[0]?.classification ?? "fbs"));
  const byResume = [...main].sort((a, b) => (a.resumeRank ?? 1e9) - (b.resumeRank ?? 1e9));
  let id = opts.teamId && pool.some((t) => t.id === opts.teamId) ? opts.teamId : (byResume[0]?.id ?? pool[0]!.id);
  let metric: HowMetric = opts.metric && HOW_METRICS.includes(opts.metric) ? opts.metric : "resume";
  const root = h("div", { class: "hx" });

  const draw = () => {
    const me = ctx.byId.get(id)!;
    const look = ctx.teams.get(id);
    root.style.cssText = teamVars(look?.color);
    root.classList.add("tv");
    root.replaceChildren(...(opts.picker ? [picker(me)] : []), tabs(me), story(me));
  };
  const set = (next: { id?: number; metric?: HowMetric }) => {
    id = next.id ?? id;
    metric = next.metric ?? metric;
    draw();
    opts.onChange?.(id, metric);
  };

  // ---- team picker: quick logos + any team ----
  const picker = (me: RankedTeam) => {
    const select = h(
      "select",
      { "aria-label": "Pick any team", onchange: (e: Event) => set({ id: Number((e.target as HTMLSelectElement).value) }) },
      ...[...new Set(pool.map((t) => t.classification))].map((c) =>
        h(
          "optgroup",
          { label: ctx.entry.league ? "Teams" : c.toUpperCase() },
          ...pool
            .filter((t) => t.classification === c)
            .sort((a, b) => a.school.localeCompare(b.school))
            .map((t) => h("option", { value: String(t.id), selected: t.id === me.id }, `${t.school} (${record(t)})`)),
        ),
      ),
    );
    return h(
      "div",
      { class: "hx-pick" },
      h(
        "div",
        { class: "hx-quick", role: "group", "aria-label": "Top teams" },
        ...byResume.slice(0, 8).map((t) =>
          h(
            "button",
            { type: "button", class: t.id === me.id ? "on" : "", "aria-pressed": t.id === me.id, title: t.school, "aria-label": t.school, onclick: () => set({ id: t.id }) },
            logo(ctx.teams.get(t.id), 34),
          ),
        ),
      ),
      h("label", { class: "hx-any" }, h("span", {}, "Any team"), select),
    );
  };

  // ---- the three numbers as tabs ----
  const tabs = (me: RankedTeam) => {
    const div = ctx.ranked.filter((t) => t.classification === me.classification).length;
    const items: [HowMetric, string, string, string, string][] = [
      ["resume", "Résumé", (me.resume ?? 0).toFixed(1), `#${me.resumeRank} of ${div}`, "Earned"],
      ["quality", "Quality", (me.height ?? 0).toFixed(1), `#${rankLabel(me.rank, me.tied)} of ${ctx.ranked.length}`, "Strength"],
      ["schedule", "Schedule", `#${me.scheduleRank}`, `of ${div}`, "Difficulty"],
    ];
    return h(
      "div",
      { class: "hx-tabs", role: "tablist", "aria-label": "Pick a number" },
      ...items.map(([m, name, value, rank, what]) =>
        h(
          "button",
          { type: "button", role: "tab", "aria-selected": m === metric, class: m === metric ? "on" : "", onclick: () => set({ metric: m }) },
          h("span", { class: "hx-what" }, what),
          h("b", {}, value),
          h("span", { class: "hx-name" }, name),
          h("small", {}, rank),
        ),
      ),
    );
  };

  // ---- the story for one number ----
  const story = (me: RankedTeam) => {
    const lines = breakdown(ctx, me.id).lines.sort((a, b) => a.edge.week - b.edge.week || a.edge.gameId - b.edge.gameId);
    const head =
      metric === "quality" ? `How strong is ${me.school}?` : metric === "resume" ? `What has ${me.school} earned?` : `How hard was ${me.school}'s schedule?`;
    const steps =
      metric === "quality" ? qualitySteps(me, lines) : metric === "resume" ? resumeSteps(me, lines) : scheduleSteps(me, lines);
    return h("section", { class: "hx-story", role: "tabpanel" }, h("h3", {}, head), h("div", { class: "hx-steps" }, ...steps));
  };

  const result = (won: boolean, l: { edge: { winnerPoints: number; loserPoints: number } }) =>
    h("span", { class: `hx-res ${won ? "w" : "l"}` }, won ? `W ${l.edge.winnerPoints}–${l.edge.loserPoints}` : `L ${l.edge.loserPoints}–${l.edge.winnerPoints}`);

  // Quality: springs, diminishing margins, strength -> 0-100.
  const qualitySteps = (me: RankedTeam, lines: ReturnType<typeof breakdown>["lines"]) => {
    const strength = me.strength ?? 0;
    const rows = lines
      .map((l) => {
        const os = l.opponent.strength ?? 0;
        const gap = l.margin >= 1 ? marginGap(l.margin) : 0;
        return { l, os, says: l.won ? os + gap : os - gap };
      })
      .sort((a, b) => b.os - a.os);
    const vals = rows.flatMap((r) => [r.os, r.says]).concat(strength);
    const span = Math.max(...vals) - Math.min(...vals) || 1;
    const lo = Math.min(...vals) - span * 0.06,
      hi = Math.max(...vals) + span * 0.06;
    const X = (v: number) => `${(((v - lo) / (hi - lo)) * 100).toFixed(2)}%`;
    const stepSize = span > 3000 ? 1000 : 500;
    const ticks: number[] = [];
    for (let v = Math.ceil(lo / stepSize) * stepSize; v <= hi; v += stepSize) ticks.push(v);
    const springs = h(
      "div",
      { class: "hx-springs" },
      h("div", { class: "hx-me", style: `--f:${(strength - lo) / (hi - lo)}` }, h("span", {}, `${me.abbreviation || me.school} ${fmt(strength)}`)),
      ...rows.map((r) =>
        h(
          "div",
          { class: "hx-row" },
          h("span", { class: "hx-lab" }, logo(ctx.teams.get(r.l.opponent.id), 22, { lazy: true }), result(r.l.won, r.l)),
          h(
            "span",
            { class: "hx-track" },
            h("i", { class: `seg ${r.l.won ? "w" : "l"}`, style: `left:${X(Math.min(r.os, r.says))};width:calc(${X(Math.max(r.os, r.says))} - ${X(Math.min(r.os, r.says))})` }),
            h("i", { class: "dot", style: `left:${X(r.os)}` }),
            h("i", { class: `tick ${r.l.won ? "w" : "l"}`, style: `left:${X(r.says)}` }),
          ),
        ),
      ),
      h("div", { class: "hx-row axis" }, h("span", {}), h("span", { class: "hx-track" }, ...ticks.map((v) => h("small", { style: `left:${X(v)}` }, fmt(v))))),
    );
    const key = h(
      "div",
      { class: "hx-key" },
      h("span", {}, h("i", { class: "k-dot" }), "Opponent"),
      h("span", {}, h("i", { class: "k-seg w" }), "Win pushes up"),
      h("span", {}, h("i", { class: "k-seg l" }), "Loss pulls down"),
    );

    // what each extra point of margin is worth, with where this team's games ended
    const W = 320, H = 176, L = 30, R = 312, T = 22, B = 140;
    const maxM = Math.max(35, Math.ceil(Math.max(...lines.map((l) => l.margin)) / 7) * 7);
    const worth = (m: number) => marginGap(m) - (m > 1 ? marginGap(m - 1) : 0);
    const bw = (R - L) / maxM;
    const xs = (m: number) => L + (m - 0.5) * bw, ys = (v: number) => B - (v / 100) * (B - T);
    const curve = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "hx-svg", role: "img", "aria-label": "What each extra point of winning margin is worth" });
    for (const v of [0, 50, 100]) {
      curve.append(svg("line", { x1: L, y1: ys(v), x2: R, y2: ys(v), class: v ? "ax dash" : "ax" }));
      const t = svg("text", { x: L - 5, y: ys(v) + 3, "text-anchor": "end", class: "lbl" });
      t.textContent = String(v);
      curve.append(t);
    }
    const marks = [1, 7, 14, 28].filter((m) => m <= maxM);
    for (let m = 1; m <= maxM; m++)
      curve.append(svg("rect", { x: L + (m - 1) * bw + 0.6, y: ys(worth(m)), width: Math.max(0.8, bw - 1.2), height: B - ys(worth(m)), rx: 1, class: marks.includes(m) ? "pbar on" : "pbar" }));
    for (const m of marks) {
      const t = svg("text", { x: xs(m), y: ys(worth(m)) - 5, "text-anchor": "middle", class: "val" });
      t.textContent = String(Math.round(worth(m)));
      curve.append(t);
    }
    for (let m = 7; m <= maxM; m += 7) {
      const t = svg("text", { x: xs(m), y: B + 13, "text-anchor": "middle", class: "lbl" });
      t.textContent = `${m}th`;
      curve.append(t);
    }
    const first = svg("text", { x: xs(1), y: B + 13, "text-anchor": "middle", class: "lbl" });
    first.textContent = "1st";
    const xl = svg("text", { x: R, y: H - 2, "text-anchor": "end", class: "lbl" });
    xl.textContent = "point of the margin";
    curve.append(first, xl);
    for (const l of lines)
      curve.append(svg("path", { d: `M${xs(l.margin)},${B + 17} l-4,6 h8 z`, class: l.won ? "pt w" : "pt l" }));

    // strength -> quality curve
    const S = Math.max(2500, Math.ceil(Math.abs(strength) / 500) * 500 + 500);
    const sx = (s: number) => L + ((s + S) / (2 * S)) * (R - L), qy = (v: number) => B - v * (B - T);
    const logi = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "hx-svg", role: "img", "aria-label": "Quality by strength" });
    let d2 = "";
    for (let s = -S; s <= S; s += S / 60) d2 += `${d2 ? " L" : "M"}${sx(s).toFixed(1)},${qy(quality(s, scale)).toFixed(1)}`;
    logi.append(
      svg("line", { x1: L, y1: B, x2: R, y2: B, class: "ax" }),
      svg("line", { x1: sx(0), y1: T, x2: sx(0), y2: B, class: "ax dash" }),
      svg("path", { d: d2, class: "curve" }),
      svg("line", { x1: sx(strength), y1: qy(quality(strength, scale)), x2: sx(strength), y2: B, class: "guide" }),
      svg("circle", { cx: sx(strength), cy: qy(quality(strength, scale)), r: 6, class: "me" }),
    );
    const lab = (x: number, y: number, s: string, cls = "lbl", anchor = "middle") => {
      const t = svg("text", { x, y, "text-anchor": anchor, class: cls });
      t.textContent = s;
      logi.append(t);
    };
    lab(sx(0), B + 14, "average team");
    const qv = quality(strength, scale);
    if (qv > 0.5) lab(sx(strength) - 10, qy(qv) + 24, (me.height ?? 0).toFixed(1), "big", "end");
    else lab(sx(strength) + 10, qy(qv) - 10, (me.height ?? 0).toFixed(1), "big", "start");
    lab(L - 4, qy(1) + 4, "100", "lbl", "end");
    lab(L - 4, qy(0.5) + 4, "50", "lbl", "end");
    lab(L - 4, B + 4, "0", "lbl", "end");

    const sum = rows.reduce((s, r) => s + r.says, 0);
    return [
      step(1, "Every game sets a target", h("div", {}, key, h("div", { class: "hx-scroll" }, springs)),
        h("span", {}, "Opponent's strength, plus the margin's pull after a win (minus after a loss). ", h("b", {}, `${me.school} settles at the average: ${fmt(strength)}.`)), true),
      step(2, "Each extra point is worth less", curve,
        h("span", {}, "The 1st point of a win is worth 100, the 14th about 39, the 28th about 33. ", h("b", {}, "▲ marks where each game ended."), " Total pull = 100 × margin^0.75.")),
      step(3, "Strength becomes 0–100", logi,
        h("span", {}, `${fmt(sum)} ÷ (${rows.length} + ${shrink}) = ${fmt(strength)} → `, h("b", {}, `beats an average team ${(me.height ?? 0).toFixed(1)}% of the time`))),
    ];
  };

  // Résumé: a top-25 team plays the schedule; how often does it do worse?
  const resumeSteps = (me: RankedTeam, lines: ReturnType<typeof breakdown>["lines"]) => {
    const bench = breakdown(ctx, me.id).bench;
    const rings = h(
      "div",
      { class: "hx-rings" },
      ...lines.map((l) => {
        const C = 2 * Math.PI * 24;
        const ring = svg("svg", { viewBox: "0 0 60 60", class: "hx-ring", "aria-hidden": "true" });
        ring.append(
          svg("circle", { cx: 30, cy: 30, r: 24, class: "bg" }),
          svg("circle", { cx: 30, cy: 30, r: 24, class: "fg", "stroke-dasharray": `${(l.chance * C).toFixed(1)} ${C.toFixed(1)}`, transform: "rotate(-90 30 30)" }),
        );
        return h(
          "div",
          { class: "hx-ringitem", title: `${l.opponent.school}: ${benchName(ctx).short} wins ${pct(l.chance)}` },
          h("div", { class: "hx-ringwrap" }, ring, h("b", {}, pct(l.chance))),
          logo(ctx.teams.get(l.opponent.id), 22, { lazy: true }),
          result(l.won, l),
        );
      }),
    );
    const wins = lines.filter((l) => l.won).length;
    const dist = winDistribution(lines.map((l) => l.chance));
    const n = lines.length;
    const top = Math.max(...dist);
    const worse = dist.slice(0, wins).reduce((a, b) => a + b, 0),
      same = dist[wins] ?? 0;
    const hist = h(
      "div",
      { class: "hx-hist", style: `--n:${dist.length}` },
      ...dist.map((v, k) =>
        h(
          "span",
          { class: `hb ${k < wins ? "worse" : k === wins ? "same" : "better"}`, title: `${k}-${n - k}: ${pct(v, 1)}` },
          k === wins ? h("em", {}, pct(v, 1)) : "",
          h("i", { style: `height:${Math.max(2, (v / top) * 100)}%` }),
          h("small", {}, `${k}-${n - k}`),
        ),
      ),
    );
    const divN = ctx.ranked.filter((t) => t.classification === me.classification).length;
    const eq = h(
      "div",
      { class: "hx-eq" },
      h("span", { class: "tile worse" }, h("b", {}, pct(worse, 1)), h("small", {}, `worse than ${record(me)}`)),
      h("span", { class: "op" }, "+ ½ ×"),
      h("span", { class: "tile same" }, h("b", {}, pct(same, 1)), h("small", {}, `also ${record(me)}`)),
      h("span", { class: "op" }, "="),
      h("span", { class: "tile total" }, h("b", {}, (me.resume ?? 0).toFixed(1)), h("small", {}, `#${me.resumeRank} of ${divN}`)),
    );
    return [
      step(1, `${benchName(ctx).cap} plays ${me.school}'s games`, rings, `Its chance to win each one (${benchName(ctx).note}, strength ${fmt(bench)}). Margins don't matter here.`, true),
      step(2, "Every record it could finish with", hist, h("span", {}, "Shaded: worse than ", h("b", {}, record(me)), ".")),
      step(3, "How often it does worse", eq, `Résumé = worse + half of ties. Close to 100 means ${benchName(ctx).short} would rarely match it.`),
    ];
  };

  // Schedule: an average team plays it; expected wins; compared with everyone.
  const scheduleSteps = (me: RankedTeam, lines: ReturnType<typeof breakdown>["lines"]) => {
    const opp = lines.map((l) => l.opponentStrength);
    const sb = scheduleBenchmark(me.schedule ?? 0, opp, scale);
    const ps = lines.map((l) => ({ l, p: quality(sb - l.opponentStrength, scale) })).sort((a, b) => a.p - b.p);
    const cols = h(
      "div",
      { class: "hx-cols", style: `--n:${ps.length}` },
      ...ps.map(({ l, p }) =>
        h(
          "span",
          { class: "col", title: `${l.opponent.school}: an average team wins ${pct(p)}` },
          h("small", {}, pct(p)),
          h("span", { class: "well" }, h("i", { style: `height:${p * 100}%` })),
          logo(ctx.teams.get(l.opponent.id), 22, { lazy: true }),
        ),
      ),
    );
    const coins = h(
      "div",
      { class: "hx-coins" },
      ...ps.map(({ p }) => h("span", {}, h("i", { style: `height:${p * 100}%` }))),
    );
    const total = h("div", { class: "hx-total" }, h("b", {}, (me.schedule ?? 0).toFixed(2)), h("span", {}, `expected wins in ${lines.length} games`));
    const peers = ctx.ranked.filter((t) => t.classification === me.classification && t.schedule !== null && t.wins + t.losses > 0);
    const share = (t: RankedTeam) => (t.schedule ?? 0) / (t.wins + t.losses);
    const lo = Math.min(...peers.map(share)),
      hi = Math.max(...peers.map(share));
    const X = (v: number) => `${(((v - lo) / (hi - lo || 1)) * 100).toFixed(2)}%`;
    const strip = h(
      "div",
      { class: "hx-strip" },
      h("div", { class: "line" }, ...peers.map((t, i) => h("i", { class: t.id === me.id ? "me" : "", style: `left:${X(share(t))};top:${(i % 3) * 7 + 4}px` }))),
      h("div", { class: "hx-pin", style: `left:${X(share(me))}` }, logo(ctx.teams.get(me.id), 30), h("b", {}, `#${me.scheduleRank}`)),
      h("div", { class: "ends" }, h("span", {}, "← Harder"), h("span", {}, "Easier →")),
    );
    return [
      step(1, `An average team plays ${me.school}'s games`, cols, "Its chance to win each one, hardest first.", true),
      step(2, "Add them up", h("div", {}, coins, total), "Fewer expected wins means a harder schedule."),
      step(3, `Against every ${ctx.entry.league ? "" : me.classification.toUpperCase() + " "}schedule`, strip, `#${me.scheduleRank} hardest of ${peers.length}, per game played.`),
    ];
  };

  draw();
  return root;
}
