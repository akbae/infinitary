import type { ValidationReview } from "@shared/liveValidation";
import { expect, it } from "vitest";
import type { ModelSession, SessionEvent, SessionFactory, SessionSpec } from "../session/session";
import { type PassPlan, ReviewPassSession } from "./reviewPasses";

// Acceptance: a seeded review ends in a typed verdict within the cap with no shell; a capped pass
// records blocked; a fix round opens a new conversation.

const HEAD = "3851c9710cf926b09aea44ad4a2f30ce6606678f";
const CLEAR = JSON.stringify({
  code: "clear",
  coverage: "complete",
  coverageReason: "read every path",
  effects: [],
  omitted: [],
  verdict: "go",
  reason: "no defect",
});

type Step = (emit: (event: SessionEvent) => void) => void;

function scripted(steps: Step[]) {
  const opened: { spec: SessionSpec; prompts: string[] }[] = [];
  let turn = 0;
  const factory = {
    backend: "pi",
    controlProfile: {},
    async open(spec: SessionSpec) {
      const listeners = new Set<(event: SessionEvent) => void>();
      const seen = { spec, prompts: [] as string[] };
      opened.push(seen);
      return {
        subscribe: (listener: (event: SessionEvent) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async prompt(text: string) {
          seen.prompts.push(text);
          steps[turn++]?.((event) => {
            for (const listener of listeners) listener(event);
          });
        },
        async abort() {},
        dispose() {},
      } as unknown as ModelSession;
    },
  } as unknown as SessionFactory;
  return { factory, opened };
}

function pass(steps: Step[], plans: Partial<PassPlan>[] = [{}]) {
  const { factory, opened } = scripted(steps);
  const recorded: ValidationReview[] = [];
  let planned = 0;
  const session = new ReviewPassSession({
    factory,
    sessionId: "review-pass-1",
    level: "xhigh",
    plan: async () => ({
      text: "assignment",
      head: HEAD,
      revision: 2,
      mustRead: [],
      readRoots: [],
      cwd: "/copy",
      ...plans[Math.min(planned++, plans.length - 1)],
    }),
    spec: (plan, n) =>
      ({ cwd: plan.cwd, fenced: true, tools: [], pass: n }) as unknown as SessionSpec,
    record: async (review) => {
      recorded.push(review);
    },
  });
  const closed: string[] = [];
  session.subscribe((event) => {
    if (event.type === "turn_closed") closed.push(event.text ?? "");
  });
  return { session, opened, recorded, closed };
}

const answers =
  (text: string): Step =>
  (emit) =>
    emit({ type: "turn_closed", text });
const read: Step = (emit) =>
  emit({ type: "tool_start", taskId: "t", callId: "c", toolName: "read" } as SessionEvent);

it("ends a seeded review in one typed verdict from one fenced session", async () => {
  const { session, opened, recorded, closed } = pass([
    (emit) => {
      read(emit);
      answers(CLEAR)(emit);
    },
  ]);
  await session.prompt("composed");
  expect(recorded).toMatchObject([{ kind: "review", head: HEAD, revision: 2, code: "clear" }]);
  expect(opened).toHaveLength(1);
  expect(opened[0]?.prompts).toEqual(["assignment"]);
  expect(closed).toHaveLength(1);
});

it("asks once more for an answer that is not a review, then records blocked", async () => {
  const { session, opened, recorded } = pass([answers("fine"), answers("still no JSON")]);
  await session.prompt("composed");
  expect(opened[0]?.prompts).toHaveLength(2);
  expect(opened[0]?.prompts[1]).toContain("refused");
  expect(recorded).toMatchObject([{ code: "blocked", coverage: "missing" }]);
});

it("takes the re-ask's answer when it is a review", async () => {
  const { session, recorded } = pass([answers("fine"), answers(CLEAR)]);
  await session.prompt("composed");
  expect(recorded).toMatchObject([{ code: "clear" }]);
});

const requests =
  (count: number): Step =>
  (emit) => {
    for (let i = 0; i < count; i += 1)
      emit({ type: "request_started", taskId: "t" } as unknown as SessionEvent);
  };

// Pi words its cap as the host's text and Claude's client in its own; the pass reads neither.
it.each([
  "Turn stopped after 12 model requests",
  "The turn stopped before it finished (error_max_turns).",
])("records blocked, never clear, for a pass whose 12th request ends it: %s", async (error) => {
  const { session, recorded, closed } = pass(
    [
      (emit) => {
        read(emit);
        requests(12)(emit);
        emit({ type: "turn_failed", taskId: "t", error } as SessionEvent);
      },
    ],
    [{ mustRead: ["src/big.ts"] }],
  );
  await session.prompt("composed");
  expect(recorded).toMatchObject([
    { code: "blocked", omitted: ["src/big.ts"], verdict: "inconclusive" },
  ]);
  expect(closed[0]).toContain("blocked");
});

it("passes a failure short of the request limit to the host even when it reads like the cap", async () => {
  const { session, recorded } = pass([
    (emit) => {
      requests(3)(emit);
      emit({
        type: "turn_failed",
        taskId: "t",
        error: "Turn stopped after 12 model requests",
      } as SessionEvent);
    },
  ]);
  const seen: SessionEvent[] = [];
  session.subscribe((event) => seen.push(event));
  await session.prompt("composed");
  expect(recorded).toEqual([]);
  expect(seen.some((event) => event.type === "turn_failed")).toBe(true);
});

it("blocks a clear verdict from a pass that read nothing of the paths it was told to read", async () => {
  const { session, recorded } = pass([answers(CLEAR)], [{ mustRead: ["src/big.ts"] }]);
  await session.prompt("composed");
  expect(recorded).toMatchObject([{ code: "blocked", omitted: ["src/big.ts"] }]);
});

it("opens a new conversation for the turn after a fix, and none resumes", async () => {
  const { session, opened } = pass([answers(CLEAR), answers(CLEAR)]);
  await session.prompt("first");
  await session.prompt("handoff after the fix");
  expect(opened).toHaveLength(2);
  expect(session.resume()).toBeUndefined();
  expect(session.recordPath()).toBeUndefined();
  await expect(session.steer()).rejects.toThrow("new pass");
});

it("names each pass as a new conversation, so the host serves its directions and rows whole again", async () => {
  const { session } = pass([answers(CLEAR), answers(CLEAR)]);
  const first = session.sessionId;
  await session.prompt("first");
  const second = session.sessionId;
  await session.prompt("second");
  expect(new Set([first, second, session.sessionId]).size).toBe(3);
});

it("records nothing for a pass the host stops while it reads", async () => {
  const stopping = pass([
    (emit) => {
      read(emit);
      void stopping.session.abort("stopped by the host");
    },
  ]);
  await stopping.session.prompt("composed");
  expect(stopping.recorded).toEqual([]);
  expect(stopping.closed).toEqual([]);
});

it("passes an ordinary failed turn to the host with its own words and records nothing", async () => {
  const { session, recorded } = pass([
    (emit) =>
      emit({ type: "turn_failed", taskId: "t", error: "401 invalid token" } as SessionEvent),
  ]);
  const seen: SessionEvent[] = [];
  session.subscribe((event) => seen.push(event));
  await session.prompt("composed");
  expect(recorded).toEqual([]);
  expect(seen).toMatchObject([{ type: "turn_failed", error: "401 invalid token" }]);
});

it("hands a typed cut-off to the lane and records nothing", async () => {
  const cutOff = { kind: "usage" };
  const { session, recorded } = pass([
    (emit) =>
      emit({ type: "turn_failed", taskId: "t", error: "limit", cutOff } as unknown as SessionEvent),
  ]);
  const seen: SessionEvent[] = [];
  session.subscribe((event) => seen.push(event));
  await session.prompt("composed");
  expect(recorded).toEqual([]);
  expect(seen.some((event) => event.type === "turn_failed")).toBe(true);
});

it("sends no prompt and records nothing when the host stops the pass while it is being planned", async () => {
  const { session, opened, recorded } = pass([answers(CLEAR)]);
  const running = session.prompt("composed");
  await session.abort("stopped by the host");
  await running;
  expect(opened.flatMap((seen) => seen.prompts)).toEqual([]);
  expect(recorded).toEqual([]);
});

it("passes a failure of the re-ask to the host, not as a blocked record", async () => {
  const { session, recorded } = pass([
    answers("fine"),
    (emit) =>
      emit({ type: "turn_failed", taskId: "t", error: "401 invalid token" } as SessionEvent),
  ]);
  const seen: SessionEvent[] = [];
  session.subscribe((event) => seen.push(event));
  await session.prompt("composed");
  expect(recorded).toEqual([]);
  expect(seen).toMatchObject([{ type: "turn_failed", error: "401 invalid token" }]);
});

it("records nothing when the host stops the pass during the re-ask", async () => {
  const stopping = pass([
    answers("fine"),
    () => {
      void stopping.session.abort("stopped by the host");
    },
  ]);
  await stopping.session.prompt("composed");
  expect(stopping.recorded).toEqual([]);
});

it("records blocked when the re-ask reads instead of answering, so a pass stays within one request of its limit", async () => {
  const { session, opened, recorded } = pass([
    answers("fine"),
    (emit) => {
      read(emit);
      answers(CLEAR)(emit);
    },
  ]);
  await session.prompt("composed");
  expect(opened[0]?.prompts).toHaveLength(2);
  expect(recorded).toMatchObject([
    { code: "blocked", coverageReason: expect.stringContaining("re-ask") },
  ]);
});
