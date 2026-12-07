import { access, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, resolve } from "node:path";
import { spawn } from "node:child_process";
import { deviceKindUsage, parseDeviceKind } from "../device-options.mjs";
import { toolOutputReportsFailure } from "../tool-output.mjs";
import { compilerTargetConfiguration } from "../target-configurations.mjs";
import { tokenizeAgonBasic } from "./agon-basic-tokenizer.mjs";
import { createCpcDataDisk, writeCpcDiskImage } from "./cpc-disk.mjs";
import { tokenizeKc85Basic } from "./kc85-basic-tokenizer.mjs";
import { createKc85TapeWav, kc85TapeName } from "./kc85-tape-audio.mjs";

export const targets = ["spectrum", "atari800xl", "c64", "vic20", "agon", "cpc"];
export const experimentalTargets = ["kc85", "apple2"];
export const profiles = {
  debug: 2,
  balanced: 1,
  release: 0
};

const defaultSource = "examples/colors.mbas";
const defaultOutDir = "build";
const defaultToolConfig = "scripts/tools.local.json";
const defaultTestOutputDevices = {
  spectrum: "text-printer",
  atari800xl: "shared-drive",
  c64: "rs232",
  vic20: "text-printer",
  agon: "shared-drive",
  cpc: "text-printer"
};

export async function buildProject({ cwd = process.cwd() } = {}) {
  const npm = npmCommand();
  await run(npm.command, npm.args, { cwd });
}

