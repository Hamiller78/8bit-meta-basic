const fs = require("node:fs/promises");
const path = require("node:path");
const { available } = require("./path-availability");

function validateChoice(choice, value, root) {
  if (typeof value !== "string" || !value.trim()) return { state: "empty", text: "" };
  const directory = choice.kind === "folder";
  if (!available(value, root, directory ? "directory" : "file")) {
    return { state: "invalid", text: directory ? "Folder not found or not accessible." : "File not found or not accessible." };
  }
  if (choice.basicBinary) {
    const card = path.resolve(root, value.trim());
    if (!available(choice.basicBinary, card)) return { state: "invalid", text: `BBC BASIC not found on this SD card: ${choice.basicBinary}` };
  }
  return { state: "valid", text: "" };
}

const toolSources = {
  petcat: { hint: "Included with VICE; on Windows, look for petcat.exe in its bin folder.", url: "https://vice-emu.sourceforge.io/", linkLabel: "VICE website" },
  bas2tap: { hint: "A separate BAS2TAP tool; select bas2tap.exe. You may need to build it for your system.", url: "https://github.com/speccyorg/bas2tap", linkLabel: "BAS2TAP source" },
  basicParser: { hint: "From the tbxl-parser project; select basicParser.exe. You may need to build it for your system.", url: "https://github.com/dmsc/tbxl-parser", linkLabel: "tbxl-parser project" },
  dir2atr: { hint: "AtariSIO's dir2atr is available in WUDSN IDE Tools. In a checkout, look under ATR/AtariSIO/tools for dir2atr.exe.", url: "https://github.com/wudsn/wudsn-ide-tools", linkLabel: "WUDSN IDE Tools" }
};
const emulatorSources = {
  fuse: { hint: "Install Fuse and select fuse.exe.", url: "https://fuse-emulator.sourceforge.net/", linkLabel: "Fuse website" },
  altirra: { hint: "Install Altirra and select Altirra64.exe or Altirra.exe.", url: "https://www.virtualdub.org/altirra", linkLabel: "Altirra website" },
  atari800: { hint: "Install Atari800 and select atari800.exe.", url: "https://atari800.github.io/", linkLabel: "Atari800 website" },
  vice: { hint: "Included with VICE; on Windows, look in its bin folder for x64sc.exe (C64) or xvic.exe (VIC-20).", url: "https://vice-emu.sourceforge.io/", linkLabel: "VICE website" },
  "fab-agon": { hint: "Install Fab Agon Emulator and select fab-agon-emulator.exe.", url: "https://github.com/tomm/fab-agon-emulator", linkLabel: "Fab Agon Emulator project" },
  caprice32: { hint: "Install Caprice32 and select cap32.exe.", url: "https://github.com/ColinPitrat/caprice32", linkLabel: "Caprice32 project" },
  jkcemu: { hint: "Download JKCEMU and select its jkcemu JAR file.", url: "https://www.jens-mueller.org/jkcemu/download.html", linkLabel: "JKCEMU download" },
  applewin: { hint: "Install AppleWin and select AppleWin-x64.exe or AppleWin.exe.", url: "https://github.com/AppleWin/AppleWin", linkLabel: "AppleWin project" }
};

