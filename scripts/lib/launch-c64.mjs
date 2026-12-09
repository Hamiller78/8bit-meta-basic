import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { buildTarget, outputPathFor, programIdentity } from "./build-target.mjs";
import { parseDeviceKind } from "../device-options.mjs";
import { loadToolConfiguration, resolveTargetConfiguration } from "../target-configurations.mjs";
import { reportTestLaunch } from "./test-launch-report.mjs";

const defaultSource = "examples/colors.mbas";
const defaultOutDir = "build";
const defaultProfile = "release";
const defaultToolConfig = "scripts/tools.local.json";
const defaultTestOutputDevice = "rs232";

async function launchC64(options) {
  const cwd = options.cwd ?? process.cwd();
  const config = await loadToolConfiguration(cwd, options.configPath);
  const targetConfiguration = resolveTargetConfiguration(config, options.targetConfiguration, {
    emulatorType: "vice"
  });
  const compilerTarget = targetConfiguration.compilerTarget;
  const emulator = targetConfiguration.emulator;
  const testOutputDevice = options.testOutputDevice ?? configuredTestOutputDevice(emulator, defaultTestOutputDevice);

  await buildTarget({
    target: compilerTarget,
    profile: options.profile,
    source: options.source,
    buildConfigPath: options.buildConfigPath,
    projectPath: options.projectPath,
    language: options.language,
    font: options.font,
    fileStorage: options.fileStorage,
    testMode: options.testMode,
    testScreenOutput: options.testScreenOutput,
    testPrinterOutput: options.testMode ? options.testPrinterOutput : false,
    testOutputDevice,
    moduleName: options.moduleName,
    outDir: options.outDir,
    configPath: options.configPath,
    runBuild: options.runBuild,
    runTools: true
  });

  const program = programIdentity(cwd, options.source, options.buildConfigPath, options.projectPath);
  const artifact = outputPathFor(cwd, options.outDir, options.profile, compilerTarget, program.name, ".prg");
  if (!(await exists(artifact))) {
    throw new Error(`${targetConfiguration.computer?.model ?? compilerTarget} launch artifact not found: ${artifact}. Check that petcat is configured and produced a .prg file.`);
  }

  if (!emulator?.path) {
    throw new Error(`No emulator path configured for target configuration "${options.targetConfiguration}" in ${options.configPath}.`);
  }

  const emulatorPath = resolve(cwd, emulator.path);
  if (!(await exists(emulatorPath))) {
    throw new Error(`${targetConfiguration.computer?.model ?? compilerTarget} emulator not found at ${emulator.path}.`);
  }

  if (options.restart) {
    await terminateExistingEmulator(emulatorPath);
  }

  const replacements = {
    artifact,
    source: program.inputPath,
    sourceName: program.name,
    profile: options.profile,
    target: compilerTarget,
    targetConfiguration: options.targetConfiguration,
    printerOutput: deviceOutputPath(cwd, emulator, options, program.name, compilerTarget, "printer"),
    rs232Output: deviceOutputPath(cwd, emulator, options, program.name, compilerTarget, "rs232"),
    rs232Endpoint: undefined
  };
  if (options.testPrinterOutput) {
    await prepareDeviceOutput(testOutputDevice === "rs232" ? replacements.rs232Output : replacements.printerOutput);
  }
  let captureHelper;
  if (options.testPrinterOutput && testOutputDevice === "rs232") {
    captureHelper = await startRs232Capture(cwd, replacements.rs232Output, options, emulator, program.name);
    replacements.rs232Endpoint = captureHelper.endpoint;
  }
  const deviceArgs = testOutputDevice === "rs232" ? emulator.rs232Args ?? [] : emulator.printerArgs ?? [];
  const argsTemplate = c64EmulatorArgsTemplate(emulator, {
    testMode: options.testMode,
    fast: options.fast,
    testPrinterOutput: options.testPrinterOutput,
    deviceArgs
  });
  const args = argsTemplate.map((arg) => replacePlaceholders(arg, replacements));

  const child = spawn(emulatorPath, args, {
    cwd,
    detached: true,
    stdio: "ignore",
    windowsHide: options.hidden
  });
  if (options.testMode && options.testPrinterOutput && process.env.METABASIC_TEST_RUN_TOKEN) {
    try { await new Promise((done, fail) => { child.once("spawn", done); child.once("error", fail); }); }
    catch (error) { if (captureHelper?.pid) { try { process.kill(captureHelper.pid); } catch {} } throw error; }
    reportTestLaunch({ pid: child.pid, helperPid: captureHelper?.pid, capture: testOutputDevice === "rs232" ? replacements.rs232Output : replacements.printerOutput, managed: false });
  }
  child.unref();

  console.log(
    `launched target configuration "${options.targetConfiguration}" (${targetConfiguration.computer?.model ?? compilerTarget}) in ${emulator.name ?? "VICE"} with ${relativeToCwd(cwd, artifact)}`
  );
}

export function c64EmulatorArgsTemplate(emulator = {}, options = {}) {
  const baseArgs = emulator.args ?? ["-autostart", "{artifact}", "-autostart-warp"];
  const testArgs = options.testMode || options.fast ? emulator.testArgs ?? ["-warp"] : [];
  const deviceArgs = options.testPrinterOutput ? options.deviceArgs ?? [] : [];
  return [...baseArgs, ...testArgs, ...deviceArgs];
}

