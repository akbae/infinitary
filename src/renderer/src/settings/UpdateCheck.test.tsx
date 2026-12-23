import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BySelfView } from "./UpdateCheck";

// INFI-26's approved plan, part self-update-when-idle: one switch on the
// Version row, off by default, shown only by a copy run from source.

const html = (on: boolean | undefined) =>
  renderToStaticMarkup(<BySelfView on={on} onChange={() => undefined} />);

describe("the Update by itself switch on the Version row", () => {
  it("is off until the person turns it on", () => {
    const row = html(false);
    expect(row).toContain("Update by itself when no work is running");
    expect(row).toMatch(/role="switch"[^>]*aria-checked="false"/);
  });

  it("shows on when the copy updates itself", () => {
    expect(html(true)).toMatch(/role="switch"[^>]*aria-checked="true"/);
  });

  it("is absent on an installed copy, which says nothing about it", () => {
    expect(html(undefined)).not.toContain("Update by itself");
  });
});