function setupChoices(configuration, projectRoot) {
  const choices = [];
  const add = (label, object, field, kind, description, onSelect, dialogTitle) => {
    const value = typeof object[field] === "string" ? object[field] : "";
    const choice = { label, description, value, kind, dialogTitle, apply(value) { if (onSelect) onSelect(value); else object[field] = value; } };
    choices.push(choice);
    return choice;
  };
  const petcatFor = (target) => Array.isArray(target?.tools)
    ? target.tools.find((tool) => tool?.name === "petcat")
    : target?.petcat;
  const c64Petcat = petcatFor(configuration.targets?.c64);
  const vic20Petcat = petcatFor(configuration.targets?.vic20);
  const sharedPetcat = c64Petcat && vic20Petcat &&
    (!c64Petcat.path || !vic20Petcat.path || c64Petcat.path === vic20Petcat.path);
  if (sharedPetcat) {
    const choice = add("C64 and VIC-20: petcat", c64Petcat.path ? c64Petcat : vic20Petcat, "path", "file", "Converts BASIC to a program file for both computers.", (value) => {
      c64Petcat.path = value;
      vic20Petcat.path = value;
    });
    choice.source = toolSources.petcat;
  }
  for (const [targetName, target] of Object.entries(configuration.targets ?? {})) {
    if (!target || typeof target !== "object") continue;
    const tools = Array.isArray(target.tools) ? target.tools : Object.entries(target).filter(([, value]) => value && typeof value === "object" && typeof value.path === "string").map(([name, value]) => ({ name, ...value }));
    for (const tool of tools) {
      if (!tool || typeof tool !== "object" || !tool.name) continue;
      // Legacy object-form tools need to update the original configuration object.
      const targetTool = Array.isArray(target.tools) ? tool : target[tool.name];
      if (sharedPetcat && (targetTool === c64Petcat || targetTool === vic20Petcat)) continue;
      const purposes = { bas2tap: "Converts Spectrum BASIC to a tape file for the emulator.", petcat: "Converts BASIC to a Commodore program file.", basicParser: "Tokenizes Atari BASIC for loading in an emulator.", dir2atr: "Creates Atari disk images for deployment." };
      const choice = add(`${targetName}: ${tool.name}`, targetTool, "path", "file", purposes[tool.name] ?? "Packages compiled BASIC for this target.");
      choice.source = toolSources[tool.name];
    }
  }
  for (const [name, configurationTarget] of Object.entries(configuration.targetConfigurations ?? {})) {
    const emulator = configurationTarget?.emulator;
    if (!emulator || typeof emulator !== "object" || !emulator.type) continue;
    const emulatorChoice = add(`${name}: emulator`, emulator, "path", "file", `Runs programs and tests in ${emulator.name ?? emulator.type}.`);
    emulatorChoice.source = emulatorSources[emulator.type];
    if (emulator.type === "fab-agon") {
      const card = add(`${name}: SD card folder`, emulator, "sdcardPath", "folder", "Virtual SD card used to load programs and capture test results.");
      card.basicBinary = emulator.basicBinary || "bin/bbcbasic24.bin";
      card.source = { hint: "Choose your Fab Agon virtual SD card folder; it must contain bin/bbcbasic24.bin." };
    }
    if (emulator.type === "applewin") {
      const disk = add(`${name}: DOS system disk`, emulator, "dosDisk", "file", "DOS 3.3 system disk with HELLO; not a blank disk", undefined, "Select an Apple DOS 3.3 system disk containing HELLO (not a blank disk)");
      emulatorChoice.appleWinDiskIndex = choices.indexOf(disk);
      disk.source = { hint: "The DOS 3.3 System Master beside AppleWin is detected automatically when available. You can also choose another system disk; BLANK.DSK is not one." };
      const commander = add(`${name}: AppleCommander`, emulator, "appleCommander", "file", "Puts the compiled program on a copy of the Apple II disk.");
      commander.source = { hint: "Tested with the Windows executable ac-windows-amd64-16.0.exe, which does not need Java. Older AppleCommander versions distributed as JAR files are also supported in principle and require Java.", url: "https://github.com/AppleCommander/AppleCommander/releases/tag/16.0", linkLabel: "AppleCommander 16.0 download" };
      emulatorChoice.javaToolIndex = choices.indexOf(commander);
      const appleSetup = add(`${name}: AppleWin first-time setup`, emulator, "acceptedConfig", "file", "Required before launching Apple II programs. Open AppleWin once, review its license, and close it. MetaBASIC remembers the setup.");
      appleSetup.appleWinEmulatorIndex = choices.indexOf(emulatorChoice);
    }
    if (emulator.type === "applewin" || emulator.type === "jkcemu") {
      const java = add(`${name}: Java executable`, emulator, "javaPath", "file", emulator.type === "applewin" ? "Optional for an AppleCommander JAR; leave empty for the Windows executable or when Java is on PATH." : "Runs the Java tool; leave empty when Java is on PATH.");
      java.source = { hint: "If needed, select java.exe in the bin folder of your Java installation." };
      java.javaKind = emulator.type;
      java.javaToolIndex = emulator.type === "applewin" ? emulatorChoice.javaToolIndex : choices.indexOf(emulatorChoice);
    }
    if (emulator.type === "altirra" || emulator.type === "atari800") {
      const drive = add(`${name}: shared-drive folder`, emulator, "sharedDrivePath", "folder", "Host folder used to capture Atari test output; Altirra also needs its H: device configured.", (value) => {
        const previous = emulator.sharedDrivePath;
        const output = emulator.sharedDriveOutputPath;
        const followsDrive = typeof previous === "string" && typeof output === "string" && path.resolve(projectRoot, output) === path.resolve(projectRoot, previous, "MCP.TXT");
        emulator.sharedDrivePath = value;
        if (followsDrive) emulator.sharedDriveOutputPath = path.join(value, "MCP.TXT");
      });
      drive.source = { hint: emulator.type === "altirra" ? "Choose the same host folder configured for Altirra's H: device." : "Choose a writable folder for Atari800's H: device." };
    }
  }
  for (const choice of choices) if (!choice.javaKind) choice.validation = validateChoice(choice, choice.value, projectRoot);
  return choices;
}

async function findAppleWinSystemDisk(executable) {
  if (!path.isAbsolute(executable)) return undefined;
  const disk = path.join(path.dirname(executable), "DOS 3.3 System Master - 680-0210-A.dsk");
  try {
    const [emulatorInfo, diskInfo] = await Promise.all([fs.stat(executable), fs.stat(disk)]);
    return emulatorInfo.isFile() && diskInfo.isFile() ? disk : undefined;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
    throw error;
  }
}

async function loadSetup(configPath, templatePath) {
  let original;
  try { original = await fs.readFile(configPath, "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const text = original ?? await fs.readFile(templatePath, "utf8");
  let configuration;
  try { configuration = JSON.parse(text); }
  catch (error) { throw new Error(`Invalid tool configuration JSON in ${original === undefined ? templatePath : configPath}: ${error.message}`); }
  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) throw new Error("Tool configuration must be a JSON object.");
  return { configuration, original };
}

async function saveSetup(configPath, configuration, original) {
  const text = `${JSON.stringify(configuration, null, 2)}\n`;
  if (original === undefined) {
    await fs.writeFile(configPath, text, { encoding: "utf8", flag: "wx" });
    return;
  }
  if (await fs.readFile(configPath, "utf8") !== original) throw new Error("Tool configuration changed during setup; reopen setup and try again.");
  await fs.writeFile(configPath, text, "utf8");
}

module.exports = { setupChoices, validateChoice, loadSetup, saveSetup, findAppleWinSystemDisk };
