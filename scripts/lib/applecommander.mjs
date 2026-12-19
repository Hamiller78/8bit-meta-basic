import { spawnSync } from "node:child_process";
import { extname, resolve } from "node:path";

// Native AppleCommander executables need no separate Java runtime; legacy JARs do.
export function runAppleCommander(commander, args, { cwd = process.cwd(), javaPath = "java", input, encoding = "utf8", spawn = spawnSync } = {}) {
  const tool = resolve(cwd, commander);
  const extension = extname(tool).toLowerCase();
  if (extension !== ".jar" && extension !== ".exe") throw new Error("AppleCommander must be a Windows executable (.exe) or Java archive (.jar).");
  const executable = extension === ".jar" ? (javaPath || "java") : tool;
  const argv = extension === ".jar" ? ["-jar", tool, ...args] : args;
  const result = spawn(executable, argv, { cwd, input, encoding, windowsHide: true });
  if (result.error || result.status !== 0 || /(?:^|\n)Error:/u.test(`${encoding === null ? "" : result.stdout ?? ""}\n${result.stderr ?? ""}`)) {
    throw new Error(`AppleCommander failed: ${result.error?.message || result.stderr || result.stdout || `exit code ${result.status}`}`);
  }
  return result.stdout;
}