export async function buildTarget(options) {
  const cwd = options.cwd ?? process.cwd();
  const target = options.target;
  const profile = options.profile ?? "debug";
  const source = options.source ?? defaultSource;
  let buildConfigPath = options.buildConfigPath;
  const projectPath = options.projectPath;
  const testMode = options.testMode === true;
  const testScreenOutput = options.testScreenOutput === true;
  const testPrinterOutput = options.testPrinterOutput === true;
  const testOutputDevice = options.testOutputDevice ?? defaultTestOutputDevices[target] ?? "printer";
  const moduleName = options.moduleName;
  const outDir = options.outDir ?? defaultOutDir;
  const configPath = options.configPath ?? defaultToolConfig;
  const runBuild = options.runBuild ?? true;
  const runTools = options.runTools ?? true;
  const atariSharedDriveSpec = options.atariSharedDriveSpec;
  const atariDataDriveSpec = options.atariDataDriveSpec;
  const fileStorage = options.fileStorage;

  if (![...targets, ...experimentalTargets].includes(target)) {
    throw new Error(`Unknown target "${target}". Expected one of: ${[...targets, ...experimentalTargets].join(", ")}.`);
  }
  if (options.wav && target !== "kc85") throw new Error("--wav is only supported for KC 85 builds.");
  if (!Object.hasOwn(profiles, profile)) {
    throw new Error(`Unknown profile "${profile}". Expected one of: ${Object.keys(profiles).join(", ")}.`);
  }

  if (runBuild) {
    await buildProject({ cwd });
  }

  if (projectPath) {
    buildConfigPath = await writeProjectBuildConfig({ cwd, projectPath, outDir, testMode, testScreenOutput, testPrinterOutput, testOutputDevice, moduleName });
  }

  const program = programIdentity(cwd, source, buildConfigPath, projectPath);
  const font = await resolveSelectedFont(options.font, buildConfigPath ? program.inputPath : undefined);
  const basicPath = outputPathFor(cwd, outDir, profile, target, program.name, ".bas");
  const artifacts = {
    basic: basicPath
  };
  await mkdir(dirname(basicPath), { recursive: true });

  await run(
    process.execPath,
    [
      "dist/cli.js",
      ...(options.language ? ["--language", options.language] : []),
      ...(options.font ? ["--font", options.font] : []),
      ...(buildConfigPath ? ["--config", program.inputPath] : [program.inputPath]),
      "--target",
      target,
      "--readability",
      profiles[profile].toString(),
      "--output",
      basicPath,
      ...(profile === "debug" ? ["--source-comments"] : []),
      ...(testMode ? ["--run-tests"] : []),
      ...(testScreenOutput ? ["--test-screen-output"] : []),
      ...(testPrinterOutput ? ["--printer-output", "--test-output-device", testOutputDevice] : []),
      ...(atariSharedDriveSpec ? ["--atari-shared-drive-spec", atariSharedDriveSpec] : []),
      ...(atariDataDriveSpec ? ["--atari-data-drive-spec", atariDataDriveSpec] : []),
      ...(fileStorage ? ["--file-storage", fileStorage] : [])
    ],
    { cwd }
  );

  console.log(`created ${relativeToCwd(cwd, basicPath)}`);

  if (target === "atari800xl") {
    const listingPath = outputPathFor(cwd, outDir, profile, target, program.name, ".lst");
    await writeAtariListing({ basicPath, listingPath });
    artifacts.atariListing = listingPath;
    console.log(`created ${relativeToCwd(cwd, listingPath)}`);

    const diskDirectoryPath = outputPathFor(cwd, outDir, profile, target, program.name, ".atr-files");
    await writeAtariDiskDirectory({ listingPath, diskDirectoryPath, sourceName: program.name });
    artifacts.atariDiskDirectory = diskDirectoryPath;
    console.log(`created ${relativeToCwd(cwd, diskDirectoryPath)}`);
  }

  if (target === "agon") {
    const tokenizedPath = outputPathFor(cwd, outDir, profile, target, program.name, ".bbc");
    const sourceText = await readFile(basicPath, "utf8");
    await writeFile(tokenizedPath, tokenizeAgonBasic(sourceText));
    artifacts.agonTokenized = tokenizedPath;
    console.log(`created ${relativeToCwd(cwd, tokenizedPath)}`);
  }

  if (target === "kc85") {
    const tokenizedPath = outputPathFor(cwd, outDir, profile, target, program.name, ".sss");
    const tokenized = tokenizeKc85Basic(await readFile(basicPath, "utf8"));
    await writeFile(tokenizedPath, tokenized);
    artifacts.kc85Tokenized = tokenizedPath;
    console.log(`created ${relativeToCwd(cwd, tokenizedPath)}`);
    if (options.wav) {
      const wavPath = outputPathFor(cwd, outDir, profile, target, program.name, ".wav");
      await writeFile(wavPath, createKc85TapeWav(tokenized, program.name));
      artifacts.kc85Wav = wavPath;
      console.log(`created ${relativeToCwd(cwd, wavPath)}`);
      console.log(`KC 85 cassette name: ${kc85TapeName(program.name)}`);
    }
  }

  if (target === "cpc") {
    const diskPath = outputPathFor(cwd, outDir, profile, target, program.name, ".dsk");
    await writeCpcDiskImage(diskPath, createCpcDataDisk("MAIN.BAS", await readFile(basicPath, "utf8")));
    artifacts.cpcDisk = diskPath;
    console.log(`created ${relativeToCwd(cwd, diskPath)}`);
  }

  if (runTools) {
    await runConfiguredTools({ cwd, configPath, target, profile, program, artifacts, outDir, font });
    if (target === "vic20") {
      await writeTheVic20ConfigurationForBuild({ cwd, configPath, profile, program, outDir, artifacts });
    }
  }

  return basicPath;
}

const theVic20MemoryOptions = new Set(["3k", "4k", "8k", "16k", "24k", "32k", "35k"]);

export function theVic20ConfigurationText(options = {}) {
  const videoStandard = options.videoStandard ?? "pal";
  const memory = options.memory ?? "35k";
  if (videoStandard !== "pal" && videoStandard !== "ntsc") {
    throw new Error('THEVIC20 videoStandard must be "pal" or "ntsc".');
  }
  if (!theVic20MemoryOptions.has(memory)) {
    throw new Error(`Unsupported THEVIC20 memory setting "${memory}".`);
  }

  return [
    `X:vic,${videoStandard},${memory}`,
    "J:1*:JU,JD,JL,JR,JF,JF,JF,JF,JF,JF,JF,JF,JF,JF,JF",
    ""
  ].join("\n");
}

export async function writeTheVic20Configuration(prgPath, options = {}) {
  const cjmPath = prgPath.replace(/\.prg$/i, ".cjm");
  if (cjmPath === prgPath) {
    throw new Error(`THEVIC20 configuration requires a .prg artifact, got "${prgPath}".`);
  }
  await writeFile(cjmPath, theVic20ConfigurationText(options), "utf8");
  return cjmPath;
}

