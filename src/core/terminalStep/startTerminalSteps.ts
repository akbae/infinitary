import { deviceRunsWork, isPhone } from "@shared/devices";
import {
  TERMINAL_HOME_ID,
  TERMINAL_STEP_ORDER,
  TERMINAL_STEP_STOP_ORDER,
  terminalStepResultSchema,
} from "@shared/terminalStep";
import { askedFromAView, askedFromHomeWindow, askingView } from "../askedFromAView";
import { askedFromTheCommand } from "../askedFromTheCommand";
import { listsChange } from "../connection/contractChanges";
import { TERMINAL_STEP, TERMINAL_STEP_HERE } from "../connection/terminalStepCompatibility";
import { askedInFrontOf } from "../devices/askedInFrontOf";
import type { DevicePairing } from "../devices/pairing";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { TypedWake } from "../orchestrator/wakes";
import type { WorkDevices } from "../placed/workDevices";
import { hostPlatform } from "../platform";
import type { SecretsSettings } from "../secrets/settings";
import { SudoPasswords } from "../secrets/sudoBroker";
import type { StandIns } from "../standIns";
import type { TaskService } from "../tasks/taskService";
import { runInTerminal, runUnattended, stopUnattended } from "./opener";
import { type TerminalStepComputer, TerminalSteps } from "./terminalSteps";

/**
 * Run in Terminal on the home (docs/required-actions.md, "A step that runs
 * in your terminal"): the computers a step may name - the home and each
 * paired computer that runs work, never a phone - the click's gate and
 * start, the home's own opener and the order to a computer that runs work.
 */
export function startTerminalSteps({
  homeName,
  tasks,
  supervisor,
  devices,
  workDevices,
  standIns,
  secrets,
  tell,
}: {
  homeName: () => string;
  tasks: TaskService;
  supervisor: Pick<CrewSupervisor, "cards" | "hostOps">;
  devices: Pick<DevicePairing, "list">;
  workDevices: Pick<WorkDevices, "ask" | "version">;
  standIns: Pick<StandIns, "terminalOpener">;
  /** Where a run with no terminal asks for the administrator password its `sudo` wants. */
  secrets?: Pick<
    SecretsSettings,
    "askForApp" | "askStatus" | "cancelAsk" | "use" | "registerBroker"
  >;
  tell: (wake: TypedWake) => void;
}): TerminalSteps {
  const sudo = secrets ? new SudoPasswords(secrets) : undefined;
  if (sudo) secrets?.registerBroker(sudo.broker);
  const computers = (): TerminalStepComputer[] => [
    { id: TERMINAL_HOME_ID, name: homeName(), opens: true, opensHere: true },
    ...devices
      .list()
      .filter((device) => deviceRunsWork(device.kind) && !isPhone(device))
      .map((device) => ({
        id: device.id,
        name: device.name,
        opens: listsChange(workDevices.version(device.id)?.changes, TERMINAL_STEP),
        opensHere: listsChange(workDevices.version(device.id)?.changes, TERMINAL_STEP_HERE),
      })),
  ];
  tasks.delivery.terminalComputers.set(computers);
  const steps = new TerminalSteps({
    task: (id) => {
      const record = tasks.get(id);
      return record
        ? { key: record.key, status: record.status, action: record.delivery?.captainAction }
        : undefined;
    },
    ready: (id) => tasks.delivery.captainActionReady(id),
    // The step's card can be up again while the run is out (Show the card, or a sweep
    // once a wait set and cleared during the run), so the run that completes the step
    // takes it down, as a device's version that completes one does.
    complete: (id, generation, ran) => {
      if (!tasks.delivery.completeCaptainAction(id, generation, "ran", ran)) return false;
      supervisor.cards.retireTaskCards(id, "answered");
      return true;
    },
    opened: (id, run) =>
      run
        ? tasks.delivery.deferCaptainAction(id, { state: "deferred", opened: run })
        : tasks.delivery.dropTerminalRun(id),
    // A card still up from before the run, such as one Stop was drawn on, comes down first so
    // the offer is drawn from the step as it stands now.
    offerAgain: (id) => {
      const cardId = tasks.get(id)?.delivery?.captainAction?.cardId;
      if (cardId) supervisor.cards.takeDown(cardId, "terminal-run-ended");
      supervisor.cards.presentRequiredAction(id);
    },
    say: (cardId, text) => {
      supervisor.cards.addMessage(cardId, "host", text);
    },
    computers,
    inFrontOf: (id) => askedInFrontOf(id === TERMINAL_HOME_ID ? null : id, () => devices.list()),
    mayPress: () =>
      !askedFromTheCommand() &&
      (askedFromHomeWindow() ||
        (askedFromAView() && devices.list().some((device) => device.id === askingView()))),
    open: async (computerId, run) => {
      if (computerId === TERMINAL_HOME_ID && run.unattended)
        return runUnattended(run, {
          platform: hostPlatform(),
          ...(sudo ? { askpass: sudo.session({ ...run, computer: homeName() }) } : {}),
        });
      if (computerId === TERMINAL_HOME_ID)
        return runInTerminal(run, {
          platform: hostPlatform(),
          ...(standIns.terminalOpener ? { standIn: standIns.terminalOpener } : {}),
        });
      return terminalStepResultSchema.parse(
        await workDevices.ask(computerId, TERMINAL_STEP_ORDER, [run]),
      );
    },
    stop: async (computerId, runId) =>
      computerId === TERMINAL_HOME_ID
        ? await stopUnattended(runId)
        : (await workDevices.ask(computerId, TERMINAL_STEP_STOP_ORDER, [runId])) === true,
    tell,
  });
  supervisor.hostOps.setTerminalSteps(steps);
  for (const task of tasks.listOpen())
    if (task.delivery?.captainAction?.opened) steps.lost(task.id);
  return steps;
}
