import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";

const launcherScripts = {
  fuse: "scripts/launch-spectrum.mjs",
  altirra: "scripts/launch-atari.mjs",
  atari800: "scripts/launch-atari800.mjs",
  vice: "scripts/launch-c64.mjs",
  "fab-agon": "scripts/launch-agon.mjs",
  caprice32: "scripts/launch-cpc.mjs",
  jkcemu: "scripts/launch-kc85.mjs",
  applewin: "scripts/launch-applewin.mjs"
};

export async function loadToolConfiguration(cwd, configPath) {
  const absolutePath = resolve(cwd, configPath);
  try {
    await access(absolutePath, constants.F_OK);
  } catch {
    return undefined;
  }
  const config = JSON.parse(await readFile(absolutePath, "utf8"));
  return process.env.METABASIC_CONFIG_ROOT ? resolveProjectToolPaths(config, process.env.METABASIC_CONFIG_ROOT) : config;
}

// The extension runs scripts from its tool installation while paths in its
// project tool configuration belong to the selected workspace.
export function resolveProjectToolPaths(config, projectRoot) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return config;
  const pathValue = (value) => typeof value === "string" && value.length > 0 ? resolve(projectRoot, value) : value;
  const targets = Object.fromEntries(Object.entries(config.targets ?? {}).map(([name, target]) => {
    if (!target || typeof target !== "object" || Array.isArray(target)) return [name, target];
    const tools = target.tools;
    const withPath = (tool) => tool && typeof tool === "object" && !Array.isArray(tool) ? { ...tool, ...(tool.path ? { path: pathValue(tool.path) } : {}) } : tool;
    if (Array.isArray(tools)) return [name, { ...target, tools: tools.map(withPath) }];
    return [name, Object.fromEntries(Object.entries(target).map(([key, value]) => [key, withPath(value)]))];
  }));
  const targetConfigurations = Object.fromEntries(Object.entries(config.targetConfigurations ?? {}).map(([name, target]) => {
    if (!target || typeof target !== "object" || !target.emulator || typeof target.emulator !== "object") return [name, target];
    const emulator = { ...target.emulator };
    for (const field of ["path", "workingDirectory", "sdcardPath", "configPath", "dosDisk", "appleCommander", "acceptedConfig", "printerOutputPath", "rs232OutputPath", "sharedDrivePath", "sharedDriveOutputPath"]) {
      if (emulator[field]) emulator[field] = pathValue(emulator[field]);
    }
    // AppleWin also permits a Java executable name resolved through PATH.
    if (emulator.javaPath && (emulator.type !== "applewin" || /[\\/]/u.test(emulator.javaPath))) emulator.javaPath = pathValue(emulator.javaPath);
    if (["fuse", "vice", "altirra", "atari800"].includes(emulator.type)) {
      emulator.printerOutputPath ??= resolve(projectRoot, "build/transfer/printer/{profile}/{target}/{sourceName}.txt");
      emulator.rs232OutputPath ??= resolve(projectRoot, "build/transfer/rs232/{profile}/{target}/{sourceName}.txt");
    }
    if (emulator.type === "altirra") emulator.sharedDrivePath ??= resolve(projectRoot, "build/transfer/altirra_drive");
    if (emulator.type === "atari800") emulator.sharedDrivePath ??= resolve(projectRoot, "build/transfer/atari800_drive");
    return [name, { ...target, emulator }];
  }));
  return { ...config, ...(config.targets ? { targets } : {}), ...(config.targetConfigurations ? { targetConfigurations } : {}) };
}

export function compilerTargetConfiguration(config, compilerTarget) {
  return config?.targets?.[compilerTarget];
}

export function namedTargetConfigurations(config) {
  return config?.targetConfigurations ?? {};
}

export function resolveTargetConfiguration(config, name, expected = {}) {
  const targetConfiguration = namedTargetConfigurations(config)[name];
  if (!targetConfiguration) {
    const available = Object.keys(namedTargetConfigurations(config));
    const suffix = available.length > 0 ? ` Available configurations: ${available.join(", ")}.` : "";
    throw new Error(`Unknown target configuration "${name}".${suffix}`);
  }
  if (!targetConfiguration.compilerTarget) {
    throw new Error(`Target configuration "${name}" has no compilerTarget.`);
  }
  if (!targetConfiguration.emulator?.type) {
    throw new Error(`Target configuration "${name}" has no emulator.type.`);
  }
  if (expected.compilerTarget && targetConfiguration.compilerTarget !== expected.compilerTarget) {
    throw new Error(
      `Target configuration "${name}" uses compiler target "${targetConfiguration.compilerTarget}", not "${expected.compilerTarget}".`
    );
  }
  if (expected.emulatorType && targetConfiguration.emulator.type !== expected.emulatorType) {
    throw new Error(
      `Target configuration "${name}" uses emulator type "${targetConfiguration.emulator.type}", not "${expected.emulatorType}".`
    );
  }
  return targetConfiguration;
}

export function launcherScriptFor(targetConfiguration) {
  const script = launcherScripts[targetConfiguration?.emulator?.type];
  if (!script) {
    throw new Error(
      `Unsupported emulator type "${targetConfiguration?.emulator?.type ?? ""}". Expected one of: ${Object.keys(launcherScripts).join(", ")}.`
    );
  }
  return script;
}