async function writeTheVic20ConfigurationForBuild({ cwd, configPath, profile, program, outDir, artifacts }) {
  const prgPath = artifacts.petcat ?? outputPathFor(cwd, outDir, profile, "vic20", program.name, ".prg");
  if (!(await exists(prgPath))) return;

  const config = await loadToolConfig(resolve(cwd, configPath));
  const options = compilerTargetConfiguration(config, "vic20")?.theVic20 ?? {};
  const cjmPath = await writeTheVic20Configuration(prgPath, options);
  artifacts.theVic20Configuration = cjmPath;
  console.log(`created ${relativeToCwd(cwd, cjmPath)}`);
}

async function writeAtariListing({ basicPath, listingPath }) {
  const text = await readFile(basicPath, "utf8");
  await writeFile(listingPath, toAtariListingBytes(text));
}

async function writeAtariDiskDirectory({ listingPath, diskDirectoryPath, sourceName }) {
  await mkdir(diskDirectoryPath, { recursive: true });
  const listing = await readFile(listingPath);
  const listingName = toAtariDosFileName(sourceName, "LST");
  await writeFile(resolve(diskDirectoryPath, listingName), listing);
}

export function toAtariDosFileName(name, extension) {
  const baseName = toAtariDosNamePart(name, 8);
  const extensionName = toAtariDosNamePart(extension, 3);
  return extensionName ? `${baseName}.${extensionName}` : baseName;
}

function toAtariDosNamePart(value, maxLength) {
  const normalized = value.toUpperCase().replaceAll(/[^A-Z0-9]/g, "");
  return (normalized || "PROGRAM").slice(0, maxLength);
}

export function toAtariListingBytes(text) {
  const normalized = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const bytes = [];
  const internationalCodes = new Map([["\u00fc", 10], ["\u00e4", 11], ["\u00d6", 12], ["\u00f6", 15], ["\u00dc", 16], ["\u00c4", 123]]);
  let inString = false;

  for (const char of normalized) {
    if (char === "\n") {
      bytes.push(0x9b);
      continue;
    }

    if (char === '"') inString = !inString;
    const internationalCode = internationalCodes.get(char);
    if (internationalCode !== undefined) {
      if (!inString) throw new Error("Atari international characters are supported only inside BASIC string literals.");
      bytes.push(internationalCode);
      continue;
    }

    const code = char.codePointAt(0);
    if (code === undefined || code > 0x7f) {
      throw new Error("Atari LST output only supports ASCII text for now.");
    }
    bytes.push(code);
  }

  return Buffer.from(bytes);
}

async function runConfiguredTools({ cwd, configPath, target, profile, program, artifacts, outDir, font }) {
  const config = await loadToolConfig(resolve(cwd, configPath));
  const tools = normalizeTools(compilerTargetConfiguration(config, target));

  for (const tool of tools) {
    if (!tool.path) {
      continue;
    }

    const toolPath = resolveMaybe(cwd, tool.path);
    if (!(await exists(toolPath))) {
      console.warn(`skipped ${tool.name}: configured tool not found at ${tool.path}`);
      continue;
    }

    const outputPath = outputPathFor(cwd, outDir, profile, target, program.name, tool.outputExtension ?? ".out");
    await mkdir(dirname(outputPath), { recursive: true });

    const inputPath = selectToolInput({ tool, artifacts });
    const toolInputPath = await prepareToolInput({ tool, inputPath, outputPath, font });
    const replacements = {
      input: toolInputPath,
      output: outputPath,
      source: program.inputPath,
      sourceName: program.name,
      profile,
      target
    };
    const args = (tool.args ?? ["{input}", "{output}"]).map((arg) => replacePlaceholders(arg, replacements));
    const toolResult = await run(toolPath, args, { cwd, captureOutput: true });
    if (toolOutputReportsFailure(tool, `${toolResult.stdout}\n${toolResult.stderr}`)) {
      throw new Error(`${tool.name} reported an error even though it exited successfully.`);
    }
    artifacts[tool.name] = outputPath;

    if (tool.copyToArtifact) {
      await copyToolOutputToArtifact({ cwd, tool, sourceName: program.name, outputPath, artifacts });
    }

    console.log(`created ${relativeToCwd(cwd, outputPath)}`);
  }
}

