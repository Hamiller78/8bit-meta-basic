const fs = require("node:fs/promises");
const path = require("node:path");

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
    add("C64 and VIC-20: petcat", c64Petcat.path ? c64Petcat : vic20Petcat, "path", "file", "Converts BASIC to a program file for both computers.", (value) => {
      c64Petcat.path = value;
      vic20Petcat.path = value;
    });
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
      add(`${targetName}: ${tool.name}`, targetTool, "path", "file", purposes[tool.name] ?? "Packages compiled BASIC for this target.");
    }
  }
  for (const [name, configurationTarget] of Object.entries(configuration.targetConfigurations ?? {})) {
    const emulator = configurationTarget?.emulator;
    if (!emulator || typeof emulator !== "object" || !emulator.type) continue;
    const emulatorChoice = add(`${name}: emulator`, emulator, "path", "file", `Runs programs and tests in ${emulator.name ?? emulator.type}.`);
    if (emulator.type === "fab-agon") {
      add(`${name}: SD card folder`, emulator, "sdcardPath", "folder", "Virtual SD card used to load programs and capture test results.");
      add(`${name}: working folder`, emulator, "workingDirectory", "folder", "Optional working folder for Fab Agon.");
    }
    if (emulator.type === "applewin") {
      add(`${name}: DOS system disk`, emulator, "dosDisk", "file", "DOS 3.3 system disk with HELLO; not a blank disk", undefined, "Select an Apple DOS 3.3 system disk containing HELLO (not a blank disk)");
      add(`${name}: AppleCommander JAR`, emulator, "appleCommander", "file", "Java tool that puts the compiled program on a copy of the Apple II disk.");
      const appleSetup = add(`${name}: AppleWin first-time setup`, emulator, "acceptedConfig", "file", "Open AppleWin once, review its license, and close it. MetaBASIC remembers the setup.");
      appleSetup.appleWinEmulatorIndex = choices.indexOf(emulatorChoice);
    }
    if (emulator.type === "applewin" || emulator.type === "jkcemu") add(`${name}: Java executable`, emulator, "javaPath", "file", "Runs the Java tool; leave empty when Java is on PATH.");
    if (emulator.type === "caprice32") add(`${name}: Caprice32 configuration`, emulator, "configPath", "file", "Optional settings file; defaults to the one beside the emulator.");
    if (emulator.type === "altirra" || emulator.type === "atari800") {
      add(`${name}: shared-drive folder`, emulator, "sharedDrivePath", "folder", "Host folder used to capture Atari test output; Altirra also needs its H: device configured.", (value) => {
        const previous = emulator.sharedDrivePath;
        const output = emulator.sharedDriveOutputPath;
        const followsDrive = typeof previous === "string" && typeof output === "string" && path.resolve(projectRoot, output) === path.resolve(projectRoot, previous, "MCP.TXT");
        emulator.sharedDrivePath = value;
        if (followsDrive) emulator.sharedDriveOutputPath = path.join(value, "MCP.TXT");
      });
    }
  }
  return choices;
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

module.exports = { setupChoices, loadSetup, saveSetup };
