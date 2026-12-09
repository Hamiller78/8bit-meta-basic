import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { setupChoices, loadSetup, saveSetup } = require("../vscode-extension/tool-setup.js") as {
  setupChoices: (configuration: object, projectRoot: string) => Array<{ label: string; kind: string; apply(value: string): void }>;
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
