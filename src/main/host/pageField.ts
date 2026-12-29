import type { HostBrowserField } from "../../core/host";
import type { SessionSend } from "./taskBrowserFrames";

/** The accessibility tree carries no password flag, so the engine reads the element's own `type` where it lives. */
const READ_FIELD = `function () {
  const origin = this.ownerDocument.location.origin;
  const password =
    this instanceof HTMLInputElement && this.type === "password" && !this.disabled && !this.readOnly;
  return { kind: password ? "password" : "other", origin };
}`;

export async function readField(
  sendTo: SessionSend,
  objectId: string,
  sessionId: string | undefined,
): Promise<HostBrowserField | null> {
  try {
    const result = await sendTo<{ result?: { value?: unknown } }>(
      "Runtime.callFunctionOn",
      { objectId, functionDeclaration: READ_FIELD, returnByValue: true },
      sessionId,
    );
    const value = result.result?.value as HostBrowserField | undefined;
    return value && typeof value.origin === "string" ? value : null;
  } catch {
    return null;
  }
}
