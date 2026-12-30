import { randomUUID } from "node:crypto";
import type { AppDatabase } from "../storage/db";
import { prepared } from "../storage/statements";

export const BOARD_NOTE_MAX_CHARS = 4000;
export const BOARD_SEARCH_MAX_RESULTS = 30;

export type BoardNote = {
  id: string;
  version: number;
  author: string;
  body: string;
  /** Its latest version was posted or edited by a worker since retired, so its claim may no longer hold. */
  stale: boolean;
  createdAt: number;
};

type Row = {
  id: string;
  version: number;
  scope: string;
  author: string;
  body: string;
  deleted: number;
  stale: number;
  created_at: number;
};

const toNote = (row: Row): BoardNote => ({
  id: row.id,
  version: row.version,
  author: row.author,
  body: row.body,
  stale: row.stale === 1,
  createdAt: row.created_at,
});

/**
 * The task board (primitives/task-board.md): short notes the workers of one task tree share.
 * A tree's scope is the root of its parent chain, so a program's parts and every task under one
 * parent read and write the same notes, and another tree's notes never show. This class is the
 * `board_notes` table's one writer.
 */
export class BoardNotes {
  constructor(
    private readonly db: AppDatabase,
    private readonly parentOf: (taskId: string) => string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** The root of a task's parent chain; a task with no parent is its own tree. */
  scopeOf(taskId: string): string {
    let id = taskId;
    const seen = new Set<string>();
    for (let parent = this.parentOf(id); parent && !seen.has(parent); parent = this.parentOf(id)) {
      seen.add(id);
      id = parent;
    }
    return id;
  }

  post(author: string, body: string): BoardNote {
    const text = this.checked(body);
    const id = `bn-${randomUUID().slice(0, 8)}`;
    this.insert(id, 1, this.scopeOf(author), author, text);
    return { id, version: 1, author, body: text, stale: false, createdAt: this.now() };
  }

  /** Adds a version by any worker in the note's tree and keeps the earlier ones. */
  edit(author: string, id: string, body: string): BoardNote {
    const text = this.checked(body);
    const scope = this.scopeOf(author);
    const latest = this.latestOf(id, scope);
    const version = latest.version + 1;
    this.insert(id, version, scope, author, text);
    return { id, version, author, body: text, stale: false, createdAt: this.now() };
  }

  /** Hides the note from search; its versions stay. */
  delete(author: string, id: string): void {
    this.latestOf(id, this.scopeOf(author));
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "UPDATE board_notes SET deleted = 1 WHERE id = ?",
    ).run(id);
  }

  /**
   * Marks stale the notes whose latest version a retired worker wrote; a later edit by anyone
   * else adds a fresh version. Returns how many it marked.
   */
  markStale(author: string): number {
    return prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `UPDATE board_notes AS b SET stale = 1
       WHERE b.author = ? AND b.deleted = 0 AND b.stale = 0
         AND b.version = (SELECT MAX(version) FROM board_notes WHERE id = b.id)`,
    ).run(author).changes;
  }

  /**
   * The latest version of each note in the author's tree, newest first, whose body contains `query`
   * (any case); an empty query matches every note. `more` counts matches past the result limit.
   */
  search(taskId: string, query: string): { notes: BoardNote[]; more: number } {
    const needle = query.trim().toLowerCase();
    const rows = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      `SELECT b.* FROM board_notes b
       WHERE b.scope = ? AND b.deleted = 0
         AND b.version = (SELECT MAX(version) FROM board_notes WHERE id = b.id)
       ORDER BY b.created_at DESC, b.rowid DESC`,
    ).all(this.scopeOf(taskId)) as Row[];
    const matches = rows.filter((row) => !needle || row.body.toLowerCase().includes(needle));
    return {
      notes: matches.slice(0, BOARD_SEARCH_MAX_RESULTS).map(toNote),
      more: Math.max(0, matches.length - BOARD_SEARCH_MAX_RESULTS),
    };
  }

  /** Every version of a note in the author's tree, oldest first, deleted ones included. */
  history(taskId: string, id: string): BoardNote[] {
    return (
      prepared(
        this.db,
        // i18n-exempt: SQL, never shown to a person
        "SELECT * FROM board_notes WHERE id = ? AND scope = ? ORDER BY version",
      ).all(id, this.scopeOf(taskId)) as Row[]
    ).map(toNote);
  }

  private checked(body: string): string {
    const text = body.trim();
    if (!text) throw new Error("A board note needs a body.");
    if (text.length > BOARD_NOTE_MAX_CHARS)
      throw new Error(
        `A board note holds at most ${BOARD_NOTE_MAX_CHARS} characters; this one has ${text.length}. Post the summary and name where the detail lives.`,
      );
    return text;
  }

  private latestOf(id: string, scope: string): Row {
    const row = prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "SELECT * FROM board_notes WHERE id = ? AND scope = ? ORDER BY version DESC LIMIT 1",
    ).get(id, scope) as Row | undefined;
    if (!row)
      throw new Error(`No board note ${id} in this task tree; search the board for its id.`);
    if (row.deleted) throw new Error(`Board note ${id} was deleted.`);
    return row;
  }

  private insert(id: string, version: number, scope: string, author: string, body: string): void {
    prepared(
      this.db,
      // i18n-exempt: SQL, never shown to a person
      "INSERT INTO board_notes (id, version, scope, author, body, deleted, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
    ).run(id, version, scope, author, body, this.now());
  }
}

export function boardNoteLine(note: BoardNote, authorKey: string | undefined): string {
  // i18n-exempt: served to the crew in English
  const stale = note.stale ? " (stale: its author is retired)" : "";
  // i18n-exempt: served to the crew in English
  return `${note.id} v${note.version} by ${authorKey ?? note.author}${stale}: ${note.body}`;
}

/** The board as one tool result: each note's latest version, with how many more matched past the limit. */
export function boardSearchText(
  found: { notes: BoardNote[]; more: number },
  line: (note: BoardNote) => string,
): string {
  // i18n-exempt: served to the crew in English
  if (found.notes.length === 0) return "No board notes match.";
  // i18n-exempt: served to the crew in English
  const more = found.more > 0 ? `\n${found.more} more match; narrow the query to see them.` : "";
  return found.notes.map(line).join("\n") + more;
}
