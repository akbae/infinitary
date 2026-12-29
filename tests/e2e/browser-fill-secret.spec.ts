import { createServer } from "node:http";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { BrowserAnswer } from "../../src/core/browser/crewmateCommands";
import type { CrewmateBrowser } from "../../src/core/browser/taskBrowsers";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRETS_WORDS } from "../../src/shared/secrets";
import { cardBody } from "./frames";
import { savedText } from "./savedText";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { shownEntry } from "./stack";
import { closeSite } from "./taskBrowser";
import { focusOn, pressKey } from "./windowKeys";

// INFI-89's ask: "can you figure out how to update infinitary to support this" - a task's browser
// signs in with a password kept in Secrets, and the task never reads it.
// Data: a sign-in page on this computer that reports what its password field holds, an invented
// value, and the real app over `launchSecrets`' disposable custody. Completion: the page holds the
// value after the captain's yes, and no saved file, card, answer or model call holds it.
const TASK = { id: "fill-secret-proof-task", title: "Sign in to the staging site" };
const VALUE = "invented_fill_value_7731_password";
const PAGE = `<!doctype html><html><head><title>Sign in</title></head><body>
<label>User <input id="user"></label>
<label>Password <input id="pass" type="password"></label>
<script>
document.getElementById("pass").addEventListener("input", (event) =>
  fetch("/seen", { method: "POST", body: event.target.value }));
</script></body></html>`;

test("a kept password goes into the sign-in page's password field and nowhere else", async () => {
  test.setTimeout(180_000);
  const seen: string[] = [];
  const server = createServer((req, res) => {
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        seen.push(body);
        res.end("ok");
      });
      return;
    }
    res.setHeader("content-type", "text/html");
    res.end(PAGE);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no site address");
  const url = `http://127.0.0.1:${address.port}/`;
  const launched = await launchSecrets();
  const { app, page, userDataDir } = launched;
  const transcript: BrowserAnswer[] = [];
  try {
    const ref = await app.evaluate(
      async (_electron, { task, value }) => {
        const services = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services;
        const view = await services.secrets.put({
          label: "Staging password",
          environment: "",
          value,
          expectedVersion: 0,
          expectedRevision: null,
        });
        services.tasks.create({ ...task, prompt: task.title, repoId: null });
        return view.entries.find((entry) => entry.label === "Staging password")?.ref ?? "";
      },
      { task: TASK, value: VALUE },
    );
    expect(ref).not.toBe("");

    const call = async (method: keyof CrewmateBrowser, input: unknown): Promise<BrowserAnswer> => {
      const answer = await app.evaluate(
        async (_electron, args) => {
          const services = (globalThis as SecretsJourneyGlobal).secretsJourney.core.services;
          const driver = services.browsers?.forTask(args.task);
          if (!driver) throw new Error("No task browsers in the isolated app.");
          const invoke = driver[args.method] as (input: unknown) => Promise<unknown>;
          return (await invoke.call(driver, args.input)) as BrowserAnswer;
        },
        { task: TASK.id, method, input },
      );
      transcript.push(answer);
      return answer;
    };
    const passwordRef = async () => {
      const outline = await call("inspect", {});
      const found = outline.text
        .split("\n")
        .find((line) => line.includes("Password"))
        ?.match(/\[(g\d+:e\d+)\]/)?.[1];
      expect(found, outline.text).toBeTruthy();
      return found as string;
    };
    const userRef = async () => {
      const outline = await call("inspect", {});
      return outline.text
        .split("\n")
        .find((line) => line.includes("User"))
        ?.match(/\[(g\d+:e\d+)\]/)?.[1] as string;
    };

    await call("navigate", { url });
    const field = await passwordRef();

    await test.step("a plain text field is refused and nothing is typed", async () => {
      const refused = await call("fillSecret", {
        ref: await userRef(),
        secret: ref,
        reason: "Sign in to staging",
      });
      expect(refused.refused).toBe("refused");
      expect(seen).toEqual([]);
    });

    await test.step("with no saved decision it waits, and the captain's Always allow fills the field", async () => {
      const waiting = await call("fillSecret", {
        ref: field,
        secret: ref,
        reason: "Sign in to staging",
      });
      expect(waiting.text).toContain("Nothing was filled");
      expect(seen).toEqual([]);
      const always = shownEntry(page).getByRole("button", {
        name: SECRETS_WORDS.always,
        exact: true,
      });
      await expect(always).toBeVisible();
      const title = `Give the Staging password secret to \u201c${TASK.title}\u201d?`;
      const body = cardBody(page, title).locator("body");
      await expect(body).toContainText(new URL(url).origin);
      await expect(body).toContainText(m.secretsFillUseOperation());
      await expect(body).not.toContainText(VALUE);
      await focusOn(always);
      await pressKey(always, "Enter");
      await expect.poll(() => seen.at(-1)).toBe(VALUE);
    });

    await test.step("under that saved decision the next fill happens within the command", async () => {
      const again = await call("fillSecret", {
        ref: await passwordRef(),
        secret: ref,
        reason: "Sign in again",
      });
      expect(again.text).toContain("Filled");
      expect(again.page?.signedIn).toBe(true);
    });

    expect(JSON.stringify(transcript)).not.toContain(VALUE);
    const saved = savedText(userDataDir);
    expect(
      saved.filter(({ file }) => file.startsWith(join(userDataDir, "secrets", "values"))),
    ).toHaveLength(1);
    for (const { file, text } of saved) {
      expect(text, file).not.toContain(VALUE);
      expect(text, file).not.toContain(Buffer.from(VALUE).toString("base64"));
    }
  } finally {
    await app.evaluate(() =>
      (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.browsers?.closeAll(),
    );
    await launched.close();
    await closeSite(server);
  }
});
