import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import {
  BOARD_NOTE_MAX_CHARS,
  BOARD_SEARCH_MAX_RESULTS,
  boardNoteLine,
  boardSearchText,
} from "./boardNotes";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// The task board's approved plan (part a1-board-store-tools): edit keeps history, delete hides,
// two task trees stay isolated, and any worker in a tree edits any note, a retired worker's included.

function world() {
  const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
  const tree = (root: string) => {
    seedTask(tasks, { id: root, title: `${root} program`, status: "queued" });
    for (const part of ["a", "b"])
      seedTask(tasks, {
        id: `${root}-${part}`,
        title: `${root} part ${part}`,
        parentId: root,
        status: "queued",
      });
  };
  tree("p1");
  tree("p2");
  return tasks.board;
}

describe("task board", () => {
  it("keeps every version of an edited note and searches only the latest", () => {
    const board = world();
    const { id } = board.post("p1-a", "Claimed src/x.ts");
    board.edit("p1-b", id, "Claimed src/x.ts and src/y.ts");

    expect(board.history("p1-a", id).map((v) => [v.version, v.author, v.body])).toEqual([
      [1, "p1-a", "Claimed src/x.ts"],
      [2, "p1-b", "Claimed src/x.ts and src/y.ts"],
    ]);
    expect(board.search("p1", "claimed").notes.map((n) => [n.id, n.version])).toEqual([[id, 2]]);
    expect(board.search("p1", "SRC/Y").notes).toHaveLength(1);
    expect(board.search("p1", "missing").notes).toEqual([]);
  });

  it("hides a deleted note from search, keeps its versions and refuses a later edit", () => {
    const board = world();
    const { id } = board.post("p1-a", "stale claim");
    board.delete("p1-b", id);

    expect(board.search("p1-a", "").notes).toEqual([]);
    expect(board.history("p1-a", id)).toHaveLength(1);
    expect(() => board.edit("p1-a", id, "again")).toThrow(/deleted/);
  });

  it("keeps two task trees apart, and a worker without a parent is its own tree", () => {
    const board = world();
    const { id } = board.post("p1-a", "only for p1");
    board.post("p2-a", "only for p2");

    expect(board.search("p2-b", "").notes.map((n) => n.body)).toEqual(["only for p2"]);
    expect(() => board.edit("p2-a", id, "hijack")).toThrow(/No board note/);
    expect(() => board.delete("p2-a", id)).toThrow(/No board note/);
    expect(board.search("p1", "").notes.map((n) => n.body)).toEqual(["only for p1"]);
  });

  it("reads a retired worker's note and lets another worker edit it", () => {
    const board = world();
    const { id } = board.post("p1-a", "left by a finished worker");
    board.edit("p1", id, "program took it over");
    expect(board.search("p1-b", "").notes[0]?.body).toBe("program took it over");
  });

  // INFI-93 part b1: retiring a worker marks its open claims stale on the board.
  it("marks stale the notes a retired worker wrote last, and a later edit by anyone else makes them fresh", () => {
    const board = world();
    const say = (note: Parameters<typeof boardNoteLine>[0]) => boardNoteLine(note, "INF-7");
    const claim = board.post("p1-a", "Claimed src/x.ts");
    const taken = board.post("p1-b", "Claimed src/y.ts");
    board.edit("p1-a", taken.id, "p1-a now holds src/y.ts");
    const gone = board.post("p1-a", "Claimed and released src/z.ts");
    board.delete("p1-b", gone.id);
    const other = board.post("p2-a", "Another tree's claim");

    expect(board.markStale("p1-a")).toBe(2);
    expect(board.markStale("p1-a")).toBe(0);
    expect(board.search("p1-b", "").notes.map((n) => [n.id, n.stale])).toEqual([
      [taken.id, true],
      [claim.id, true],
    ]);
    expect(boardSearchText(board.search("p1-b", "x.ts"), say)).toBe(
      `${claim.id} v1 by INF-7 (stale: its author is retired): Claimed src/x.ts`,
    );
    expect(board.search("p2-a", "").notes.map((n) => [n.id, n.stale])).toEqual([[other.id, false]]);

    board.edit("p1-b", claim.id, "src/x.ts is free");
    expect(board.search("p1-b", "free").notes.map((n) => n.stale)).toEqual([false]);
  });

  it("refuses an empty or oversized body and caps one search's results", () => {
    const board = world();
    expect(() => board.post("p1-a", "  ")).toThrow(/needs a body/);
    expect(() => board.post("p1-a", "x".repeat(BOARD_NOTE_MAX_CHARS + 1))).toThrow(
      new RegExp(`${BOARD_NOTE_MAX_CHARS} characters`),
    );
    for (let n = 0; n < BOARD_SEARCH_MAX_RESULTS + 2; n += 1) board.post("p1-a", `note ${n}`);
    const found = board.search("p1-a", "note");
    expect([found.notes.length, found.more]).toEqual([BOARD_SEARCH_MAX_RESULTS, 2]);
  });

  it("words a search as one tool result with the latest version of each note", () => {
    const board = world();
    const { id } = board.post("p1-a", "first");
    board.edit("p1-b", id, "second");
    const say = (note: Parameters<typeof boardNoteLine>[0]) => boardNoteLine(note, "INF-7");

    expect(boardSearchText(board.search("p1-a", ""), say)).toBe(`${id} v2 by INF-7: second`);
    expect(boardSearchText(board.search("p1-a", "nothing"), say)).toBe("No board notes match.");
  });
});
