import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { buildTarget, outputPathFor, programIdentity } from "./build-target.mjs";
import { parseDeviceKind } from "../device-options.mjs";
import { loadToolConfiguration, resolveTargetConfiguration } from "../target-configurations.mjs";
import { tokenizeAgonBasic } from "./agon-basic-tokenizer.mjs";
import { reportTestLaunch } from "./test-launch-report.mjs";

const defaultSource = "examples/colors.mbas";
const defaultOutDir = "build";
const defaultProfile = "release";
const defaultToolConfig = "scripts/tools.local.json";

export async function launchAgon(options) {
  const cwd = options.cwd ?? process.cwd();
  const config = await loadToolConfiguration(cwd, options.configPath);
  const targetConfiguration = resolveTargetConfiguration(config, options.targetConfiguration, {
    compilerTarget: "agon",
    emulatorType: "fab-agon"
  });
  const emulator = targetConfiguration.emulator;

  await buildTarget({
    target: "agon",
    profile: options.profile,
    source: options.source,
    buildConfigPath: options.buildConfigPath,
    projectPath: options.projectPath,
    language: options.language,
    font: options.font,
    testMode: options.testMode,
    testScreenOutput: options.testScreenOutput,
    testPrinterOutput: options.testMode ? options.testPrinterOutput : false,
    testOutputDevice: options.testOutputDevice ?? "shared-drive",
    moduleName: options.moduleName,
    outDir: options.outDir,
    configPath: options.configPath,
    runBuild: options.runBuild,
    runTools: true
  });

  const program = programIdentity(cwd, options.source, options.buildConfigPath, options.projectPath);
  const basicArtifact = outputPathFor(cwd, options.outDir, options.profile, "agon", program.name, ".bas");
  const artifact = outputPathFor(cwd, options.outDir, options.profile, "agon", program.name, ".bbc");
  if (!(await exists(artifact))) throw new Error(`Agon tokenized BASIC artifact not found: ${artifact}.`);
  const { emulatorPath, sdcardPath, workingDirectory } = await resolveAgonRuntime(cwd, emulator, options.targetConfiguration, options.configPath);

  if (options.restart) await terminateExistingEmulator(emulatorPath);
  await prepareSdCard({ artifact, basicArtifact, sdcardPath, emulator, includeTestErrorTrap: options.testMode });

  const args = (emulator.args ?? ["--sdcard", "{sdcard}"]).map((argument) =>
    argument.replaceAll("{sdcard}", sdcardPath).replaceAll("{artifact}", artifact)
  );
  const env = options.hidden && process.platform === "win32"
    ? { ...process.env, SDL_VIDEODRIVER: "dummy", SDL_RENDER_DRIVER: "software" }
    : process.env;
  const child = spawn(emulatorPath, args, { cwd: workingDirectory, detached: true, stdio: "ignore", windowsHide: options.hidden, env });
  if (options.testMode && options.testPrinterOutput && process.env.METABASIC_TEST_RUN_TOKEN) {
    await new Promise((done, fail) => { child.once("spawn", done); child.once("error", fail); });
    reportTestLaunch({ pid: child.pid, capture: resolve(sdcardPath, "MCP.DAT"), error: resolve(sdcardPath, "MCP.ERR"), managed: false });
  }
  child.unref();
  console.log(`launched target configuration "${options.targetConfiguration}" (${targetConfiguration.computer?.model ?? "Agon Light"}) in ${emulator.name ?? "Fab Agon Emulator"} with ${relativeToCwd(cwd, artifact)}`);
}

export async function resolveAgonRuntime(cwd, emulator, targetConfiguration, configPath) {
  if (!emulator?.path) throw new Error(`No emulator path configured for target configuration "${targetConfiguration}" in ${configPath}.`);
  if (!emulator?.sdcardPath) throw new Error(`No emulator sdcardPath configured for target configuration "${targetConfiguration}" in ${configPath}.`);
  const emulatorPath = resolve(cwd, emulator.path);
  const sdcardPath = resolve(cwd, emulator.sdcardPath);
  if (!(await exists(emulatorPath))) throw new Error(`Fab Agon Emulator not found at ${emulator.path}.`);
  if (!(await exists(sdcardPath))) throw new Error(`Agon virtual SD card directory not found at ${emulator.sdcardPath}.`);
  const basicBinary = emulator.basicBinary || "bin/bbcbasic24.bin";
  if (!(await exists(resolve(sdcardPath, basicBinary)))) throw new Error(`BBC BASIC for Agon not found at ${resolve(sdcardPath, basicBinary)}. Place the 24-bit ADL BBC BASIC binary on the virtual SD card or select the correct card.`);
  return { emulatorPath, sdcardPath, workingDirectory: emulator.workingDirectory ? resolve(cwd, emulator.workingDirectory) : dirname(emulatorPath) };
}

