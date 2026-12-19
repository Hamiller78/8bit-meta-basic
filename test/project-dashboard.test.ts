import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
type Resources = { keys: Set<string>; paths: Array<{ value: string; directory: boolean }> };
const { readyComputers, projectRevision, hasProjectTests, testResources, resourcesConflict, runCompatible, renderDashboard } = require("../vscode-extension/project-dashboard.js") as {
  readyComputers: (configuration: unknown, template: unknown, root: string) => Array<{ name: string }>;
  projectRevision: (root: string, config: string, settings: unknown) => string;
  hasProjectTests: (root: string) => boolean;
  testResources: (row: { name: string; target: string }, config: unknown, root: string, profile: string) => Resources;
  resourcesConflict: (left: Resources, right: Resources) => boolean;
  runCompatible: (rows: string[], resources: (row: string) => Resources, run: (row: string) => Promise<boolean>, limit: number) => Promise<boolean[]>;
  renderDashboard: () => string;
};
const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function workspace(): string { const dir = mkdtempSync(join(tmpdir(), "metabasic-dashboard-")); temporary.push(dir); return dir; }

describe("project dashboard", () => {
  it("shows only configured computers whose deployment tools exist", () => {
    const root = workspace();
    writeFileSync(join(root, "emu.exe"), "");
    writeFileSync(join(root, "petcat.exe"), "");
    const template = { targets: { c64: { tools: [{ name: "petcat" }] }, agon: { tools: [] } } };
    const config = { targets: { c64: { tools: [{ name: "petcat", path: "petcat.exe" }] } }, targetConfigurations: {
      ready: { compilerTarget: "c64", emulator: { type: "vice", path: "emu.exe" } },
      missingEmulator: { compilerTarget: "c64", emulator: { type: "vice", path: "missing.exe" } },
      missingCard: { compilerTarget: "agon", emulator: { type: "fab-agon", path: "emu.exe" } }
    } };
    expect(readyComputers(config, template, root).map((row) => row.name)).toEqual(["ready"]);
    config.targets.c64.tools[0].path = "missing.exe";
    expect(readyComputers(config, template, root)).toEqual([]);
  });

  it("invalidates results for source, configuration and settings but ignores build output", () => {
    const root = workspace();
    mkdirSync(join(root, "source")); mkdirSync(join(root, "build"));
    const source = join(root, "source", "main.mbas");
    const config = join(root, "tools.json");
    writeFileSync(source, "print 1\n"); writeFileSync(config, "{}");
    const original = projectRevision(root, config, { profile: "debug" });
    writeFileSync(join(root, "build", "generated.txt"), "generated");
    expect(projectRevision(root, config, { profile: "debug" })).toBe(original);
    expect(projectRevision(root, config, { profile: "release" })).not.toBe(original);
    writeFileSync(source, "print 2\n");
    expect(projectRevision(root, config, { profile: "debug" })).not.toBe(original);
    expect(hasProjectTests(root)).toBe(false);
    writeFileSync(source, "test Example()\nend test\n");
    expect(hasProjectTests(root)).toBe(true);
  });

  it("requires a configured Java executable when a JAR-based emulator uses one", () => {
    const root = workspace();
    writeFileSync(join(root, "jkcemu.jar"), "");
    const config = { targetConfigurations: { kc: { compilerTarget: "kc85", emulator: { type: "jkcemu", path: "jkcemu.jar", javaPath: "missing-java.exe" } } } };
    const template = { targets: { kc85: { tools: [] } } };
    expect(readyComputers(config, template, root)).toEqual([]);
    writeFileSync(join(root, "java.exe"), "");
    config.targetConfigurations.kc.emulator.javaPath = "java.exe";
    expect(readyComputers(config, template, root).map((row) => row.name)).toEqual(["kc"]);
  });

  it("keeps shared captures, drives, ports, emulators and targets separate", () => {
    const root = workspace();
    const config = { targets: {}, targetConfigurations: {
      c64: { emulator: { type: "vice", path: "vice.exe", printerOutputPath: "captures/out.txt", rs232CapturePort: 6000 } },
      cpc: { emulator: { type: "caprice32", path: "cpc.exe", args: ["--disk=shared.dsk"] } },
      spectrum: { emulator: { type: "fuse", path: "fuse.exe", printerOutputPath: "captures/out.txt" } },
      atari: { emulator: { type: "altirra", path: "altirra.exe", sharedDrivePath: "captures" } },
      vice2: { emulator: { type: "vice", path: "other.exe", printerOutputPath: "other/out.txt" } },
      serial: { emulator: { type: "fuse", path: "fuse2.exe", printerOutputPath: "other/out.txt", rs232CapturePort: 6000, args: ["--disk", "shared.dsk"] } }
    } };
    const get = (name: keyof typeof config.targetConfigurations, target = name) => testResources({ name, target }, config, root, "release");
    expect(resourcesConflict(get("c64"), get("cpc"))).toBe(false);
    expect(resourcesConflict(get("c64"), get("spectrum"))).toBe(true);
    expect(resourcesConflict(get("c64"), get("atari"))).toBe(true);
    expect(resourcesConflict(get("c64"), get("vice2"))).toBe(true);
    expect(resourcesConflict(get("c64"), get("serial"))).toBe(true);
    expect(resourcesConflict(get("cpc"), get("serial"))).toBe(true);
    expect(resourcesConflict(get("c64"), get("cpc", "c64"))).toBe(true);
  });

  it("runs independent computers together and starts a waiting one when its conflict finishes", async () => {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    const resources = (name: string): Resources => ({ keys: new Set([name === "blocked" ? "shared" : name === "first" ? "shared" : name]), paths: [] });
    const promise = runCompatible(["first", "blocked", "independent"], resources, async (name) => {
      started.push(name);
      await new Promise<void>((done) => finish.set(name, done));
      return true;
    }, 2);
    await vi.waitFor(() => expect(started).toEqual(["first", "independent"]));
    finish.get("first")?.();
    await vi.waitFor(() => expect(started).toEqual(["first", "independent", "blocked"]));
    finish.get("independent")?.(); finish.get("blocked")?.();
    expect(await promise).toEqual([true, true, true]);
  });

  it("allows more than four independent test runs when requested", async () => {
    const names = ["one", "two", "three", "four", "five", "six"];
    const started: string[] = [];
    const finish: Array<() => void> = [];
    const promise = runCompatible(names, (name) => ({ keys: new Set([name]), paths: [] }), async (name) => {
      started.push(name);
      await new Promise<void>((done) => finish.push(done));
      return true;
    }, 6);
    await vi.waitFor(() => expect(started).toEqual(names));
    for (const done of finish) done();
    expect(await promise).toEqual(names.map(() => true));
  });

  it("renders a self-contained grid without inserting configuration into HTML", () => {
    const html = renderDashboard();
    expect(html).toContain("Only deploy-ready targets");
    expect(html).toContain("Build BASIC");
    expect(html).toContain("Run all tests");
    expect(html).toContain("textContent");
    expect(resolve("vscode-extension/project-dashboard.js")).toBeTruthy();
  });
});
