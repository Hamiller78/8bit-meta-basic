import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("build scripts", () => {
  it("recognizes BAS2TAP errors despite its successful exit status", async () => {
    const { toolOutputReportsFailure } = await import("../scripts/tool-output.mjs");

    expect(toolOutputReportsFailure({ name: "bas2tap" }, 'ERROR in line 30, statement 1 - "OR" requires a numeric left value')).toBe(true);
    expect(toolOutputReportsFailure({ name: "bas2tap" }, "Done! Listing contains 2 lines.")).toBe(false);
    expect(toolOutputReportsFailure({ name: "custom", failureOutputPattern: "conversion failed" }, "Conversion failed after two lines")).toBe(true);
  });

  it("creates Atari LST bytes with Atari line endings", async () => {
    const { toAtariListingBytes } = await import("../scripts/lib/build-target.mjs");

    expect([...toAtariListingBytes("10 PRINT \"OK\"\r\n20 GOTO 10\n")]).toEqual([
      0x31,
      0x30,
      0x20,
      0x50,
      0x52,
      0x49,
      0x4e,
      0x54,
      0x20,
      0x22,
      0x4f,
      0x4b,
      0x22,
      0x9b,
      0x32,
      0x30,
      0x20,
      0x47,
      0x4f,
      0x54,
      0x4f,
      0x20,
      0x31,
      0x30,
      0x9b
    ]);
  });

  it("encodes international letters as one-byte ATASCII inside Atari string literals", async () => {
    const { toAtariListingBytes } = await import("../scripts/lib/build-target.mjs");

    expect([...toAtariListingBytes("10 PRINT \"üäÖöÜÄ\"\n")].slice(10, 16)).toEqual([10, 11, 12, 15, 16, 123]);
    expect(() => toAtariListingBytes("10 REM ä\n")).toThrow("only inside BASIC string literals");
  });

  it("creates Atari DOS-compatible filenames for disk directories", async () => {
    const { toAtariDosFileName } = await import("../scripts/lib/build-target.mjs");

    expect(toAtariDosFileName("colors", "lst")).toBe("COLORS.LST");
    expect(toAtariDosFileName("long-example_name", "basic")).toBe("LONGEXAM.BAS");
    expect(toAtariDosFileName("narf", ".bas")).toBe("NARF.BAS");
  });

  it("configures Atari tokenization before ATR packaging", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));
    const tools = config.targets.atari800xl.tools;

    expect(tools.map((tool: { name: string }) => tool.name)).toEqual(["basicParser", "dir2atr"]);
    expect(tools[0]).toMatchObject({
      inputArtifact: "atariListing",
      outputExtension: ".tokenized.bas",
      copyToArtifact: "atariDiskDirectory",
      copyExtension: "BAS"
    });
    expect(tools[1]).toMatchObject({
      inputArtifact: "atariDiskDirectory",
      outputExtension: ".atr"
    });
    expect(config.targetConfigurations.atari1.emulator).toMatchObject({
      type: "altirra",
      name: "Altirra",
      testOutputDevice: "shared-drive",
      sharedDrivePath: "build/transfer/altirra_drive",
      sharedDriveOutputPath: "build/transfer/altirra_drive/MCP.TXT",
      args: ["{artifact}"],
      artifactArgs: {
        atr: ["/disk", "{artifact}"],
        "tokenized-bas": ["/runbas", "{artifact}"]
      }
    });
  });

  it("configures the Atari800 emulator launch command", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));

    expect(config.targetConfigurations.atari2).toMatchObject({
      compilerTarget: "atari800xl",
      computer: { model: "Atari 800XL", basic: "built-in Atari BASIC", romSet: "original Atari ROMs" },
      emulator: {
      type: "atari800",
      name: "Atari800",
      testOutputDevice: "shared-drive",
      sharedDriveSpec: "H1:MCP.TXT",
      sharedDrivePath: "build/transfer/atari800_drive",
      sharedDriveOutputPath: "build/transfer/atari800_drive/MCP.TXT",
      args: ["-xl", "-pal", "-basic", "-H1", "{sharedDrive}", "-hreadwrite", "-run", "{artifact}"]
      }
    });
  });

  it("configures the C64 emulator launch command", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));

    expect(config.targets.c64.tools[0].inputTransform).toBe("c64-petcat");
    expect(config.targetConfigurations.c64.emulator).toMatchObject({
      type: "vice",
      name: "x64sc",
      testOutputDevice: "rs232",
      args: ["-autostart", "{artifact}", "-autostart-warp"],
      testArgs: ["-warp"]
    });
  });

  it("configures VIC-20 packaging for VICE and THEVIC20", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));

    expect(config.targets.vic20.theVic20).toEqual({ videoStandard: "pal", memory: "35k" });
    expect(config.targets.vic20.tools[0]).toMatchObject({
      name: "petcat",
      inputTransform: "c64-petcat",
      args: ["-w2", "-l", "1201", "-o", "{output}", "--", "{input}"],
      outputExtension: ".prg"
    });
  });

  it("writes a matching THEVIC20 CJM sidecar with expanded memory and joystick 1", async () => {
    const { theVic20ConfigurationText, writeTheVic20Configuration } = await import("../scripts/lib/build-target.mjs");
    const directory = await mkdtemp(join(tmpdir(), "metabasic-thevic20-"));
    try {
      const prgPath = join(directory, "demo.prg");
      await writeFile(prgPath, Buffer.from([0x01, 0x12]));
      const cjmPath = await writeTheVic20Configuration(prgPath);

      expect(cjmPath).toBe(join(directory, "demo.cjm"));
      expect(await readFile(cjmPath, "utf8")).toBe(
        "X:vic,pal,35k\nJ:1*:JU,JD,JL,JR,JF,JF,JF,JF,JF,JF,JF,JF,JF,JF,JF\n"
      );
      expect(theVic20ConfigurationText({ videoStandard: "ntsc", memory: "24k" })).toContain("X:vic,ntsc,24k");
      expect(() => theVic20ConfigurationText({ memory: "all" })).toThrow("Unsupported THEVIC20 memory setting");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("prepares petcat input for both C64 character sets", async () => {
    const { transformToolInput } = await import("../scripts/lib/build-target.mjs");

    const source = '10 PRINT "READY Mixed AE {rvon}";NAME$\n20 REM Keep syntax tokenizable\n';
    expect(transformToolInput(source, "c64-petcat", { font: [] })).toBe(
      '10 print "ready mixed ae {rvon}";name$\n20 rem keep syntax tokenizable\n'
    );
    expect(transformToolInput(source, "c64-petcat", { font: ["lowercase"] })).toBe(
      '10 print "READY Mixed AE {rvon}";name$\n20 rem keep syntax tokenizable\n'
    );
  });

  it("adds VICE warp arguments for C64 test launches only", async () => {
    const { c64EmulatorArgsTemplate } = await import("../scripts/lib/launch-c64.mjs");
    const emulator = {
      args: ["-autostart", "{artifact}", "-autostart-warp"],
      testArgs: ["-warp"],
      rs232Args: ["-rsuserbaud", "2400", "-rsdev1baud", "2400"]
    };

    expect(c64EmulatorArgsTemplate(emulator, { testMode: false, testPrinterOutput: false })).toEqual(emulator.args);
    expect(c64EmulatorArgsTemplate(emulator, { testMode: true, testPrinterOutput: true, deviceArgs: emulator.rs232Args })).toEqual([
      "-autostart",
      "{artifact}",
      "-autostart-warp",
      "-warp",
      "-rsuserbaud",
      "2400",
      "-rsdev1baud",
      "2400"
    ]);
  });

  it("configures C64 RS232 capture through a local endpoint", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));

    const emulator = config.targetConfigurations.c64.emulator;
    expect(emulator.printerArgs).toContain("-iecdevice4");
    expect(emulator.printerArgs).not.toContain("-busdevice4");
    expect(emulator.rs232OutputPath).toBe("build/transfer/rs232/{profile}/{targetConfiguration}/{sourceName}.txt");
    expect(emulator.rs232Args).toContain("-userportdevice");
    expect(emulator.rs232Args).not.toContain("-rsuser");
    expect(emulator.rs232Args).toContain("{rs232Endpoint}");
    expect(emulator.rs232Args).not.toContain("{rs232Output}");
  });

  it("decodes C64 PETSCII RS232 test output as readable host text", async () => {
    const { decodePetsciiText } = await import("../scripts/lib/rs232-capture.mjs");

    expect(decodePetsciiText(Buffer.from([0xcd, 0xc5, 0xd4, 0xc1, 0x20, 0xc3, 0x68, 0x61, 0x72, 0x0d]))).toBe("META Char\n");
  });

  it("configures the Spectrum emulator launch command", async () => {
    const config = JSON.parse(await readFile("scripts/tools.example.json", "utf8"));

    expect(config.targetConfigurations.spectrum48).toMatchObject({
      compilerTarget: "spectrum",
      computer: { model: "ZX Spectrum 48K", ramKib: 48 },
      emulator: {
      type: "fuse",
      name: "Fuse",
      testOutputDevice: "text-printer",
      args: ["--machine", "48", "-tape", "{artifact}", "-auto-play"],
      testArgs: ["--speed", "1000"],
      printerArgs: ["--printer", "--zxprinter", "--textfile", "{printerOutput}", "--graphicsfile", "{nullDevice}"]
      }
    });
    expect(config.targetConfigurations.spectrum128).toMatchObject({
      compilerTarget: "spectrum",
      computer: { model: "ZX Spectrum 128K", ramKib: 128 },
      emulator: { type: "fuse", args: ["--machine", "128", "-tape", "{artifact}", "-auto-play"] }
    });
  });

  it("adds Fuse speed-up arguments for test and explicit fast launches", async () => {
    const { spectrumEmulatorArgsTemplate } = await import("../scripts/lib/launch-spectrum.mjs");
    const emulator = { args: ["-tape", "{artifact}"], printerArgs: ["--textfile", "{printerOutput}", "--graphicsfile", "{nullDevice}"] };

    expect(spectrumEmulatorArgsTemplate(emulator, { testMode: false, testPrinterOutput: false })).toEqual(["-tape", "{artifact}"]);
    expect(spectrumEmulatorArgsTemplate(emulator, { testMode: false, fast: true, testPrinterOutput: false })).toEqual([
      "-tape",
      "{artifact}",
      "--speed",
      "1000"
    ]);
    expect(spectrumEmulatorArgsTemplate(emulator, { testMode: true, testPrinterOutput: true, deviceArgs: emulator.printerArgs })).toEqual([
      "-tape",
      "{artifact}",
      "--speed",
      "1000",
      "--textfile",
      "{printerOutput}",
      "--graphicsfile",
      "{nullDevice}"
    ]);
  });

  it("adds VICE warp arguments for C64 benchmark launches", async () => {
    const { c64EmulatorArgsTemplate } = await import("../scripts/lib/launch-c64.mjs");
    const emulator = { args: ["-autostart", "{artifact}"], testArgs: ["-warp"] };

    expect(c64EmulatorArgsTemplate(emulator, { testMode: false, fast: false })).toEqual(["-autostart", "{artifact}"]);
    expect(c64EmulatorArgsTemplate(emulator, { testMode: false, fast: true })).toEqual(["-autostart", "{artifact}", "-warp"]);
  });

  it("restarts Fuse under its executable and application process names", async () => {
    const { linuxProcessIdsForExecutable, spectrumEmulatorProcessNames } = await import("../scripts/lib/launch-spectrum.mjs");

    expect(spectrumEmulatorProcessNames("/usr/bin/fuse-gtk", { name: "Fuse" })).toEqual(["fuse-gtk", "fuse"]);
    expect(spectrumEmulatorProcessNames("/opt/fuse/custom-fuse", { name: "Fuse emulator", processNames: ["fuse-real"] })).toEqual([
      "custom-fuse",
      "fuse-real"
    ]);

    if (process.platform === "linux") {
      const procRoot = await mkdtemp(join(tmpdir(), "metabasic-proc-"));
      const executable = join(procRoot, "fuse-gtk");
      await writeFile(executable, "");
      await mkdir(join(procRoot, "101"));
      await mkdir(join(procRoot, "102"));
      await symlink(executable, join(procRoot, "101", "exe"));
      await symlink(join(procRoot, "other"), join(procRoot, "102", "exe"));

      expect(await linuxProcessIdsForExecutable(executable, procRoot)).toEqual([101]);
    }
  });

  it("finds all configured emulator launch targets", async () => {
    const { configuredLaunchTargets } = await import("../scripts/lib/launch-all-targets.mjs");

    expect(
      configuredLaunchTargets({ targetConfigurations: {
        spectrum48: { compilerTarget: "spectrum", emulator: { type: "fuse", path: "fuse" } },
        atari1: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "" } },
        atari2: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800" } },
        c64: { compilerTarget: "c64", emulator: { type: "vice", path: "x64sc" } }
      } }).map((entry: { script: string }) => entry.script)
    ).toEqual(["scripts/launch-spectrum.mjs", "scripts/launch-atari800.mjs", "scripts/launch-c64.mjs"]);

    expect(
      configuredLaunchTargets({ targetConfigurations: {
        spectrum48: { compilerTarget: "spectrum", emulator: { type: "fuse", path: "fuse" } },
        atari1: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "altirra" } },
        atari2: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800" } },
        c64: { compilerTarget: "c64", emulator: { type: "vice", path: "x64sc" } }
      } }).map((entry: { script: string }) => entry.script)
    ).toEqual(["scripts/launch-spectrum.mjs", "scripts/launch-atari.mjs", "scripts/launch-atari800.mjs", "scripts/launch-c64.mjs"]);

    expect(
      configuredLaunchTargets(
        { targetConfigurations: {
          spectrum48: { compilerTarget: "spectrum", emulator: { type: "fuse", path: "fuse" } },
          atari1: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "altirra" } },
          atari2: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800" } },
          c64: { compilerTarget: "c64", emulator: { type: "vice", path: "x64sc" } }
        } },
        { targetConfigurations: ["atari2"] }
      ).map((entry: { script: string }) => entry.script)
    ).toEqual(["scripts/launch-atari800.mjs"]);
  });

  it("resolves freely named target configurations independently of compiler targets", async () => {
    const { launcherScriptFor, resolveTargetConfiguration } = await import("../scripts/target-configurations.mjs");
    const config = {
      targetConfigurations: {
        atari1: {
          compilerTarget: "atari800xl",
          computer: { model: "Atari 800XL", romSet: "replacement ROMs" },
          emulator: { type: "altirra", path: "altirra" }
        },
        atari2: {
          compilerTarget: "atari800xl",
          computer: { model: "Atari 800XL", romSet: "original ROMs" },
          emulator: { type: "atari800", path: "atari800" }
        }
      }
    };

    expect(resolveTargetConfiguration(config, "atari1").computer.romSet).toBe("replacement ROMs");
    expect(resolveTargetConfiguration(config, "atari2").computer.romSet).toBe("original ROMs");
    expect(launcherScriptFor(resolveTargetConfiguration(config, "atari1"))).toBe("scripts/launch-atari.mjs");
    expect(launcherScriptFor(resolveTargetConfiguration(config, "atari2"))).toBe("scripts/launch-atari800.mjs");
    expect(() => resolveTargetConfiguration(config, "atari1", { emulatorType: "atari800" })).toThrow("not \"atari800\"");
  });

  it("parses the target configuration as the generic launcher's positional selection", async () => {
    const { parseLaunchTargetArgs } = await import("../scripts/launch-target.mjs");

    expect(parseLaunchTargetArgs(["spectrum128", "--source", "game.mbas"])).toMatchObject({
      targetConfiguration: "spectrum128",
      forwardedArgs: ["--source", "game.mbas"]
    });
    expect(() => parseLaunchTargetArgs(["spectrum48", "--target-configuration", "spectrum128"])).toThrow(
      "first positional argument"
    );
  });

  it("derives build artifact names from single sources and project configs", async () => {
    const { programIdentity } = await import("../scripts/lib/build-target.mjs");

    expect(programIdentity(process.cwd(), "examples/colors.mbas").name).toBe("colors");
    expect(programIdentity(process.cwd(), "examples/colors.mbas", "examples/multifile/metabasic.json").name).toBe("multifile");
    expect(programIdentity(process.cwd(), "examples/colors.mbas", "examples/demo-build.json").name).toBe("demo-build");
    expect(programIdentity(process.cwd(), "examples/colors.mbas", undefined, "examples/project-demo").name).toBe("project-demo");
  });

  it("writes conventional project build configs for source and test mode", async () => {
    const { writeProjectBuildConfig } = await import("../scripts/lib/build-target.mjs");
    const dir = await mkdtemp(join(tmpdir(), "mbas-project-"));

    await mkdir(join(dir, "demo", "source"), { recursive: true });
    await mkdir(join(dir, "demo", "tests"), { recursive: true });
    await writeFile(join(dir, "demo", "source", "main.mbas"), 'print "MAIN"\n', "utf8");
    await writeFile(join(dir, "demo", "source", "math.mbas"), "function Double(Value)\nreturn Value * 2\nend function\n", "utf8");
    await writeFile(join(dir, "demo", "tests", "math-tests.mbas"), "test DoubleWorks()\nassert_eq 8, Double(4)\nend test\n", "utf8");
    await writeFile(join(dir, "demo", "metabasic.json"), JSON.stringify({
      textsDir: "translations",
      language: "de",
      font: ["lowercase", "international"],
      minimumScreenColumns: 40,
      minimumScreenRows: 24,
      testScreenOutput: true,
      files: ["source/math.mbas", "source/main.mbas"]
    }), "utf8");

    const sourceConfigPath = await writeProjectBuildConfig({ cwd: dir, projectPath: "demo", outDir: "build" });
    const testConfigPath = await writeProjectBuildConfig({ cwd: dir, projectPath: "demo", outDir: "build", testMode: true });
    const printerConfigPath = await writeProjectBuildConfig({ cwd: dir, projectPath: "demo", outDir: "build", testMode: true, testPrinterOutput: true, testOutputDevice: "rs232" });
    const sourceConfig = JSON.parse(await readFile(sourceConfigPath, "utf8"));
    const testConfig = JSON.parse(await readFile(testConfigPath, "utf8"));
    const printerConfig = JSON.parse(await readFile(printerConfigPath, "utf8"));

    expect(sourceConfig.testMode).toBe(false);
    expect(sourceConfig.testScreenOutput).toBeUndefined();
    expect(sourceConfig.textsDir).toBe(join(dir, "demo", "translations"));
    expect(sourceConfig.language).toBe("de");
    expect(sourceConfig.font).toEqual(["lowercase", "international"]);
    expect(sourceConfig.minimumScreenColumns).toBe(40);
    expect(sourceConfig.minimumScreenRows).toBe(24);
    expect(sourceConfig.files.map((file: string) => file.endsWith(".mbas"))).toEqual([true, true]);
    expect(sourceConfig.files.map((file: string) => file.split(/[\\/]/u).at(-1))).toEqual(["math.mbas", "main.mbas"]);
    expect(testConfig.testMode).toBe(true);
    expect(testConfig.testScreenOutput).toBe(true);
    expect(testConfig.language).toBe("de");
    expect(testConfig.font).toEqual(["lowercase", "international"]);
    expect(testConfig.minimumScreenColumns).toBe(40);
    expect(testConfig.minimumScreenRows).toBe(24);
    expect(testConfig.files).toHaveLength(3);
    expect(testConfig.files.at(-1)).toContain("math-tests.mbas");
    expect(printerConfig.testPrinterOutput).toBe(true);
    expect(printerConfig.testOutputDevice).toBe("rs232");
  });

  it("filters conventional project tests by module name", async () => {
    const { writeProjectBuildConfig } = await import("../scripts/lib/build-target.mjs");
    const dir = await mkdtemp(join(tmpdir(), "mbas-project-module-"));

    await mkdir(join(dir, "demo", "source"), { recursive: true });
    await mkdir(join(dir, "demo", "tests"), { recursive: true });
    await writeFile(join(dir, "demo", "source", "main.mbas"), 'print "MAIN"\n', "utf8");
    await writeFile(join(dir, "demo", "source", "math.mbas"), "function Double(Value)\nreturn Value * 2\nend function\n", "utf8");
    await writeFile(join(dir, "demo", "tests", "math-tests.mbas"), "test MathWorks()\nassert_true 1\nend test\n", "utf8");
    await writeFile(join(dir, "demo", "tests", "ui-tests.mbas"), "test UiWorks()\nassert_true 1\nend test\n", "utf8");

    const testConfigPath = await writeProjectBuildConfig({ cwd: dir, projectPath: "demo", outDir: "build", testMode: true, moduleName: "math" });
    const testConfig = JSON.parse(await readFile(testConfigPath, "utf8"));

    expect(testConfig.files).toHaveLength(3);
    expect(testConfig.files.at(-1)).toContain("math-tests.mbas");
    expect(testConfig.files.join("\n")).not.toContain("ui-tests.mbas");
  });

  it("creates conventional project and module scaffolds without overwriting files", async () => {
    const { addModule, createProject } = await import("../scripts/lib/scaffold-project.mjs");
    const dir = await mkdtemp(join(tmpdir(), "mbas-scaffold-"));

    await createProject({ cwd: dir, projectPath: "demo" });
    await addModule({ cwd: dir, projectPath: "demo", moduleName: "math" });

    expect(await readFile(join(dir, "demo", "source", "main.mbas"), "utf8")).toContain('print "DEMO"');
    expect(JSON.parse(await readFile(join(dir, "demo", "metabasic.json"), "utf8"))).toMatchObject({ minimumScreenColumns: 22 });
    expect(await readFile(join(dir, "demo", "tests", "main-tests.mbas"), "utf8")).toContain("test ProjectStarts()");
    expect(await readFile(join(dir, "demo", "AGENTS.md"), "utf8")).toContain("application skill");
    expect(await readFile(join(dir, "demo", ".agents", "skills", "metabasic-app", "SKILL.md"), "utf8")).toContain("name: metabasic-app");
    expect(await readFile(join(dir, "demo", ".metabasic", "docs", "language-reference.md"), "utf8")).toContain("Meta-BASIC language reference");
    expect(await readFile(join(dir, "demo", ".metabasic", "docs", "LICENSE"), "utf8")).toBe(await readFile("LICENSE", "utf8"));
    expect(await readFile(join(dir, "demo", "source", "math.mbas"), "utf8")).toContain("function MathDouble(Value)");
    expect(await readFile(join(dir, "demo", "tests", "math-tests.mbas"), "utf8")).toContain("test MathDoubleWorks()");
    await expect(addModule({ cwd: dir, projectPath: "demo", moduleName: "math" })).rejects.toThrow("Refusing to overwrite existing file");
  });

  it("preserves existing agent guidance when scaffolding into a directory", async () => {
    const { createProject } = await import("../scripts/lib/scaffold-project.mjs");
    const dir = await mkdtemp(join(tmpdir(), "mbas-scaffold-guidance-"));
    try {
      await mkdir(join(dir, ".agents", "skills", "metabasic-app"), { recursive: true });
      await mkdir(join(dir, ".metabasic", "docs"), { recursive: true });
      await writeFile(join(dir, "AGENTS.md"), "Existing instructions");
      await writeFile(join(dir, ".agents", "skills", "metabasic-app", "SKILL.md"), "Existing skill");
      await writeFile(join(dir, ".metabasic", "docs", "language-reference.md"), "Existing reference");
      await createProject({ projectPath: dir });
      expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toBe("Existing instructions");
      expect(await readFile(join(dir, ".agents", "skills", "metabasic-app", "SKILL.md"), "utf8")).toBe("Existing skill");
      expect(await readFile(join(dir, ".metabasic", "docs", "language-reference.md"), "utf8")).toBe("Existing reference");
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it("finds all Meta-BASIC sources in one directory", async () => {
    const { findMbasSources } = await import("../scripts/lib/build-directory.mjs");
    const dir = await mkdtemp(join(tmpdir(), "mbas-dir-"));

    await writeFile(join(dir, "beta.MBAS"), "print \"B\"\n", "utf8");
    await writeFile(join(dir, "alpha.mbas"), "print \"A\"\n", "utf8");
    await writeFile(join(dir, "notes.txt"), "ignore me\n", "utf8");

    expect(await findMbasSources(".", { cwd: dir })).toEqual(["./alpha.mbas", "./beta.MBAS"]);
  });
});
