const fs = require("node:fs/promises");
const path = require("node:path");

function setupChoices(configuration, projectRoot) {
  const choices = [];
  const add = (label, object, field, kind, description, onSelect) => {
    const current = typeof object[field] === "string" && object[field] ? object[field] : "Not set";
    choices.push({ label, description: `${description} · ${current}`, kind, apply(value) { if (onSelect) onSelect(value); else object[field] = value; } });
  };
  for (const [targetName, target] of Object.entries(configuration.targets ?? {})) {
    if (!target || typeof target !== "object") continue;
    const tools = Array.isArray(target.tools) ? target.tools : Object.entries(target).filter(([, value]) => value && typeof value === "object" && typeof value.path === "string").map(([name, value]) => ({ name, ...value }));
    for (const tool of tools) {
      if (!tool || typeof tool !== "object" || !tool.name) continue;
      // Legacy object-form tools need to update the original configuration object.
      const targetTool = Array.isArray(target.tools) ? tool : target[tool.name];
      add(`${targetName}: ${tool.name}`, targetTool, "path", "file", "Packaging tool");
    }
  }
  for (const [name, configurationTarget] of Object.entries(configuration.targetConfigurations ?? {})) {
    const emulator = configurationTarget?.emulator;
    if (!emulator || typeof emulator !== "object" || !emulator.type) continue;
    add(`${name}: emulator`, emulator, "path", "file", emulator.name ?? emulator.type);
    if (emulator.type === "fab-agon") {
      add(`${name}: SD card folder`, emulator, "sdcardPath", "folder", "Required for Fab Agon");
      add(`${name}: working folder`, emulator, "workingDirectory", "folder", "Optional Fab Agon working directory");
    }
    if (emulator.type === "applewin") {
      add(`${name}: DOS system disk`, emulator, "dosDisk", "file", "Required for AppleWin");
      add(`${name}: AppleCommander JAR`, emulator, "appleCommander", "file", "Required for AppleWin");
      add(`${name}: accepted AppleWin configuration`, emulator, "acceptedConfig", "file", "Required for AppleWin");
    }
    if (emulator.type === "applewin" || emulator.type === "jkcemu") add(`${name}: Java executable`, emulator, "javaPath", "file", "Optional when Java is on PATH");
    if (emulator.type === "caprice32") add(`${name}: Caprice32 configuration`, emulator, "configPath", "file", "Optional when installed beside the emulator");
    if (emulator.type === "altirra" || emulator.type === "atari800") {
      add(`${name}: shared-drive folder`, emulator, "sharedDrivePath", "folder", "Atari test capture folder", (value) => {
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
