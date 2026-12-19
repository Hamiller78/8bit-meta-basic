import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseTestRunArgs, runProjectTests } from "../scripts/lib/run-project-tests.mjs";

it("runs each computer visibly by default and forwards an explicit hidden request", async () => {
  const root = await mkdtemp(join(tmpdir(), "metabasic-test-visibility-"));
  try {
    await writeFile(join(root, "tools.json"), JSON.stringify({ targetConfigurations: {
      c64: { compilerTarget: "c64", emulator: { type: "vice", path: "vice" } },
      agon: { compilerTarget: "agon", emulator: { type: "fab-agon", path: "agon" } }
    } }));
    for (const hidden of [false, true]) {
      const args = ["--project", "project", "--config", "tools.json", "--out-dir", "build", ...(hidden ? ["--hidden"] : [])];
      const calls: string[][] = [];
      const spawn = (_exe: string, argv: string[]) => {
        calls.push(argv);
        const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number };
        child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123;
        queueMicrotask(() => child.emit("close", 1));
        return child;
      };
      await runProjectTests(parseTestRunArgs(args), { cwd: root, spawn });
      expect(calls).toHaveLength(2);
      for (const call of calls) expect(call.includes("--hidden")).toBe(hidden);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});


it("reports that a single timed-out runner may still exceed memory", async () => {
  const root = await mkdtemp(join(tmpdir(), "metabasic-test-timeout-"));
  try {
    await writeFile(join(root, "tools.json"), JSON.stringify({ targetConfigurations: {
      c64: { compilerTarget: "c64", emulator: { type: "vice", path: "vice" } }
    } }));
    const spawn = () => {
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number; kill(): void };
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 123; child.kill = () => {};
      return child;
    };
    const options = parseTestRunArgs(["--project", "project", "--config", "tools.json", "--out-dir", "build", "--timeout", "0.02", "--profile", "debug"]);
    const report = await runProjectTests(options, { cwd: root, spawn, sleep: () => new Promise((done) => setTimeout(done, 5)) });
    expect(report.results[0]).toMatchObject({ status: "incomplete", reason: expect.stringMatching(/startup.*capture.*exceed available memory.*release profile/i) });
  } finally { await rm(root, { recursive: true, force: true }); }
});