async function copyToolOutputToArtifact({ cwd, tool, sourceName, outputPath, artifacts }) {
  const destinationDirectory = artifacts[tool.copyToArtifact];
  if (!destinationDirectory) {
    throw new Error(`Unknown tool copy destination artifact "${tool.copyToArtifact}".`);
  }

  const extension = tool.copyExtension ?? tool.outputExtension ?? "OUT";
  const destinationName = toAtariDosFileName(sourceName, extension);
  const destinationPath = resolve(destinationDirectory, destinationName);
  await copyFile(outputPath, destinationPath);
  console.log(`created ${relativeToCwd(cwd, destinationPath)}`);
}

function selectToolInput({ tool, artifacts }) {
  const inputArtifact = tool.inputArtifact ?? "basic";
  const inputPath = artifacts[inputArtifact];
  if (!inputPath) {
    throw new Error(`Unknown tool input artifact "${inputArtifact}".`);
  }
  return inputPath;
}

async function prepareToolInput({ tool, inputPath, outputPath, font }) {
  if (!tool.inputTransform) {
    return inputPath;
  }

  const text = await readFile(inputPath, "utf8");
  const transformed = transformToolInput(text, tool.inputTransform, { font });
  const transformedPath = outputPath.replace(/\.[^.\\/]+$/, `.${tool.name}.input.bas`);
  await writeFile(transformedPath, transformed, "utf8");
  return transformedPath;
}

export function transformToolInput(text, transform, options = {}) {
  if (transform === "c64-petcat") {
    return options.font?.includes("lowercase") ? lowercaseSyntaxPreservingStrings(text) : text.toLowerCase();
  }
  if (transform === "lowercase" || transform === "lowercase-syntax") {
    return lowercaseSyntaxPreservingStrings(text);
  }

  throw new Error(`Unknown tool input transform "${transform}".`);
}

function lowercaseSyntaxPreservingStrings(text) {
  let result = "";
  let inString = false;
  for (const char of text) {
    if (char === '"') inString = !inString;
    result += inString || char === '"' ? char : char.toLowerCase();
  }
  return result;
}

async function resolveSelectedFont(commandLineFont, buildConfigPath) {
  if (commandLineFont !== undefined) return normalizeFontGroups(commandLineFont);
  if (!buildConfigPath) return [];
  const configuration = JSON.parse(await readFile(buildConfigPath, "utf8"));
  return normalizeFontGroups(configuration.font);
}

function normalizeFontGroups(font) {
  if (Array.isArray(font)) return font;
  if (typeof font === "string") return font.split(",").map((group) => group.trim()).filter(Boolean);
  return [];
}

async function loadToolConfig(configPath) {
  if (!(await exists(configPath))) {
    return undefined;
  }

  const text = await readFile(configPath, "utf8");
  return JSON.parse(text);
}

function normalizeTools(targetConfig) {
  if (!targetConfig) {
    return [];
  }
  if (Array.isArray(targetConfig.tools)) {
    return targetConfig.tools;
  }

  return Object.entries(targetConfig)
    .filter(([, value]) => value && typeof value === "object" && !Array.isArray(value))
    .map(([name, value]) => ({ name, ...value }));
}

export function outputPathFor(cwd, outDir, profile, target, name, extension) {
  return resolve(cwd, outDir, profile, target, `${name}${extension}`);
}

export function programIdentity(cwd, source, buildConfigPath, projectPath) {
  if (projectPath) {
    const inputPath = resolve(cwd, buildConfigPath ?? projectPath);
    return {
      inputPath,
      name: basename(resolve(cwd, projectPath))
    };
  }

  const inputPath = resolve(cwd, buildConfigPath ?? source);
  if (!buildConfigPath) {
    return {
      inputPath,
      name: basename(source, extname(source))
    };
  }

  const rawName = basename(buildConfigPath, extname(buildConfigPath));
  return {
    inputPath,
    name: rawName.toLowerCase() === "metabasic" ? basename(dirname(inputPath)) : rawName
  };
}

