import { spawn } from "node:child_process";
import { join } from "node:path";
import { hostEnv } from "../hostEnv";

/** Ends a program and every program under it on Windows, by force; `fallback` where taskkill cannot start. */
export function endWindowsTree(pid: number, fallback: () => void): void {
  const root = process.env.SystemRoot ?? "C:\\Windows";
  const kill = spawn(join(root, "System32", "taskkill.exe"), ["/F", "/T", "/PID", String(pid)], {
    env: hostEnv(),
    stdio: "ignore",
    windowsHide: true,
  });
  kill.once("error", fallback);
}

/** Ends a program and every program under it on Windows, and says whether taskkill reported the tree gone (exit 0, or 128 for none left). */
export function endWindowsTreeAndWait(pid: number): Promise<boolean> {
  const root = process.env.SystemRoot ?? "C:\\Windows";
  return new Promise((resolve) => {
    const kill = spawn(join(root, "System32", "taskkill.exe"), ["/F", "/T", "/PID", String(pid)], {
      env: hostEnv(),
      stdio: "ignore",
      windowsHide: true,
    });
    kill.once("error", () => resolve(false));
    kill.once("exit", (code) => resolve(code === 0 || code === 128));
  });
}
