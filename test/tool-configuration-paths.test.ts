import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadToolConfiguration, resolveProjectToolPaths } from "../scripts/target-configurations.mjs";

describe("project tool configuration paths", () => {
  it("resolves configured host paths and default captures without changing machine or SD-card paths", () => {
    const root = resolve("external-project");
    const absolute = resolve("elsewhere", "emulator.exe");
    const original = { targets: {
      spectrum: { tools: [{ name: "bas2tap", path: "tools/bas2tap.exe", args: ["{input}", "{output}"] }] },
      c64: { petcat: { path: "tools/petcat.exe" }, theVic20: { memory: "35k" } }
    }, targetConfigurations: {
      spectrum: { compilerTarget: "spectrum", emulator: { type: "fuse", path: absolute, printerOutputPath: "captures/{profile}/{sourceName}.txt" } },
      altirra: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "emulators/altirra.exe" } },
      atari800: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800.exe", sharedDrivePath: "custom-drive" } },
      agon: { compilerTarget: "agon", emulator: { type: "fab-agon", path: "agon.exe", workingDirectory: "tools/agon", sdcardPath: "card", basicBinary: "bin/basic.bin", cardProgramName: "game.bbc" } },
      apple2: { compilerTarget: "apple2", emulator: { type: "applewin", path: "apple.exe", javaPath: "java", dosDisk: "media/dos.dsk", appleCommander: "tools/ac.jar", acceptedConfig: "apple.ini" } },
      kc85: { compilerTarget: "kc85", emulator: { type: "jkcemu", path: "tools/jkcemu.jar", javaPath: "runtime/javaw.exe" } }
    } };
    const value = resolveProjectToolPaths(original, root);
    expect(value.targets.spectrum.tools[0].path).toBe(join(root, "tools/bas2tap.exe"));
    expect(value.targets.spectrum.tools[0].args).toEqual(["{input}", "{output}"]);
    expect(value.targets.c64.petcat.path).toBe(join(root, "tools/petcat.exe"));
    expect(value.targets.c64.theVic20.memory).toBe("35k");
    expect(value.targetConfigurations.spectrum.emulator.path).toBe(absolute);
    expect(value.targetConfigurations.spectrum.emulator.printerOutputPath).toBe(join(root, "captures/{profile}/{sourceName}.txt"));
    expect(value.targetConfigurations.spectrum.emulator.rs232OutputPath).toBe(join(root, "build/transfer/rs232/{profile}/{target}/{sourceName}.txt"));
    expect(value.targetConfigurations.altirra.emulator.sharedDrivePath).toBe(join(root, "build/transfer/altirra_drive"));
    expect(value.targetConfigurations.atari800.emulator.sharedDrivePath).toBe(join(root, "custom-drive"));
    expect(value.targetConfigurations.agon.emulator).toMatchObject({ workingDirectory: join(root, "tools/agon"), sdcardPath: join(root, "card"), basicBinary: "bin/basic.bin", cardProgramName: "game.bbc" });
    expect(value.targetConfigurations.apple2.emulator).toMatchObject({ javaPath: "java", dosDisk: join(root, "media/dos.dsk"), appleCommander: join(root, "tools/ac.jar"), acceptedConfig: join(root, "apple.ini") });
    expect(value.targetConfigurations.kc85.emulator.javaPath).toBe(join(root, "runtime/javaw.exe"));
    expect(original.targets.spectrum.tools[0].path).toBe("tools/bas2tap.exe");
  });

  it("keeps standalone CLI paths unchanged when no project root is supplied", async () => {
    const dir = await mkdtemp(join(tmpdir(), "metabasic-tools-"));
    try {
      const config = { targets: { spectrum: { tools: [{ name: "x", path: "tools/x" }] } } };
      await writeFile(join(dir, "tools.json"), JSON.stringify(config));
      expect(await loadToolConfiguration(dir, "tools.json")).toEqual(config);
      expect(JSON.parse(await readFile(join(dir, "tools.json"), "utf8"))).toEqual(config);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