export async function writeProjectBuildConfig({ cwd = process.cwd(), projectPath, outDir = defaultOutDir, testMode = false, testScreenOutput = false, testPrinterOutput = false, testOutputDevice = "printer", moduleName } = {}) {
  const projectRoot = resolve(cwd, projectPath);
  const projectConfiguration = await readProjectConfiguration(projectRoot);
  const sourceFiles = await findProjectSourceFiles(projectRoot, projectConfiguration);
  const testFiles = testMode ? filterProjectTestFiles(await findProjectMbasFiles(resolve(projectRoot, "tests")), moduleName) : [];

  if (sourceFiles.length === 0) {
    throw new Error(`Project ${projectPath} has no .mbas files in its source folder.`);
  }
  if (testMode && testFiles.length === 0) {
    throw new Error(moduleName ? `Project ${projectPath} has no test file for module "${moduleName}".` : `Project ${projectPath} has no .mbas files in its tests folder.`);
  }

  const configDir = resolve(cwd, outDir, "temporary", "projects");
  await mkdir(configDir, { recursive: true });
  const mode = testMode ? `${moduleName ? `${safeProjectPart(moduleName)}.` : ""}tests` : "source";
  const configPath = resolve(configDir, `${basename(projectRoot)}.${mode}.metabasic.json`);
  const textsDir = projectConfiguration?.textsDir === undefined ? resolve(projectRoot, "texts") : resolveProjectTextDirectory(projectRoot, projectConfiguration.textsDir);
  await writeFile(
    configPath,
    `${JSON.stringify({
      textsDir,
      ...(projectConfiguration?.language !== undefined ? { language: projectConfiguration.language } : {}),
      ...(projectConfiguration?.font !== undefined ? { font: projectConfiguration.font } : {}),
      ...(projectConfiguration?.minimumScreenColumns !== undefined ? { minimumScreenColumns: projectConfiguration.minimumScreenColumns } : {}),
      ...(projectConfiguration?.minimumScreenRows !== undefined ? { minimumScreenRows: projectConfiguration.minimumScreenRows } : {}),
      testMode,
      ...((testScreenOutput || (testMode && projectConfiguration?.testScreenOutput === true)) ? { testScreenOutput: true } : {}),
      ...(testPrinterOutput ? { testPrinterOutput, testOutputDevice } : {}),
      files: [...sourceFiles, ...testFiles]
    }, null, 2)}\n`,
    "utf8"
  );
  return configPath;
}

async function readProjectConfiguration(projectRoot) {
  const projectConfigPath = resolve(projectRoot, "metabasic.json");
  if (!(await exists(projectConfigPath))) {
    return undefined;
  }
  const config = JSON.parse(await readFile(projectConfigPath, "utf8"));
  if (!config || typeof config !== "object" || !Array.isArray(config.files)) {
    throw new Error(`Invalid project build configuration "${projectConfigPath}": "files" must be an array.`);
  }
  return config;
}

function resolveProjectTextDirectory(projectRoot, textsDir) {
  if (typeof textsDir !== "string" || textsDir.length === 0) {
    throw new Error(`Invalid project build configuration "${resolve(projectRoot, "metabasic.json")}": "textsDir" must be a nonempty string.`);
  }
  return resolve(projectRoot, textsDir);
}

async function findProjectSourceFiles(projectRoot, config) {
  const sourceFiles = await findProjectMbasFiles(resolve(projectRoot, "source"));
  if (!config) {
    return sourceFiles;
  }

  const discovered = new Set(sourceFiles);
  const configured = config.files
    .filter((file) => typeof file === "string")
    .map((file) => resolve(projectRoot, file))
    .filter((file) => discovered.has(file));
  const configuredSet = new Set(configured);
  return [...configured, ...sourceFiles.filter((file) => !configuredSet.has(file))];
}

export function filterProjectTestFiles(testFiles, moduleName) {
  if (!moduleName) {
    return testFiles;
  }

  const normalized = normalizeModuleName(moduleName);
  return testFiles.filter((file) => {
    const name = basename(file, extname(file)).toLowerCase();
    return name === normalized || name === `${normalized}-tests` || name === `${normalized}.test`;
  });
}

function normalizeModuleName(moduleName) {
  return moduleName.trim().toLowerCase();
}

function safeProjectPart(value) {
  return normalizeModuleName(value).replaceAll(/[^a-z0-9_-]/g, "");
}

async function findProjectMbasFiles(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".mbas"))
    .map((entry) => resolve(directory, entry.name))
    .sort((left, right) => left.localeCompare(right));
}