function parseArgs(argv) {
  const options = {
    source: defaultSource,
    buildConfigPath: undefined,
    projectPath: undefined,
    testMode: false,
    testScreenOutput: false,
    testPrinterOutput: false,
    testOutputDevice: undefined,
    moduleName: undefined,
    profile: defaultProfile,
    outDir: defaultOutDir,
    configPath: defaultToolConfig,
    targetConfiguration: "c64",
    runBuild: true,
    restart: false,
    fast: false,
    fileStorage: undefined,
    hidden: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--language" || arg === "--font") {
      const value = readValue(argv, index, arg);
      options[arg === "--language" ? "language" : "font"] = value;
      index += 1;
      continue;
    }
    if (arg === "--file-storage") {
      options.fileStorage = readValue(argv, index, arg);
      if (options.fileStorage !== "disk" && options.fileStorage !== "tape") throw new Error('Expected "disk" or "tape" for --file-storage.');
      index += 1;
      continue;
    }

    if (arg === "--source") {
      options.source = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--build-config") {
      options.buildConfigPath = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--project") {
      options.projectPath = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--run-tests") {
      options.testMode = true;
      continue;
    }
    if (arg === "--test-screen-output") {
      options.testScreenOutput = true;
      continue;
    }
    if (arg === "--printer-output") {
      options.testPrinterOutput = true;
      continue;
    }
    if (arg === "--test-output-device") {
      options.testOutputDevice = parseDeviceKind(readValue(argv, index, arg));
      index += 1;
      continue;
    }
    if (arg === "--module") {
      options.moduleName = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--profile") {
      options.profile = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--out-dir") {
      options.outDir = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--config") {
      options.configPath = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--target-configuration") {
      options.targetConfiguration = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--skip-build") {
      options.runBuild = false;
      continue;
    }
    if (arg === "--fast") {
      options.fast = true;
      continue;
    }
    if (arg === "--hidden") {
      options.hidden = true;
      continue;
    }
    if (arg === "--restart" || arg === "--kill-existing") {
      options.restart = true;
      continue;
    }

    throw new Error(`Unknown option "${arg}".`);
  }

  const selectedInputs = [options.source !== defaultSource, Boolean(options.buildConfigPath), Boolean(options.projectPath)].filter(Boolean).length;
  if (selectedInputs > 1) {
    throw new Error("Specify only one of --source, --build-config, or --project.");
  }
  if (options.moduleName && (!options.projectPath || !options.testMode)) {
    throw new Error("--module can only be used with --project and --run-tests.");
  }
  if (options.testScreenOutput && !options.testMode) {
    throw new Error("--test-screen-output can only be used with --run-tests.");
  }
  return options;
}

function readValue(argv, index, option) {
  const value = argv[index + 1];
  if (!value) {
    throw new Error(`Missing value for ${option}.`);
  }
  return value;
}

function configuredTestOutputDevice(emulator, fallback) {
  return emulator?.testOutputDevice ? parseDeviceKind(emulator.testOutputDevice, "emulator.testOutputDevice") : fallback;
}

function replacePlaceholders(value, replacements) {
  return value.replaceAll(/\{([A-Za-z][A-Za-z0-9-]*)\}/g, (match, key) => replacements[key] ?? match);
}

function deviceOutputPath(cwd, emulator, options, sourceName, target, device) {
  const template = device === "rs232"
    ? emulator.rs232OutputPath ?? "build/transfer/rs232/{profile}/{target}/{sourceName}.txt"
    : emulator.printerOutputPath ?? "build/transfer/printer/{profile}/{target}/{sourceName}.txt";
  return resolve(cwd, replacePlaceholders(template, { profile: options.profile, target, targetConfiguration: options.targetConfiguration, sourceName }));
}

async function prepareDeviceOutput(path) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "", "utf8");
}

async function startRs232Capture(cwd, outputPath, options, emulator, sourceName) {
  const scriptPath = resolve(cwd, "scripts/rs232-capture.mjs");
  const readyPath = resolve(
    cwd,
    options.outDir,
    "temporary", "rs232-capture",
    `${options.profile}-c64-${safeName(sourceName)}-${Date.now()}.json`
  );
  await mkdir(dirname(readyPath), { recursive: true });

  const child = spawn(process.execPath, [
    scriptPath,
    "--output",
    outputPath,
    "--port",
    String(emulator.rs232CapturePort ?? 0),
    "--ready",
    readyPath
  ], {
    cwd,
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  child.unref();

  const ready = await waitForCaptureReady(readyPath);
  return { endpoint: `${ready.host}:${ready.port}`, pid: child.pid };
}

async function waitForCaptureReady(readyPath) {
  const deadline = Date.now() + 3000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      return JSON.parse(await readFile(readyPath, "utf8"));
    } catch (error) {
      lastError = error;
      await sleep(50);
    }
  }
  throw new Error(`RS232 capture endpoint did not start. ${lastError instanceof Error ? lastError.message : ""}`.trim());
}

function safeName(value) {
  return value.replaceAll(/[^A-Za-z0-9_-]/g, "");
}

async function terminateExistingEmulator(emulatorPath) {
  const executableName = basename(emulatorPath);
  if (process.platform === "win32") {
    await runBestEffort("taskkill", ["/F", "/IM", executableName]);
    return;
  }

  await runBestEffort("pkill", ["-x", executableName]);
}

function runBestEffort(command, args) {
  return new Promise((resolveRun) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", () => resolveRun());
    child.on("exit", () => resolveRun());
  });
}

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function relativeToCwd(cwd, path) {
  return path.startsWith(cwd) ? path.slice(cwd.length + 1) : path;
}

export async function runLaunchC64Cli() {
  try {
    await launchC64(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

