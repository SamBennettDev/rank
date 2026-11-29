import { describe, expect, it } from "vitest";
import { type EspnGame, type EspnPlay, espnBox, espnRows, scoresAfter } from "../scripts/espn-api";
import { sequence } from "../scripts/plays-sequence";

// A small ESPN game in the compact shape scripts/espn-api.ts stores: Home (1) receives,
// throws a touchdown whose points ESPN posted one play early, Away (2) throws an interception
// that has no return (so the interceptor is only in the text), Home then fumbles on a sack.
let seq = 0;
const play = (p: Partial<EspnPlay> & Pick<EspnPlay, "type" | "typeText">): EspnPlay => ({
  id: String(++seq),
  seq: String(seq),
  text: "",
  period: 1,
  home: 0,
  away: 0,
  scoring: false,
  yards: 0,
  who: [],
  sides: [],
  ...p,
});
const offense = (team: string) => [`offense:${team}`, `defense:${team === "1" ? "2" : "1"}`];
const game: EspnGame = {
  id: "9",
  plays: [
    play({ type: "70", typeText: "Coin Toss", start: { down: 0, distance: 0, ytg: 0, team: "1" } }),
    play({ type: "53", typeText: "Kickoff", start: { down: 1, distance: 10, ytg: 65, team: "2" }, sides: offense("1"), who: [{ id: "20", type: "kicker", order: 1 }] }),
    play({ type: "5", typeText: "Rush", text: "#5 A.Back rush for 6 yards", start: { down: 1, distance: 10, ytg: 75, team: "1" }, yards: 6, sides: offense("1"), who: [{ id: "10", type: "rusher", order: 1, pos: "9" }, { id: "21", type: "tackler", order: 2 }] }),
    // ESPN already shows 7–0 here, one play before the touchdown.
    play({ type: "3", typeText: "Pass Incompletion", text: "#1 Q.Back pass incomplete to #8 W.Out", home: 7, start: { down: 2, distance: 4, ytg: 69, team: "1" }, sides: offense("1"), who: [{ id: "11", type: "passer", order: 1, pos: "8" }, { id: "12", type: "receiver", order: 2 }, { id: "22", type: "passDefender", order: 3 }] }),
    play({ type: "21", typeText: "Timeout", home: 7, start: { down: 3, distance: 4, ytg: 69, team: "1" } }),
    play({ type: "67", typeText: "Passing Touchdown", text: "#1 Q.Back pass complete to #8 W.Out for 69 yards TOUCHDOWN", home: 7, scoring: true, yards: 69, start: { down: 3, distance: 4, ytg: 69, team: "1" }, sides: offense("1"), who: [{ id: "11", type: "passer", order: 1 }, { id: "12", type: "receiver", order: 2 }, { id: "11", type: "patScorer", order: 3 }] }),
    play({ type: "53", typeText: "Kickoff", home: 7, start: { down: 1, distance: 10, ytg: 65, team: "1" }, sides: offense("2") }),
    play({ type: "63", typeText: "Interception", text: "#2 R.Arm pass intercepted by #24 C.Back at the 40", home: 7, start: { down: 1, distance: 10, ytg: 75, team: "2" }, sides: offense("2"), who: [{ id: "30", type: "passer", order: 1 }] }),
    play({ type: "29", typeText: "Fumble Recovery (Opponent)", text: "#1 Q.Back sacked, fumbled, recovered by #9", home: 7, start: { down: 1, distance: 10, ytg: 60, team: "1" }, yards: -8, sides: offense("1"), who: [{ id: "11", type: "passer", order: 1 }, { id: "31", type: "sackedBy", order: 2 }, { id: "11", type: "fumbler", order: 3 }] }),
    play({ type: "8", typeText: "Penalty", text: "PENALTY False Start. NO PLAY", home: 7, start: { down: 1, distance: 10, ytg: 32, team: "2" }, sides: offense("2"), who: [{ id: "32", type: "penalized", order: 1 }] }),
  ],
  box: [
    { team: "1", stats: [{ name: "defensive", keys: ["totalTackles", "soloTackles", "sacks", "tacklesForLoss", "passesDefended", "hurries", "defensiveTouchdowns"], athletes: [{ id: "24", name: "Cee Back", jersey: "24", stats: ["5", "3", "0", "1", "1", "2", "0"] }] }] },
    { team: "2", stats: [{ name: "passing", keys: ["completions/passingAttempts"], athletes: [{ id: "30", name: "Rex Arm", jersey: "2", stats: ["0/1"] }] }] },
  ],
};

describe("ESPN play-by-play", () => {
  it("moves a score posted a play early onto the scoring play", () => {
    const plays = game.plays.filter((p) => !["70", "21"].includes(p.type));
    const after = scoresAfter(plays);
    expect(after.map((s) => s[0])).toEqual([0, 0, 0, 7, 7, 7, 7, 7]);
  });

  it("reads plays into cfbfastR-style rows", () => {
    const rows = espnRows(game, 1, 2);
    expect(rows.map((r) => r.play_type)).toEqual([
      "Kickoff", "Rush", "Pass Incompletion", "Passing Touchdown", "Kickoff", "Interception",
      "Fumble Recovery (Opponent)", "Penalty",
    ]);
    const [kick, rush, inc, td, , int, fumble, penalty] = rows;
    // Kickoffs belong to the receiving team, as in cfbfastR.
    expect(kick!.pos_team).toBe("1");
    expect(rush).toMatchObject({ rush: true, pass: false, rush_player_id: "10", position_rush: "RB", down: 1, distance: 10, yards_to_goal: 75, yards_gained: 6 });
    expect(inc).toMatchObject({ pass: true, completion: false, pass_attempt: true, target: true, pass_breakup_player_id: "22", pos_team_score: 0 });
    expect(td).toMatchObject({ pass: true, completion: true, pass_td: true, touchdown: true, pos_team_score: 7, reception_player_id: "12" });
    // No return, so the interceptor comes from "#24" and the box score.
    expect(int).toMatchObject({ int: true, pass: true, pass_attempt: true, interception_player_id: "24", interception_player: "Cee Back" });
    // A fumble on a sack is a pass play and a sack.
    expect(fumble).toMatchObject({ pass: true, sack: true, rush: false, sack_player_id: "31", completion_player_id: "11" });
    expect(penalty!.penalty_no_play).toBe(true);
  });

  it("sequences into plays with scores and next scores", () => {
    const plays = sequence(espnRows(game, 1, 2), true);
    const td = plays.find((p) => p.passTd)!;
    expect(td.scored).toBe(7);
    expect(td.scoredByOffense).toBe(true);
    expect(plays[1]!.nextScore).toBe(7);
    expect(plays.find((p) => p.int)!.who.interceptor?.id).toBe("24");
  });

  it("reads the box score", () => {
    const box = espnBox(game);
    expect(box.defense).toEqual([{ team: 1, id: "24", tackles: 5, solo: 3, tfl: 1, hurries: 2 }]);
    expect(box.people.get("30")).toEqual({ name: "Rex Arm", jersey: "2", team: 2 });
  });
});
