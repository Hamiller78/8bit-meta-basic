import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { readdir } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { renderToolSetup } = require("../vscode-extension/tool-setup-view.js") as { renderToolSetup: (choices: unknown[], configuration: object, configPath: string) => string };
const { prepareAppleWin } = require("../vscode-extension/applewin-setup.js") as { prepareAppleWin: (executable: string, root: string, spawn: (executable: string, args: string[], options: { windowsHide: boolean }) => EventEmitter) => Promise<string> };
const { setupChoices, loadSetup, saveSetup } = require("../vscode-extension/tool-setup.js") as {
  setupChoices: (configuration: object, projectRoot: string) => Array<{ label: string; kind: string; description: string; dialogTitle?: string; apply(value: string): void }>;
  loadSetup: (configPath: string, templatePath: string) => Promise<{ configuration: unknown; original: string | undefined }>;
  saveSetup: (configPath: string, configuration: unknown, original: string | undefined) => Promise<void>;
};

describe("extension tool setup", () => {
  it("keeps the distributed tool template free of machine-specific executables", async () => {
    const template = JSON.parse(await readFile(resolve("scripts/tools.example.json"), "utf8"));
    for (const target of Object.values(template.targets) as Array<{ tools?: Array<{ path: string }> }>) {
      for (const tool of target.tools ?? []) expect(tool.path).toBe("");
    }
    for (const target of Object.values(template.targetConfigurations) as Array<{ emulator: { path: string } }>) expect(target.emulator.path).toBe("");
    expect(template.targetConfigurations.agon.emulator.workingDirectory).toBe("");
    expect(template.targetConfigurations.agon.emulator.sdcardPath).toBe("");
  });

  it("updates only selected fields and keeps shared-drive captures aligned when they follow the default", () => {
    const root = resolve("project");
    const config = { targets: { spectrum: { tools: [{ name: "bas2tap", path: "before" }] } }, targetConfigurations: {
      atari1: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "altirra", sharedDrivePath: "build/drive", sharedDriveOutputPath: "build/drive/MCP.TXT", extra: "preserved" } },
      custom: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800", sharedDrivePath: "build/drive", sharedDriveOutputPath: "other/result.txt" } }
    } };
    const choices = setupChoices(config, root);
    choices.find((choice) => choice.label === "spectrum: bas2tap")!.apply(join(root, "bas2tap"));
    choices.find((choice) => choice.label === "atari1: shared-drive folder")!.apply(join(root, "new-drive"));
    choices.find((choice) => choice.label === "custom: shared-drive folder")!.apply(join(root, "other-drive"));
    expect(config.targets.spectrum.tools[0].path).toBe(join(root, "bas2tap"));
    expect(config.targetConfigurations.atari1.emulator.sharedDriveOutputPath).toBe(join(root, "new-drive", "MCP.TXT"));
    expect(config.targetConfigurations.atari1.emulator.extra).toBe("preserved");
    expect(config.targetConfigurations.custom.emulator.sharedDriveOutputPath).toBe("other/result.txt");
  });

  it("sets the shared petcat path once while preserving target-specific arguments", () => {
    const config = { targets: { c64: { tools: [{ name: "petcat", path: "", args: ["-w2"] }] }, vic20: { tools: [{ name: "petcat", path: "", args: ["-l", "1201"] }] } } };
    const choices = setupChoices(config, resolve("project"));
    expect(choices.map((choice) => choice.label)).toEqual(["C64 and VIC-20: petcat"]);
    choices[0].apply("/tools/petcat");
    expect(config.targets.c64.tools[0]).toEqual({ name: "petcat", path: "/tools/petcat", args: ["-w2"] });
    expect(config.targets.vic20.tools[0]).toEqual({ name: "petcat", path: "/tools/petcat", args: ["-l", "1201"] });
  });

  it("retains separate petcat choices when existing paths differ", () => {
    const config = { targets: { c64: { petcat: { path: "c64-petcat" } }, vic20: { petcat: { path: "vic20-petcat" } } } };
    const choices = setupChoices(config, resolve("project"));
    expect(choices.map((choice) => choice.label)).toEqual(["c64: petcat", "vic20: petcat"]);
    choices[0].apply("new-c64-petcat");
    expect(config.targets.vic20.petcat.path).toBe("vic20-petcat");
  });

  it("explains the required Apple II system disk in setup and its file picker", () => {
    const config = { targetConfigurations: { apple2: { emulator: { type: "applewin", path: "", dosDisk: "" } } } };
    const disk = setupChoices(config, resolve("project")).find((choice) => choice.label === "apple2: DOS system disk")!;
    expect(disk.description).toContain("DOS 3.3 system disk with HELLO");
    expect(disk.dialogTitle).toContain("not a blank disk");
    disk.apply("system.dsk");
    expect(config.targetConfigurations.apple2.emulator.dosDisk).toBe("system.dsk");
  });

  it("offers guided AppleWin setup without asking for an INI file", () => {
    const config = { targetConfigurations: { apple2: { compilerTarget: "apple2", emulator: { type: "applewin", path: "", acceptedConfig: "" } } } };
    const choices = setupChoices(config, resolve("project"));
    const html = renderToolSetup(choices, config, "tools.json");
    expect(html).toContain("AppleWin first-time setup");
    expect(html).toContain("Set up AppleWin…");
    expect(html).toContain("review its license");
    expect(html).not.toContain("accepted AppleWin configuration");
  });

  it("groups computer entries and escapes paths in the overview", () => {
    const config = { targets: { spectrum: { tools: [{ name: "bas2tap", path: '<bad "path">' }] } }, targetConfigurations: { spectrum48: { compilerTarget: "spectrum", computer: { model: "48K" }, emulator: { type: "fuse", path: "" } } } };
    const html = renderToolSetup(setupChoices(config, resolve("project")), config, 'config "<unsafe>"');
    expect(html).toContain("<h2>ZX Spectrum</h2>");
    expect(html).toContain("48K (spectrum48) — emulator");
    expect(html).toContain("&lt;bad &quot;path&quot;&gt;");
    expect(html).toContain("config &quot;&lt;unsafe&gt;&quot;");
    expect(html).toContain("Content-Security-Policy");
  });

  it("keeps AppleWin's own first-run settings after it closes normally", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-applewin-setup-"));
    try {
      const executable = join(root, "AppleWin.exe"); await writeFile(executable, "emulator");
      const config = await prepareAppleWin(executable, root, (_exe, args, options) => {
        expect(options.windowsHide).toBe(false);
        const child = new EventEmitter();
        queueMicrotask(async () => { await writeFile(args[1], "[Configuration]\nVersion=1.32.1.0\n"); child.emit("close", 0); });
        return child;
      });
      expect(await readFile(config, "utf8")).toContain("Version=1.32.1.0");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("does not claim setup succeeded when AppleWin did not save its version", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-applewin-setup-"));
    try {
      const executable = join(root, "AppleWin.exe"); await writeFile(executable, "emulator");
      await expect(prepareAppleWin(executable, root, () => { const child = new EventEmitter(); queueMicrotask(() => child.emit("close", 0)); return child; })).rejects.toThrow("did not save its first-time setup");
      expect(await readdir(join(root, "applewin"))).toEqual([]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("does not overwrite a file created or changed during setup", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-tool-setup-"));
    try {
      const template = join(root, "template.json"); const destination = join(root, "tools.json");
      await writeFile(template, '{"targets":{}}');
      const beforeCreate = await loadSetup(destination, template);
      await writeFile(destination, '{"new":"data"}');
      await expect(saveSetup(destination, beforeCreate.configuration, beforeCreate.original)).rejects.toThrow();
      expect(await readFile(destination, "utf8")).toBe('{"new":"data"}');
      const existing = await loadSetup(destination, template);
      await writeFile(destination, '{"edited":true}');
      await expect(saveSetup(destination, existing.configuration, existing.original)).rejects.toThrow("changed during setup");
      expect(await readFile(destination, "utf8")).toBe('{"edited":true}');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