async function prepareSdCard({ artifact, basicArtifact, sdcardPath, emulator, includeTestErrorTrap }) {
  await mkdir(sdcardPath, { recursive: true });
  if (includeTestErrorTrap) {
    await rm(resolve(sdcardPath, "MCP.DAT"), { force: true });
    await rm(resolve(sdcardPath, "MCP.ERR"), { force: true });
  }
  const cardProgramName = agonCardProgramName(emulator.cardProgramName);
  if (includeTestErrorTrap) {
    const source = await readFile(basicArtifact, "utf8");
    await writeFile(
      resolve(sdcardPath, cardProgramName),
      tokenizeAgonBasic(addTestErrorTrap(source))
    );
  } else {
    await writeFile(resolve(sdcardPath, cardProgramName), await readFile(artifact));
  }
  const basicBinary = emulator.basicBinary || "bin/bbcbasic24.bin";
  const autoexec = `LOAD ${basicBinary}\r\nRUN . /${cardProgramName}\r\n`;
  await writeFile(resolve(sdcardPath, "autoexec.txt"), autoexec, "ascii");
}

function agonCardProgramName(configuredName) {
  const name = configuredName ?? "metabasic.bbc";
  if (/\.bbc$/iu.test(name)) return name;
  if (/\.[^./\\]+$/u.test(name)) return name.replace(/\.[^./\\]+$/u, ".bbc");
  return `${name}.bbc`;
}

function addTestErrorTrap(source) {
  const usedLines = new Set([...source.matchAll(/^\s*(\d+)\b/gmu)].map((match) => Number(match[1])));
  let handlerLine = 65279;
  while (usedLines.has(handlerLine)) handlerLine -= 1;
  const body = source.replace(/[\r\n]+$/u, "");
  const handler = [
    `${handlerLine} Z%=OPENOUT("MCP.ERR"):S$="ERROR "+STR$(ERR)+" AT "+STR$(ERL):FOR Y%=1 TO LEN(S$):BPUT#Z%,ASC(MID$(S$,Y%,1)):NEXT:BPUT#Z%,10:CLOSE#Z%:REPORT:PRINT " at line ";ERL:END`
  ];
  return `5 ON ERROR GOTO ${handlerLine}\r\n${body}\r\n${handler.join("\r\n")}\r\n`;
}

async function terminateExistingEmulator(emulatorPath) {
  if (process.platform !== "win32") return;
  await new Promise((resolveRun) => {
    const child = spawn("taskkill", ["/F", "/IM", basename(emulatorPath)], { stdio: "ignore" });
    child.on("error", () => resolveRun());
    child.on("exit", () => resolveRun());
  });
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
    targetConfiguration: "agon",
    runBuild: true,
    restart: false,
    hidden: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--language", "--font", "--source", "--build-config", "--project", "--module", "--profile", "--out-dir", "--config", "--target-configuration"].includes(arg)) {
      const value = readValue(argv, index, arg);
      const key = {
        "--language": "language", "--font": "font", "--source": "source", "--build-config": "buildConfigPath",
        "--project": "projectPath", "--module": "moduleName", "--profile": "profile", "--out-dir": "outDir",
        "--config": "configPath", "--target-configuration": "targetConfiguration"
      }[arg];
      options[key] = value;
      index += 1;
      continue;
    }
    if (arg === "--test-output-device") {
      options.testOutputDevice = parseDeviceKind(readValue(argv, index, arg));
      index += 1;
      continue;
    }
    if (arg === "--run-tests") options.testMode = true;
    else if (arg === "--test-screen-output") options.testScreenOutput = true;
    else if (arg === "--printer-output") options.testPrinterOutput = true;
    else if (arg === "--skip-build") options.runBuild = false;
    else if (arg === "--restart") options.restart = true;
    else if (arg === "--hidden") options.hidden = true;
    else if (arg === "--fast") { /* The eZ80 is already fast; accepted for launch-all parity. */ }
    else throw new Error(`Unknown option "${arg}".`);
  }
  if (options.moduleName && (!options.projectPath || !options.testMode)) throw new Error("--module can only be used with --project and --run-tests.");
  if (options.testPrinterOutput && !options.testMode) throw new Error("--printer-output can only be used with --run-tests.");
  if (options.testScreenOutput && !options.testMode) throw new Error("--test-screen-output can only be used with --run-tests.");
  return options;
}

function readValue(argv, index, option) {
  const value = argv[index + 1];
  if (!value) throw new Error(`Missing value for ${option}.`);
  return value;
}

async function exists(path) {
  try { await access(path, constants.F_OK); return true; } catch { return false; }
}

function relativeToCwd(cwd, path) {
  return path.startsWith(cwd) ? path.slice(cwd.length + 1) : path;
}

export async function runLaunchAgonCli() {
  try {
    await launchAgon(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
