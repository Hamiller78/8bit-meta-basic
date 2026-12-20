import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseTestRunArgs, runProjectTests } from "../scripts/lib/run-project-tests.mjs";

it.each([false, true])("verifies module test identities across computers (duplicate=%s)", async (duplicate) => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-module-runs-"));
  try {
    mkdirSync(join(root, "project", "tests"), { recursive: true });
    writeFileSync(join(root, "project", "tests", "first-tests.mbas"), "test First()\nend test\n");
    writeFileSync(join(root, "project", "tests", "second-tests.mbas"), "test Second()\nend test\n");
    writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: {
      apple2: { compilerTarget: "apple2", emulator: { type: "applewin", path: "applewin.exe" } },
      c64: { compilerTarget: "c64", emulator: { type: "vice", path: "vice.exe" } }
    } }));
    const modules: string[] = [];
    const progress: Array<{ target: string; moduleName: string; moduleIndex: number; moduleTotal: number; elapsedSeconds: number }> = [];
    const spawn = (_exe: string, argv: string[], settings: { env: Record<string, string> }) => {
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number };
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123;
      const moduleName = argv[argv.indexOf("--module") + 1];
      modules.push(`${argv[1]}/${moduleName}`);
      const out = argv[argv.indexOf("--out-dir") + 1];
      const debugDir = join(out, "release", argv[1]); mkdirSync(debugDir, { recursive: true });
      const observedModule = duplicate ? "first-tests" : moduleName;
      const name = observedModule === "first-tests" ? "First" : "Second";
      const source = { filename: join(root, "project", "tests", `${observedModule}.mbas`), line: 1 };
      writeFileSync(join(debugDir, "project.debug.json"), JSON.stringify({ testMode: true, tests: [{ name, source }] }));
      const capture = join(out, "fixture-capture.txt");
      writeFileSync(capture, "META CONTROL PROGRAM (M.C.P.) RUN FINISHED\nTESTS: 1\nPASSED: 1\nFAILED: 0\nASSERTIONS: 2\nFAILURES: 0\nFREE MEMORY: 100\n");
      const event = { token: settings.env.METABASIC_TEST_RUN_TOKEN, pid: 123, capture, managed: false };
      queueMicrotask(() => { child.stdout.emit("data", Buffer.from(`METABASIC_TEST_LAUNCH ${JSON.stringify(event)}\n`)); child.emit("close", 0); });
      return child;
    };
    const report = await runProjectTests(parseTestRunArgs(["--project", "project", "--config", "tools.json", "--out-dir", "build"]), { cwd: root, spawn, kill: () => {}, onProgress: (event: typeof progress[number]) => progress.push(event) });
    expect(progress.map(({ target, moduleName, moduleIndex, moduleTotal }) => ({ target, moduleName, moduleIndex, moduleTotal }))).toEqual([
      { target: "apple2", moduleName: "first-tests", moduleIndex: 1, moduleTotal: 2 },
      { target: "apple2", moduleName: "second-tests", moduleIndex: 2, moduleTotal: 2 },
      { target: "c64", moduleName: "first-tests", moduleIndex: 1, moduleTotal: 2 },
      { target: "c64", moduleName: "second-tests", moduleIndex: 2, moduleTotal: 2 }
    ]);
    expect(modules).toEqual(["apple2/first-tests", "apple2/second-tests", "c64/first-tests", "c64/second-tests"]);
    for (const result of report.results) {
      if (duplicate) expect(result).toMatchObject({ status: "incomplete", reason: expect.stringContaining("missing, duplicated, or shared") });
      else expect(result).toMatchObject({ status: "passed", summary: { TESTS: 2, PASSED: 2, ASSERTIONS: 4, FAILURES: 0 } });
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});


it("runs a multi-module project in a single runner when --combined is selected", async () => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-combined-run-"));
  try {
    mkdirSync(join(root, "project", "tests"), { recursive: true });
    writeFileSync(join(root, "project", "tests", "first-tests.mbas"), "test First()\nend test\n");
    writeFileSync(join(root, "project", "tests", "second-tests.mbas"), "test Second()\nend test\n");
    writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "vice.exe" } } } }));
    const calls: string[][] = [];
    const spawn = (_exe: string, argv: string[], settings: { env: Record<string, string> }) => {
      calls.push(argv);
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number };
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123;
      const out = argv[argv.indexOf("--out-dir") + 1];
      const debugDir = join(out, "release", "c64"); mkdirSync(debugDir, { recursive: true });
      writeFileSync(join(debugDir, "project.debug.json"), JSON.stringify({ testMode: true, tests: [{ name: "First" }, { name: "Second" }] }));
      const capture = join(out, "fixture-capture.txt");
      writeFileSync(capture, "META CONTROL PROGRAM (M.C.P.) RUN FINISHED\nTESTS: 2\nPASSED: 2\nFAILED: 0\nASSERTIONS: 2\nFAILURES: 0\nFREE MEMORY: 100\n");
      const event = { token: settings.env.METABASIC_TEST_RUN_TOKEN, pid: 123, capture, managed: false };
      queueMicrotask(() => { child.stdout.emit("data", Buffer.from(`METABASIC_TEST_LAUNCH ${JSON.stringify(event)}\n`)); child.emit("close", 0); });
      return child;
    };
    const report = await runProjectTests(parseTestRunArgs(["--project", "project", "--config", "tools.json", "--out-dir", "build", "--combined"]), { cwd: root, spawn, kill: () => {} });
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toContain("--module");
    expect(report.results[0]).toMatchObject({ status: "passed", summary: { TESTS: 2, PASSED: 2 } });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each([false, true])("stops the owned emulator on abort and does not start later modules (managed=%s)", async (managed) => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-abort-run-"));
  try {
    mkdirSync(join(root, "project", "tests"), { recursive: true });
    writeFileSync(join(root, "project", "tests", "first-tests.mbas"), "test First()\nend test\n");
    writeFileSync(join(root, "project", "tests", "second-tests.mbas"), "test Second()\nend test\n");
    writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "vice.exe" } } } }));
    const controller = new AbortController();
    const calls: string[][] = [], killed: number[] = [];
    const spawn = (_exe: string, argv: string[], settings: { env: Record<string, string> }) => {
      calls.push(argv);
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number; kill: () => void };
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 999;
      child.kill = () => { child.emit("close", null); };
      const out = argv[argv.indexOf("--out-dir") + 1];
      const debugDir = join(out, "release", "c64"); mkdirSync(debugDir, { recursive: true });
      writeFileSync(join(debugDir, "project.debug.json"), JSON.stringify({ testMode: true, tests: [{ name: "First" }] }));
      const event = { token: settings.env.METABASIC_TEST_RUN_TOKEN, pid: 123, helperPid: 456, capture: join(out, "capture.txt"), managed };
      queueMicrotask(() => { child.stdout.emit("data", Buffer.from(`METABASIC_TEST_LAUNCH ${JSON.stringify(event)}\n`)); controller.abort(); });
      return child;
    };
    const report = await runProjectTests(parseTestRunArgs(["--project", "project", "--config", "tools.json", "--out-dir", "build"]), { cwd: root, spawn, signal: controller.signal, kill: (pid: number) => killed.push(pid) });
    expect(calls).toHaveLength(1);
    expect(killed).toEqual([123, 456]);
    expect(report.results[0]).toMatchObject({ status: "aborted" });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
