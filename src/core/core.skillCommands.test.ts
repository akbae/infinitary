import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mockModelsJson } from "../../tests/e2e/mockModels";
import { type MockProviderServer, startMockProvider } from "../../tests/e2e/mockProvider";
import { sinceLastUser } from "../../tests/e2e/providerRequest";
import { fakeHost, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { SKILL_REQUEST_MARKER } from "./orchestrator/skillRequestNote";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

/**
 * Intent: the captain's ask to run a skill by typing /name in the message box
 * (INFI-34, part skill-commands). With Global instructions and skills on, a
 * message whose first word names one of their own skills reaches the first
 * mate with a [skill request] note carrying the skill's name and description;
 * with it off, or for a /word naming no skill, the words go as they were typed.
 */
const DESCRIPTION = "Keep the Mac running with the lid closed and undo it when the lid opens.";

describe("a /name message runs one of the captain's own skills", () => {
  let userDataDir: string;
  let home: string;
  let core: Core;
  let mock: MockProviderServer;
  const oldHome = process.env.HOME;
  const offline = process.env.PI_OFFLINE;

  beforeAll(async () => {
    process.env.PI_OFFLINE = "1";
    userDataDir = scratchDir("infinitary-core-skill-commands-");
    home = scratchDir("infinitary-skill-home-");
    const skill = join(home, ".claude", "skills", "keep-working");
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      `---\nname: keep-working\ndescription: ${DESCRIPTION}\n---\nRun pmset.\n`,
    );
    process.env.HOME = home;
    mock = await startMockProvider({ scenarios: [] });
    mkdirSync(join(userDataDir, "auth"), { recursive: true, mode: 0o700 });
    writeFileSync(join(userDataDir, "auth", "models.json"), mockModelsJson(mock.port));
    core = await startCore(fakeHost(userDataDir).host);
  }, 120_000);

  afterAll(async () => {
    await core?.dispose();
    await catalogRefreshesSettled();
    await mock?.close();
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    process.env.HOME = oldHome;
    if (offline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = offline;
  }, 30_000);

  async function served(words: string): Promise<string[]> {
    const from = mock.requestBodies().length;
    await core.dispatch("inf:converse", [words]);
    let found: string[] = [];
    await waitFor(() => {
      found = mock
        .requestBodies()
        .slice(from)
        .filter((body) => body.includes(words));
      return found.length > 0 && !core.services.firstmate.isBusy();
    }, 60_000);
    return found;
  }

  it("lists nothing while the switch is off, and sends /keep-working as plain words", async () => {
    core.services.settings.setPersonalResourcesEnabled(false);
    expect(await core.dispatch("inf:composer:commands", [])).toEqual([]);
    const bodies = await served("/keep-working until the build ends");
    expect(bodies.some((body) => sinceLastUser(body).user.includes(SKILL_REQUEST_MARKER))).toBe(
      false,
    );
  }, 120_000);

  it("serves the skill's name and description with the switch on, in any letter case", async () => {
    core.services.settings.setPersonalResourcesEnabled(true);
    expect(await core.dispatch("inf:composer:commands", [])).toEqual([
      { name: "keep-working", description: DESCRIPTION },
    ]);
    const bodies = await served("/Keep-Working while I close the lid");
    const note = bodies
      .map((body) => sinceLastUser(body).user)
      .find((user) => user.includes(SKILL_REQUEST_MARKER));
    expect(note).toContain("/keep-working");
    expect(note).toContain(DESCRIPTION);
  }, 120_000);

  it("sends a /word naming no skill as plain words", async () => {
    const bodies = await served("/nothing-like-it please");
    expect(bodies.some((body) => sinceLastUser(body).user.includes(SKILL_REQUEST_MARKER))).toBe(
      false,
    );
  }, 120_000);
});