function replacePlaceholders(value, replacements) {
  return value.replaceAll(/\{([A-Za-z][A-Za-z0-9-]*)\}/g, (match, key) => replacements[key] ?? match);
}

function resolveMaybe(cwd, path) {
  return resolve(cwd, path);
}

async function exists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function run(command, args, { cwd, shell = false, captureOutput = false }) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, { cwd, stdio: captureOutput ? ["inherit", "pipe", "pipe"] : "inherit", shell });
    let stdout = "";
    let stderr = "";
    if (captureOutput) {
      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
        process.stdout.write(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
        process.stderr.write(chunk);
      });
    }
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) {
        resolveRun({ stdout, stderr });
        return;
      }
      reject(new Error(signal ? `${command} terminated with signal ${signal}.` : `${command} exited with code ${code}.`));
    });
  });
}

function npmCommand() {
  if (process.platform === "win32") {
    return { command: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", "npm.cmd", "run", "build"] };
  }
  return { command: "npm", args: ["run", "build"] };
}

function relativeToCwd(cwd, path) {
  return path.startsWith(cwd) ? path.slice(cwd.length + 1) : path;
}

function parseArgs(argv) {
  const options = {
    target: undefined,
    profile: "debug",
    allProfiles: false,
    source: defaultSource,
    buildConfigPath: undefined,
    projectPath: undefined,
    testMode: false,
    testScreenOutput: false,
    testPrinterOutput: false,
    testOutputDevice: undefined,
    moduleName: undefined,
    outDir: defaultOutDir,
    configPath: defaultToolConfig,
    runBuild: true,
    runTools: true,
    atariSharedDriveSpec: undefined,
    atariDataDriveSpec: undefined,
    fileStorage: undefined
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--language" || arg === "--font") {
      const value = readValue(argv, index, arg);
      options[arg === "--language" ? "language" : "font"] = value;
      index += 1;
      continue;
    }

    if (arg === "--profile") {
      options.profile = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--all-profiles") {
      options.allProfiles = true;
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
    if (arg === "--atari-shared-drive-spec") {
      options.atariSharedDriveSpec = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--atari-data-drive-spec") {
      options.atariDataDriveSpec = readValue(argv, index, arg);
      index += 1;
      continue;
    }
    if (arg === "--file-storage") {
      options.fileStorage = readValue(argv, index, arg);
      if (options.fileStorage !== "disk" && options.fileStorage !== "tape") throw new Error('Expected "disk" or "tape" for --file-storage.');
      index += 1;
      continue;
    }
    if (arg === "--skip-build") {
      options.runBuild = false;
      continue;
    }
    if (arg === "--no-tools") {
      options.runTools = false;
      continue;
    }
    if (arg === "--wav") {
      options.wav = true;
      continue;
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option "${arg}".`);
    }
    if (options.target) {
      throw new Error(`Unexpected extra argument "${arg}".`);
    }
    options.target = arg;
  }

  if (!options.target) {
    throw new Error(
      `Usage: node scripts/build-target.mjs <spectrum|atari800xl|c64|vic20|agon|cpc|kc85|apple2> [--profile debug|balanced|release] [--all-profiles] [--source file.mbas|--build-config metabasic.json|--project folder] [--run-tests] [--test-screen-output] [--printer-output] [--test-output-device ${deviceKindUsage}] [--module name] [--atari-shared-drive-spec H1:MCP.TXT]`
    );
  }
  const selectedInputs = [options.source !== defaultSource, Boolean(options.buildConfigPath), Boolean(options.projectPath)].filter(Boolean).length;
  if (selectedInputs > 1) {
    throw new Error("Specify only one of --source, --build-config, or --project.");
  }
  if (options.moduleName && (!options.projectPath || !options.testMode)) {
    throw new Error("--module can only be used with --project and --run-tests.");
  }
  if (options.testPrinterOutput && !options.testMode) {
    throw new Error("--printer-output can only be used with --run-tests.");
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

export async function runBuildTargetCli() {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.allProfiles) {
      await buildProject();
      for (const profile of Object.keys(profiles)) {
        await buildTarget({ ...options, profile, runBuild: false });
      }
    } else {
      await buildTarget(options);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

