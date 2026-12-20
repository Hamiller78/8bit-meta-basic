import { fork, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it, vi } from "vitest";

it("accepts an IPC abort, cleans up the owned launcher and emulator, and leaves unrelated processes running", async () => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-abort-ipc-"));
  const processFile = join(root, "owned-processes.json");
  mkdirSync(join(root, "project", "source"), { recursive: true });
  mkdirSync(join(root, "project", "tests"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "project", "source", "main.mbas"), "print 1\n");
  writeFileSync(join(root, "project", "tests", "main-tests.mbas"), "test Example()\nend test\n");
  writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "test-emulator" } } } }));
  writeFileSync(join(root, "scripts", "launch-target.mjs"), `
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = process.argv[process.argv.indexOf("--out-dir") + 1];
const debug = join(out, "release", "c64"); mkdirSync(debug, { recursive: true });
writeFileSync(join(debug, "project.debug.json"), JSON.stringify({ testMode: true, tests: [{ name: "Example" }] }));
const emulator = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
emulator.unref();
writeFileSync(${JSON.stringify(processFile)}, JSON.stringify({ launcher: process.pid, emulator: emulator.pid }));
console.log("METABASIC_TEST_LAUNCH " + JSON.stringify({ token: process.env.METABASIC_TEST_RUN_TOKEN, pid: emulator.pid, capture: join(out, "missing-capture.txt"), managed: false }));
setInterval(() => {}, 1000);
`);
  const unrelated = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  const runner = fork(resolve("scripts/run-project-tests.mjs"), ["--project", "project", "--config", "tools.json", "--out-dir", "build", "--timeout", "30"], { cwd: root, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const progress: Array<{ command: string; target: string; moduleName: string; moduleIndex: number; moduleTotal: number; elapsedSeconds: number }> = [];
  runner.on("message", (message: typeof progress[number]) => progress.push(message));
  let transcript = "";
  runner.stdout?.on("data", (chunk: Buffer) => { transcript += chunk.toString(); });
  runner.stderr?.on("data", (chunk: Buffer) => { transcript += chunk.toString(); });
  const exited = new Promise<number | null>((done, fail) => { runner.once("error", fail); runner.once("exit", done); });
  let owned: { launcher: number; emulator: number } | undefined;
  try {
    await vi.waitFor(() => {
      if (runner.exitCode !== null) throw new Error(`Runner exited early: ${transcript}`);
      expect(existsSync(processFile)).toBe(true);
    }, { timeout: 10000 });
    owned = JSON.parse(readFileSync(processFile, "utf8"));
    await vi.waitFor(() => expect(progress).toContainEqual(expect.objectContaining({ command: "testProgress", target: "c64", moduleName: "main-tests", moduleIndex: 1, moduleTotal: 1, elapsedSeconds: expect.any(Number) })));
    await vi.waitFor(() => expect(progress.some((event) => event.elapsedSeconds >= 1)).toBe(true), { timeout: 5000 });
    runner.send({ command: "abort" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`Abort did not stop the runner. ${transcript}`)), 10000); });
    const exit = await Promise.race([exited, timeout]).finally(() => { if (timer) clearTimeout(timer); });
    expect(exit).not.toBe(0);
    await vi.waitFor(() => expect(() => process.kill(owned!.emulator, 0)).toThrow(), { timeout: 5000 });
    await vi.waitFor(() => expect(() => process.kill(owned!.launcher, 0)).toThrow(), { timeout: 5000 });
    expect(() => process.kill(unrelated.pid!, 0)).not.toThrow();
  } finally {
    if (!owned && existsSync(processFile)) owned = JSON.parse(readFileSync(processFile, "utf8"));
    for (const pid of [owned?.launcher, owned?.emulator]) if (pid) { try { process.kill(pid); } catch { /* Already stopped. */ } }
    if (runner.exitCode === null && runner.signalCode === null) { runner.kill(); await exited.catch(() => null); }
    if (unrelated.exitCode === null && unrelated.signalCode === null) unrelated.kill();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 20000);

it("also exits normally after a successful test when an IPC channel is present", async () => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-complete-ipc-"));
  const processFile = join(root, "owned-process.json");
  mkdirSync(join(root, "project", "source"), { recursive: true });
  mkdirSync(join(root, "project", "tests"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "project", "source", "main.mbas"), "print 1\n");
  writeFileSync(join(root, "project", "tests", "main-tests.mbas"), "test Example()\nend test\n");
  writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "test-emulator" } } } }));
  writeFileSync(join(root, "scripts", "launch-target.mjs"), `
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = process.argv[process.argv.indexOf("--out-dir") + 1];
const debug = join(out, "release", "c64"); mkdirSync(debug, { recursive: true });
writeFileSync(join(debug, "project.debug.json"), JSON.stringify({ testMode: true, tests: [{ name: "Example" }] }));
const capture = join(out, "capture.txt");
writeFileSync(capture, "META CONTROL PROGRAM (M.C.P.) RUN FINISHED\\nTESTS: 1\\nPASSED: 1\\nFAILED: 0\\nASSERTIONS: 1\\nFAILURES: 0\\nFREE MEMORY: 100\\n");
const emulator = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
emulator.unref(); writeFileSync(${JSON.stringify(processFile)}, JSON.stringify({ emulator: emulator.pid }));
console.log("METABASIC_TEST_LAUNCH " + JSON.stringify({ token: process.env.METABASIC_TEST_RUN_TOKEN, pid: emulator.pid, capture, managed: false }));
`);
  const runner = fork(resolve("scripts/run-project-tests.mjs"), ["--project", "project", "--config", "tools.json", "--out-dir", "build", "--timeout", "10"], { cwd: root, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  runner.stdout?.resume(); runner.stderr?.resume();
  const exited = new Promise<number | null>((done, fail) => { runner.once("error", fail); runner.once("exit", done); });
  try {
    expect(await exited).toBe(0);
    const owned = JSON.parse(readFileSync(processFile, "utf8")) as { emulator: number };
    await vi.waitFor(() => expect(() => process.kill(owned.emulator, 0)).toThrow(), { timeout: 5000 });
  } finally {
    if (existsSync(processFile)) { const owned = JSON.parse(readFileSync(processFile, "utf8")) as { emulator: number }; try { process.kill(owned.emulator); } catch { /* Already stopped. */ } }
    if (runner.exitCode === null && runner.signalCode === null) { runner.kill(); await exited.catch(() => null); }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 20000);
