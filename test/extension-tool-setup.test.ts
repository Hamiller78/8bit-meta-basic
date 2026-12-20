import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { mkdir, readdir } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { classifyCompletion, renderToolSetup } = require("../vscode-extension/tool-setup-view.js") as { classifyCompletion: (values: string[], checks?: string[]) => { state: string; filled: number; total: number }; renderToolSetup: (choices: unknown[], configuration: object, configPath: string) => string };
const { readyComputers } = require("../vscode-extension/project-dashboard.js") as { readyComputers: (configuration: object, template: object, root: string) => Array<{ name: string }> };
const { prepareAppleWin } = require("../vscode-extension/applewin-setup.js") as { prepareAppleWin: (executable: string, root: string, spawn: (executable: string, args: string[], options: { windowsHide: boolean }) => EventEmitter) => Promise<string> };
const { setupChoices, validateChoice, loadSetup, saveSetup, findAppleWinSystemDisk } = require("../vscode-extension/tool-setup.js") as {
  setupChoices: (configuration: object, projectRoot: string) => Array<{ label: string; kind: string; description: string; validation?: { state: string; text: string }; basicBinary?: string; dialogTitle?: string; source?: { hint: string; url?: string; linkLabel?: string }; apply(value: string): void }>;
  validateChoice: (choice: { kind: string; basicBinary?: string }, value: string, root: string) => { state: string; text: string };
  loadSetup: (configPath: string, templatePath: string) => Promise<{ configuration: unknown; original: string | undefined }>;
  saveSetup: (configPath: string, configuration: unknown, original: string | undefined) => Promise<void>;
  findAppleWinSystemDisk: (executable: string) => Promise<string | undefined>;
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
    expect(choices[0].source?.hint).toContain("Included with VICE");
    expect(choices[0].source?.url).toBe("https://vice-emu.sourceforge.io/");
    choices[0].apply("/tools/petcat");
    expect(config.targets.c64.tools[0]).toEqual({ name: "petcat", path: "/tools/petcat", args: ["-w2"] });
    expect(config.targets.vic20.tools[0]).toEqual({ name: "petcat", path: "/tools/petcat", args: ["-l", "1201"] });
  });

  it("shows source hints and links in the configuration overview", async () => {
    const config = JSON.parse(await readFile(resolve("scripts/tools.example.json"), "utf8"));
    const choices = setupChoices(config, resolve("project"));
    const hint = (label: string) => choices.find((choice) => choice.label === label)?.source;
    expect(hint("spectrum: bas2tap")?.hint).toContain("BAS2TAP");
    expect(hint("atari800xl: basicParser")?.url).toBe("https://github.com/dmsc/tbxl-parser");
    expect(hint("atari800xl: dir2atr")?.hint).toContain("AtariSIO");
    expect(hint("atari800xl: dir2atr")?.hint).toContain("ATR/AtariSIO/tools");
    expect(hint("atari800xl: dir2atr")?.url).toBe("https://github.com/wudsn/wudsn-ide-tools");
    expect(hint("apple2: AppleCommander")?.hint).toContain("Tested with the Windows executable ac-windows-amd64-16.0.exe");
    expect(hint("apple2: AppleCommander")?.hint).toContain("JAR files are also supported in principle and require Java");
    expect(hint("apple2: AppleCommander")?.url).toBe("https://github.com/AppleCommander/AppleCommander/releases/tag/16.0");
    expect(choices.some((choice) => choice.label === "cpc: Caprice32 configuration")).toBe(false);
    expect(hint("agon: SD card folder")?.hint).toContain("bbcbasic24.bin");
    expect(choices.some((choice) => choice.label === "agon: working folder")).toBe(false);
    expect(hint("apple2: DOS system disk")?.hint).toContain("BLANK.DSK");
    const html = renderToolSetup(choices, config, "tools.json");
    expect(html).toContain("Included with VICE; on Windows, look for petcat.exe");
    expect(html).toContain('href="https://vice-emu.sourceforge.io/"');
    expect(html).toContain("Required before launching Apple II programs.");
  });

  it("retains separate petcat choices when existing paths differ", () => {
    const config = { targets: { c64: { petcat: { path: "c64-petcat" } }, vic20: { petcat: { path: "vic20-petcat" } } } };
    const choices = setupChoices(config, resolve("project"));
    expect(choices.map((choice) => choice.label)).toEqual(["c64: petcat", "vic20: petcat"]);
    choices[0].apply("new-c64-petcat");
    expect(config.targets.vic20.petcat.path).toBe("vic20-petcat");
  });

  it("groups shared petcat and both Commodore emulators in one section", async () => {
    const config = JSON.parse(await readFile(resolve("scripts/tools.example.json"), "utf8"));
    const choices = setupChoices(config, resolve("project"));
    const html = renderToolSetup(choices, config, "tools.json");
    const sections = [...html.matchAll(/<details><summary>([^<]+)<span class="completion"[\s\S]*?<\/details>/gu)];
    const commodore = sections.filter((section) => section[1] === "C64 and VIC-20");
    expect(commodore).toHaveLength(1);
    expect(commodore[0][0]).toContain('data-label="C64 and VIC-20: petcat"');
    expect(commodore[0][0]).toContain('data-label="c64: emulator"');
    expect(commodore[0][0]).toContain('data-label="vic20: emulator"');
    expect(commodore[0][0].match(/data-index="\d+"/gu)).toHaveLength(3);
    expect(classifyCompletion(["petcat.exe", "x64sc.exe", ""]).state).toBe("partial");
  });

  it("keeps distinct petcat paths labeled within the combined Commodore section", () => {
    const config = { targets: { c64: { petcat: { path: "c64-petcat" } }, vic20: { petcat: { path: "vic20-petcat" } } } };
    const html = renderToolSetup(setupChoices(config, resolve("project")), config, "tools.json");
    expect(html).toContain("Commodore 64 — petcat");
    expect(html).toContain("VIC-20 — petcat");
    expect([...html.matchAll(/<details><summary>C64 and VIC-20<span/gu)]).toHaveLength(1);
  });

  it("explains the required Apple II system disk in setup and its file picker", () => {
    const config = { targetConfigurations: { apple2: { emulator: { type: "applewin", path: "", dosDisk: "" } } } };
    const disk = setupChoices(config, resolve("project")).find((choice) => choice.label === "apple2: DOS system disk")!;
    expect(disk.description).toContain("DOS 3.3 system disk with HELLO");
    expect(disk.dialogTitle).toContain("not a blank disk");
    disk.apply("system.dsk");
    expect(config.targetConfigurations.apple2.emulator.dosDisk).toBe("system.dsk");
  });

  it("finds the AppleWin-distributed system disk beside the selected executable", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-applewin-disk-"));
    try {
      const executable = join(root, "AppleWin-x64.exe");
      const disk = join(root, "DOS 3.3 System Master - 680-0210-A.dsk");
      await writeFile(executable, "emulator");
      expect(await findAppleWinSystemDisk(executable)).toBeUndefined();
      await writeFile(join(root, "BLANK.DSK"), "not the system disk");
      expect(await findAppleWinSystemDisk(executable)).toBeUndefined();
      await writeFile(disk, "system disk");
      expect(await findAppleWinSystemDisk(executable)).toBe(disk);
      expect(await findAppleWinSystemDisk(join(root, "missing.exe"))).toBeUndefined();
      expect(await findAppleWinSystemDisk("relative.exe")).toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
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
    expect(html).toContain('<details><summary>ZX Spectrum<span class="completion"');
    expect(html).toContain("48K (spectrum48) — emulator");
    expect(html).toContain("&lt;bad &quot;path&quot;&gt;");
    expect(html).toContain("config &quot;&lt;unsafe&gt;&quot;");
    expect(html).toContain("Content-Security-Policy");
  });

  it("classifies empty, partially filled, and fully filled sections", () => {
    expect(classifyCompletion(["", "  "])).toEqual({ state: "empty", filled: 0, total: 2 });
    expect(classifyCompletion(["/path/to/tool", ""])).toEqual({ state: "partial", filled: 1, total: 2 });
    expect(classifyCompletion(["/path/to/tool", "/path/to/emulator"])).toEqual({ state: "complete", filled: 2, total: 2 });
    expect(classifyCompletion(["", "/path/to/emulator"])).toEqual({ state: "partial", filled: 1, total: 2 });
    expect(classifyCompletion(["petcat.exe", "missing.exe"], ["valid", "invalid"]).state).toBe("invalid");
    expect(classifyCompletion(["petcat.exe", "checking.exe"], ["valid", "checking"]).state).toBe("checking");
  });

  it("flags a missing emulator path in setup as the dashboard excludes it", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-setup-paths-"));
    try {
      await writeFile(join(root, "petcat.exe"), "tool");
      const config = { targets: { c64: { tools: [{ name: "petcat", path: "petcat.exe" }] } }, targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "missing.exe" } } } };
      const template = { targets: { c64: { tools: [{ name: "petcat" }] } } };
      const choices = setupChoices(config, root), emulator = choices.find((choice) => choice.label === "c64: emulator")!;
      expect(emulator.validation).toMatchObject({ state: "invalid", text: expect.stringContaining("not found") });
      expect(readyComputers(config, template, root)).toEqual([]);
      const html = renderToolSetup(choices, config, "tools.json");
      expect(html).toContain('data-path-state="invalid" aria-invalid="true"');
      expect(html).toContain("File not found or not accessible.");
      await writeFile(join(root, "missing.exe"), "emulator");
      expect(validateChoice(emulator, "missing.exe", root).state).toBe("valid");
      expect(readyComputers(config, template, root).map((computer) => computer.name)).toEqual(["c64"]);
      expect(validateChoice(emulator, root, root).state).toBe("invalid");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("checks the configured BBC BASIC file on the selected Agon SD card", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-setup-card-"));
    try {
      await mkdir(join(root, "card", "bin"), { recursive: true });
      const config = { targetConfigurations: { agon: { compilerTarget: "agon", emulator: { type: "fab-agon", path: "", sdcardPath: "card", basicBinary: "bin/custom.bin" } } } };
      const card = setupChoices(config, root).find((choice) => choice.label === "agon: SD card folder")!;
      expect(card.validation).toMatchObject({ state: "invalid", text: expect.stringContaining("bin/custom.bin") });
      await writeFile(join(root, "card", "bin", "custom.bin"), "basic");
      expect(validateChoice(card, "card", root).state).toBe("valid");
      expect(validateChoice(card, "", root).state).toBe("empty");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("updates the section badge as an invalid path is corrected and ignores stale checks", () => {
    const badge = { dataset: {} as Record<string, string>, textContent: "", title: "" };
    const notes = new Map<number, { hidden: boolean; textContent: string }>();
    const section = { querySelectorAll: () => inputs, querySelector: () => badge };
    const makeInput = (index: number, value: string, state: string) => ({
      value, dataset: { index: String(index), pathState: state } as Record<string, string>, attributes: {} as Record<string, string>,
      closest: () => section, matches: () => true,
      setAttribute(name: string, value: string) { this.attributes[name] = value; },
      removeAttribute(name: string) { delete this.attributes[name]; }
    });
    const inputs = [makeInput(0, "petcat.exe", "valid"), makeInput(1, "missing.exe", "invalid"), makeInput(2, "", "empty")];
    inputs.forEach((input) => notes.set(Number(input.dataset.index), { hidden: true, textContent: "" }));
    const listeners = new Map<string, (event: { target: typeof inputs[number] }) => void>();
    const buttons = new Map<string, () => void>();
    let receive: ((event: { data: unknown }) => void) | undefined;
    const timers: Array<() => void> = [], sent: unknown[] = [];
    const html = renderToolSetup([], {}, "tools.json");
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/u.exec(html)?.[1];
    expect(script).toBeDefined();
    runInNewContext(script!, {
      acquireVsCodeApi: () => ({ postMessage(message: unknown) { sent.push(message); } }),
      document: {
        querySelectorAll: (selector: string) => selector === "details" ? [section] : selector === "input[data-index]" ? inputs : [],
        getElementById: (id: string) => id.startsWith("tool-") ? inputs[Number(id.slice(5))] : id.startsWith("validation-") ? notes.get(Number(id.slice(11))) : id === "save" || id === "recheck" || id === "cancel" ? { addEventListener(_name: string, callback: () => void) { buttons.set(id, callback); } } : undefined,
        addEventListener: (name: string, callback: (event: { target: typeof inputs[number] }) => void) => { listeners.set(name, callback); }
      },
      window: { addEventListener: (_name: string, callback: typeof receive) => { receive = callback; } },
      setTimeout: (callback: () => void) => { timers.push(callback); return callback; }, clearTimeout() {}
    });
    expect(badge.dataset.state).toBe("invalid");
    expect(badge.textContent).toContain("1/3 valid");
    inputs[1].value = "emulator.exe";
    listeners.get("input")!({ target: inputs[1] });
    expect(badge.dataset.state).toBe("checking");
    for (const timer of timers.splice(0)) timer();
    expect(sent.at(-1)).toMatchObject({ command: "validatePath", index: 1, value: "emulator.exe" });
    receive!({ data: { command: "pathResult", index: 1, value: "missing.exe", state: "invalid", text: "Old result" } });
    expect(badge.dataset.state).toBe("checking");
    receive!({ data: { command: "pathResult", index: 1, value: "emulator.exe", state: "valid", text: "" } });
    expect(badge.dataset.state).toBe("partial");
    expect(badge.textContent).toContain("2/3 valid");
    inputs[2].value = "xvic.exe";
    listeners.get("input")!({ target: inputs[2] });
    receive!({ data: { command: "pathResult", index: 2, value: "xvic.exe", state: "valid", text: "" } });
    expect(badge.dataset.state).toBe("complete");
    expect(badge.textContent).toContain("3/3 valid");
    buttons.get("recheck")!();
    expect(badge.dataset.state).toBe("checking");
    receive!({ data: { command: "pathResult", index: 1, value: "emulator.exe", state: "invalid", text: "File not found or not accessible." } });
    expect(badge.dataset.state).toBe("invalid");
    expect(notes.get(1)).toMatchObject({ hidden: false, textContent: "File not found or not accessible." });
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
