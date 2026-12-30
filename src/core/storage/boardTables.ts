/**
 * The task board's notes: one row per version of a note, scoped to the root task of a program or
 * parent tree. `deleted` is set on every version of a note at once. `BoardNotes` is the only writer.
 */
// i18n-exempt: SQL, never shown to a person
export const BOARD_TABLES = `
  CREATE TABLE board_notes (
    id TEXT NOT NULL,
    version INTEGER NOT NULL,
    scope TEXT NOT NULL,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (id, version)
  );
  CREATE INDEX board_notes_scope ON board_notes (scope);
`;
