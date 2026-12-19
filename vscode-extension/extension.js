const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");
const { createMetaBasicDiagnostics } = require("./diagnostics");
const { listExamples, copyExample, projectNameError } = require("./examples");
const { setupChoices, loadSetup, saveSetup, findAppleWinSystemDisk } = require("./tool-setup");
const { renderToolSetup } = require("./tool-setup-view");
const { checkJava } = require("./java-check");
const { prepareAppleWin } = require("./applewin-setup");

const output = vscode.window.createOutputChannel("MetaBASIC");
const diagnostics = createMetaBasicDiagnostics(output);

const targetChoices = [
  { label: "ZX Spectrum", value: "spectrum" },
  { label: "Atari 800XL", value: "atari800xl" },
  { label: "Commodore 64", value: "c64" },
  { label: "VIC-20", value: "vic20" },
  { label: "Agon Light", value: "agon" },
  { label: "Amstrad CPC", value: "cpc" },
  { label: "KC 85/3 (experimental)", value: "kc85" },
  { label: "Apple II (experimental)", value: "apple2" }
];

function activate(context) {
  context.subscriptions.push(output);
  context.subscriptions.push(diagnostics);
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.newProject", () => newProject(context)));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.newModule", () => newModule(context)));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.copyExample", () => createFromExample(context)));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.configureTools", () => configureTools(context)));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.buildProject", () => runProjectCommand(context, { action: "Build Project", script: "scripts/build-all.mjs", skipExternalTools: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.buildTarget", () => buildTarget(context, { skipExternalTools: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.deployProject", () => runProjectCommand(context, { action: "Deploy Project", script: "scripts/build-all.mjs", forceExternalTools: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.deployTarget", () => buildTarget(context, { action: "Deploy", forceExternalTools: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.buildTests", () => runProjectCommand(context, { action: "Build Tests", script: "scripts/build-all.mjs", testMode: true, skipExternalTools: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.launchProject", () => runProjectCommand(context, { action: "Launch Project", script: "scripts/launch-all-targets.mjs", launch: true })));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.launchTarget", () => launchTarget(context)));
  context.subscriptions.push(vscode.commands.registerCommand("metabasic.launchTests", () => runProjectCommand(context, { action: "Launch Tests", script: "scripts/run-project-tests.mjs", launch: true, testMode: true, testResults: true })));
}

function deactivate() {}

async function configureTools(context) {
  const folder = pickWorkspaceFolder();
  const projectPath = folder?.uri.fsPath;
  const config = vscode.workspace.getConfiguration("metabasic", folder?.uri);
  try {
    const configPath = resolveToolConfig(projectPath, config, context) ?? sharedToolConfigPath(context);
    const normalize = (value) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
    const hasUnsavedChanges = () => (vscode.workspace.textDocuments ?? []).some((document) => document.isDirty && normalize(document.uri.fsPath) === normalize(configPath));
    if (hasUnsavedChanges()) throw new Error(`Save the open changes to ${configPath} before running tool setup.`);
    const template = path.join(resolveToolRoot(context), "scripts", "tools.example.json");
    const { configuration, original } = await loadSetup(configPath, template);
    const choices = setupChoices(configuration, projectPath ?? path.dirname(configPath));
    const panel = vscode.window.createWebviewPanel("metabasic.configureTools", "MetaBASIC: Configure Tools", vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
    panel.webview.html = renderToolSetup(choices, configuration, configPath);
    await new Promise((resolve) => {
      let saving = false;
      let preparing = false;
      let alive = true;
      panel.onDidDispose(() => { alive = false; resolve(); });
      panel.webview.onDidReceiveMessage(async (message) => {
        if (message?.command === "cancel") { panel.dispose(); return; }
        if (message?.command === "checkJava" && Number.isInteger(message.index) && choices[message.index]?.javaKind && typeof message.tool === "string" && typeof message.javaPath === "string") {
          const choice = choices[message.index];
          const result = await checkJava({ kind: choice.javaKind, tool: message.tool, javaPath: message.javaPath, root: projectPath ?? path.dirname(configPath) });
          if (alive) await panel.webview.postMessage({ command: "javaResult", index: message.index, tool: message.tool, javaPath: message.javaPath, ...result });
          return;
        }
        if (message?.command === "findAppleWinDisk" && Number.isInteger(message.index) && Number.isInteger(choices[message.index]?.appleWinDiskIndex) && typeof message.executable === "string" && message.executable.trim()) {
          try {
            const executable = message.executable.trim();
            const resolved = path.isAbsolute(executable) ? executable : path.resolve(projectPath ?? path.dirname(configPath), executable);
            const disk = await findAppleWinSystemDisk(resolved);
            if (disk && alive) await panel.webview.postMessage({ command: "appleWinDiskFound", index: choices[message.index].appleWinDiskIndex, emulatorIndex: message.index, executable: message.executable, value: disk });
          } catch (error) {
            output.appendLine(`Could not check for the AppleWin system disk: ${error.message}`);
          }
          return;
        }
        if (message?.command === "prepareAppleWin" && !preparing && Number.isInteger(message.index) && Number.isInteger(choices[message.index]?.appleWinEmulatorIndex) && typeof message.executable === "string") {
          const executable = message.executable.trim();
          if (!executable) { vscode.window.showErrorMessage("Select the AppleWin emulator above before starting its first-time setup."); return; }
          if (process.platform !== "win32") { vscode.window.showErrorMessage("AppleWin setup currently supports Windows only."); return; }
          preparing = true;
          await panel.webview.postMessage({ command: "busy", value: true });
          try {
            const action = await vscode.window.showInformationMessage("AppleWin will open and show its license. Review it, select I accept if you agree, then close AppleWin to return here. Your other AppleWin settings will not be changed.", { modal: true }, "Open AppleWin");
            if (action !== "Open AppleWin" || !alive) return;
            const resolved = path.isAbsolute(executable) ? executable : path.resolve(projectPath ?? path.dirname(configPath), executable);
            const setupPath = await prepareAppleWin(resolved, context.globalStorageUri.fsPath);
            if (alive) {
              await panel.webview.postMessage({ command: "selected", index: message.index, value: setupPath });
              vscode.window.showInformationMessage("AppleWin setup completed. Select Save to keep the configuration.");
            }
          } catch (error) {
            if (alive) vscode.window.showErrorMessage(`Could not complete AppleWin setup: ${error.message}`);
          } finally {
            preparing = false;
            if (alive) await panel.webview.postMessage({ command: "busy", value: false });
          }
          return;
        }
        if (message?.command === "browse" && Number.isInteger(message.index) && choices[message.index]) {
          const choice = choices[message.index];
          const selected = await vscode.window.showOpenDialog({
            canSelectFiles: choice.kind === "file", canSelectFolders: choice.kind === "folder", canSelectMany: false,
            openLabel: "Select", title: choice.dialogTitle ?? choice.label
          });
          if (selected?.length) await panel.webview.postMessage({ command: "selected", index: message.index, value: selected[0].fsPath });
          return;
        }
        if (message?.command !== "save" || saving || preparing || !Array.isArray(message.edits)) return;
        if (message.edits.some((edit) => !Number.isInteger(edit.index) || !choices[edit.index] || typeof edit.value !== "string")) return;
        saving = true;
        try {
          if (hasUnsavedChanges()) throw new Error(`Save the open changes to ${configPath} before running tool setup.`);
          for (const edit of message.edits) choices[edit.index].apply(edit.value);
          if (original === undefined || message.edits.length > 0) {
            if (configPath === sharedToolConfigPath(context)) await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
            await saveSetup(configPath, configuration, original);
          }
          vscode.window.showInformationMessage(`MetaBASIC tool configuration ${original === undefined ? "created" : message.edits.length ? "updated" : "unchanged"}: ${configPath}`);
          panel.dispose();
        } catch (error) {
          vscode.window.showErrorMessage(`Could not configure MetaBASIC tools: ${error.message}`);
          saving = false;
        }
      });
    });
  } catch (error) {
    vscode.window.showErrorMessage(`Could not configure MetaBASIC tools: ${error.message}`);
  }
}

async function selectProjectDestination(defaultName) {
  const parents = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: "Select parent folder" });
  if (!parents?.length) return undefined;
  const name = await vscode.window.showInputBox({ prompt: "Name for the new project folder", value: defaultName, validateInput: projectNameError });
  if (name === undefined) return undefined;
  const error = projectNameError(name);
  if (error) throw new Error(error);
  return path.join(parents[0].fsPath, name);
}

async function selectExampleDestination(defaultName) {
  const selected = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: "Select project folder", title: "Select an empty project folder, or a parent folder for a new project" });
  if (!selected?.length) return undefined;
  const folder = selected[0].fsPath;
  if ((await fs.promises.readdir(folder)).length === 0) return { destination: folder, useEmptyFolder: true };
  const name = await vscode.window.showInputBox({ prompt: `The selected folder is not empty. Name a new project folder inside ${folder}`, value: defaultName, validateInput: projectNameError });
  if (name === undefined) return undefined;
  const error = projectNameError(name);
  if (error) throw new Error(error);
  return { destination: path.join(folder, name), useEmptyFolder: false };
}

async function offerOpenProject(projectPath, message) {
  const action = await vscode.window.showInformationMessage(message, "Open Project");
  if (action === "Open Project") await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(projectPath));
}

async function newProject(context) {
  let destination;
  try {
    destination = await selectProjectDestination("my-project");
    if (!destination) return;
    const toolRoot = resolveToolRoot(context);
    const scaffold = path.join(toolRoot, "scripts", "scaffold-project.mjs");
    if (!fs.existsSync(scaffold)) throw new Error(`MetaBASIC scaffolding tools were not found at ${toolRoot}.`);
    await fs.promises.mkdir(destination);
    output.clear(); output.show(true);
    await run(process.execPath, [scaffold, "new-project", destination], toolRoot, { ELECTRON_RUN_AS_NODE: "1" });
    await offerOpenProject(destination, `Created MetaBASIC project at ${destination}.`);
  } catch (error) {
    vscode.window.showErrorMessage(`Could not create MetaBASIC project${destination ? ` at ${destination}` : ""}: ${error.message}`);
  }
}

async function newModule(context) {
  const folder = pickWorkspaceFolder();
  if (!folder) { vscode.window.showErrorMessage("Open a MetaBASIC project folder before adding a module."); return; }
  const name = await vscode.window.showInputBox({ prompt: "Name for the new module", validateInput: (value) => value.trim() ? undefined : "Enter a module name." });
  if (name === undefined) return;
  try {
    const toolRoot = resolveToolRoot(context);
    const scaffold = path.join(toolRoot, "scripts", "scaffold-project.mjs");
    if (!fs.existsSync(scaffold)) throw new Error(`MetaBASIC scaffolding tools were not found at ${toolRoot}.`);
    output.clear(); output.show(true);
    await run(process.execPath, [scaffold, "new-module", "--project", folder.uri.fsPath, "--module", name], toolRoot, { ELECTRON_RUN_AS_NODE: "1" });
    vscode.window.showInformationMessage(`Added module ${name}. Add USES declarations where needed.`);
  } catch (error) {
    vscode.window.showErrorMessage(`Could not add module: ${error.message}`);
  }
}

async function createFromExample(context) {
  let destination;
  try {
    const toolRoot = resolveToolRoot(context);
    const examplesRoot = path.join(toolRoot, "examples");
    const examples = await listExamples(examplesRoot);
    if (!examples.length) throw new Error(`No bundled examples were found at ${examplesRoot}.`);
    const example = await vscode.window.showQuickPick(examples, { placeHolder: "Select an example to copy into a new project" });
    if (!example) return;
    const selection = await selectExampleDestination(example.label);
    if (!selection) return;
    ({ destination } = selection);
    await copyExample(example, destination, toolRoot, { useEmptyFolder: selection.useEmptyFolder });
    await offerOpenProject(destination, `Created project from ${example.label} at ${destination}.`);
  } catch (error) {
    vscode.window.showErrorMessage(`Could not copy MetaBASIC example${destination ? ` to ${destination}` : ""}: ${error.message}`);
  }
}

async function buildTarget(context, options = {}) {
  const target = await pickTarget();
  if (!target) {
    return;
  }
  await runProjectCommand(context, {
    action: `${options.action ?? "Build"} ${target.label}`,
    script: "scripts/build-target.mjs",
    target: target.value,
    skipExternalTools: options.skipExternalTools,
    forceExternalTools: options.forceExternalTools
  });
}

async function launchTarget(context) {
  const workspaceFolder = pickWorkspaceFolder();
  if (!workspaceFolder) {
    vscode.window.showErrorMessage("Open a MetaBASIC project folder before running MetaBASIC commands.");
    return;
  }
  const config = vscode.workspace.getConfiguration("metabasic", workspaceFolder.uri);
  let choices;
  try {
    choices = configuredComputers(workspaceFolder.uri.fsPath, config, context);
  } catch (error) {
    vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return;
  }
  const target = await vscode.window.showQuickPick(choices, { placeHolder: "Select a configured computer" });
  if (!target) return;
  await runProjectCommand(context, { action: `Launch ${target.label}`, script: "scripts/launch-target.mjs", launch: true, target: target.value, emulatorType: target.emulatorType, workspaceFolder });
}

function configuredComputers(projectPath, config, context) {
  const configPath = resolveToolConfig(projectPath, config, context) ?? sharedToolConfigPath(context);
  let tools;
  try {
    tools = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read MetaBASIC tool configuration ${configPath}: ${error.message}`);
  }
  const choices = Object.entries(tools.targetConfigurations ?? {})
    .filter(([, target]) => target?.emulator?.path && target?.emulator?.type && target?.compilerTarget)
    .map(([name, target]) => ({ label: name, description: `${target.computer?.model ?? target.compilerTarget} — ${target.emulator.name ?? target.emulator.type}`, value: name, emulatorType: target.emulator.type }));
  if (choices.length === 0) throw new Error(`No configured computers with emulator paths in ${configPath}.`);
  return choices;
}

async function pickTarget() {
  return vscode.window.showQuickPick(targetChoices, {
    placeHolder: "Select a MetaBASIC target"
  });
}

async function runProjectCommand(context, options) {
  const workspaceFolder = options.workspaceFolder ?? pickWorkspaceFolder();
  if (!workspaceFolder) {
    vscode.window.showErrorMessage("Open a MetaBASIC project folder before running MetaBASIC commands.");
    return;
  }

  const toolRoot = resolveToolRoot(context);
  if (!fs.existsSync(path.join(toolRoot, "scripts", "build-all.mjs")) || !fs.existsSync(path.join(toolRoot, "dist", "cli.js"))) {
    vscode.window.showErrorMessage(`MetaBASIC tools were not found at ${toolRoot}. Reinstall the extension or set metabasic.toolRoot to a tool checkout.`);
    return;
  }

  const config = vscode.workspace.getConfiguration("metabasic", workspaceFolder.uri);
  const profile = config.get("profile", "debug");
  let invocation;
  try {
    invocation = toolInvocation(options, workspaceFolder.uri.fsPath, config, profile, toolRoot, context);
  } catch (error) {
    vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    return;
  }

  output.clear();
  output.show(true);
  output.appendLine(`MetaBASIC: ${options.action} (${workspaceFolder.name}, ${profile})`);
  output.appendLine(`Project: ${workspaceFolder.uri.fsPath}`);
  output.appendLine(`Tools: ${toolRoot}`);
  if (invocation.toolConfig) {
    output.appendLine(`Tool config: ${invocation.toolConfig}`);
  }
  output.appendLine("");
  diagnostics.clearWorkspace(workspaceFolder);

  try {
    await run(invocation.command, invocation.args, toolRoot, invocation.env);
    const result = options.testResults ? "passed on all selected computers; see the MetaBASIC output for details" : options.launch ? "launched; check the emulator and any test capture for results" : "finished";
    vscode.window.showInformationMessage(`MetaBASIC ${options.action.toLowerCase()} ${result} for ${workspaceFolder.name}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const foundDiagnostics = diagnostics.updateFromTranscript(workspaceFolder, getTranscript(error));
    if (foundDiagnostics > 0) {
      output.appendLine("");
      output.appendLine(`Found ${foundDiagnostics} diagnostic${foundDiagnostics === 1 ? "" : "s"}. See the Problems panel.`);
    }
    vscode.window.showErrorMessage(options.testResults ? "MetaBASIC tests failed or could not be verified. See the MetaBASIC output for details." : `MetaBASIC ${options.action.toLowerCase()} failed: ${message}`);
  }
}

function toolInvocation(options, projectPath, config, profile, toolRoot, context) {
  const script = options.script;
  const args = [path.join(toolRoot, script)];
  if (options.target) {
    args.push(options.target);
  }
  args.push("--project", projectPath, "--profile", profile, "--out-dir", path.join(projectPath, "build"));
  args.push("--skip-build");
  const toolConfig = resolveToolConfig(projectPath, config, context);
  args.push("--config", toolConfig ?? sharedToolConfigPath(context));

  if (options.testMode) {
    args.push("--run-tests");
    if (options.testResults || config.get("mirrorTestOutput", false)) {
      args.push("--printer-output");
      const testOutputDevice = config.get("testOutputDevice", "target-default");
      if (testOutputDevice !== "target-default") {
        args.push("--test-output-device", testOutputDevice);
      }
    }
  }

  if (options.launch && (script === "scripts/launch-all-targets.mjs" || options.testResults)) {
    const selection = config.get("atariEmulator", "all");
    if (selection !== "all") {
      const computers = configuredComputers(projectPath, config, context);
      const atari = computers.filter((computer) => computer.emulatorType === "altirra" || computer.emulatorType === "atari800");
      const selectedAtari = selection === "auto" ? (atari.find((computer) => computer.emulatorType === "altirra") ?? atari.find((computer) => computer.emulatorType === "atari800")) : undefined;
      const selected = computers.filter((computer) => !atari.includes(computer) || (selection === "auto" ? computer === selectedAtari : computer.emulatorType === selection));
      if (selected.length === 0) throw new Error("No configured computers match the selected Atari emulator setting.");
      for (const computer of selected) args.push("--target-configuration", computer.value);
    }
  }

  if (options.testResults) {
    args.push("--timeout", String(config.get("testTimeoutSeconds", 180)));
    if (config.get("hideTestEmulators", false)) args.push("--hidden");
  }

  if (options.launch && !options.testResults && options.emulatorType !== "jkcemu" && config.get("restartEmulators", true)) {
    args.push("--restart");
  }

  if (!options.launch && !options.forceExternalTools && (options.skipExternalTools || !config.get("runExternalTools", true))) {
    args.push("--no-tools");
  }

  return { command: process.execPath, args, env: { ELECTRON_RUN_AS_NODE: "1", METABASIC_CONFIG_ROOT: projectPath }, toolConfig: toolConfig ?? (options.launch || options.forceExternalTools ? sharedToolConfigPath(context) : undefined) };
}

function sharedToolConfigPath(context) {
  return path.join(context.globalStorageUri.fsPath, "metabasic-tools.json");
}

function resolveToolConfig(projectPath, config, context) {
  const configured = config.get("toolConfig", "").trim();
  if (configured.length > 0) {
    if (path.isAbsolute(configured)) return configured;
    if (!projectPath) throw new Error("Open a project to use a relative metabasic.toolConfig path.");
    return path.join(projectPath, configured);
  }

  const projectConfig = projectPath && path.join(projectPath, "metabasic-tools.json");
  if (projectConfig && fs.existsSync(projectConfig)) {
    return projectConfig;
  }

  const legacyProjectConfig = projectPath && path.join(projectPath, "tools.local.json");
  if (legacyProjectConfig && fs.existsSync(legacyProjectConfig)) return legacyProjectConfig;
  const shared = sharedToolConfigPath(context);
  return fs.existsSync(shared) ? shared : undefined;
}

function pickWorkspaceFolder() {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    if (folder) {
      return folder;
    }
  }
  return vscode.workspace.workspaceFolders?.[0];
}

function resolveToolRoot(context) {
  const configured = vscode.workspace.getConfiguration("metabasic").get("toolRoot", "").trim();
  if (configured.length > 0) {
    return configured;
  }
  const bundled = path.join(context.extensionPath, "tools");
  if (fs.existsSync(path.join(bundled, "scripts", "build-all.mjs"))) {
    return bundled;
  }
  return path.resolve(context.extensionPath, "..");
}

function run(command, args, cwd, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    let transcript = "";
    output.appendLine(`> ${formatCommand(command, args)}`);
    const child = cp.spawn(command, args, { cwd, shell: false, env: { ...process.env, ...extraEnv } });

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      transcript += text;
      output.append(text);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      transcript += text;
      output.append(text);
    });
    child.on("error", (error) => {
      error.transcript = transcript;
      reject(error);
    });
    child.on("close", (code, signal) => {
      if (code === 0) {
        resolve(transcript);
        return;
      }
      const error = new Error(signal ? `${command} terminated with signal ${signal}` : `${command} exited with code ${code}`);
      error.transcript = transcript;
      reject(error);
    });
  });
}

function getTranscript(error) {
  if (error && typeof error === "object" && typeof error.transcript === "string") {
    return error.transcript;
  }
  return error instanceof Error ? error.message : String(error);
}

function formatCommand(command, args) {
  return [command, ...args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(" ");
}

module.exports = {
  activate,
  deactivate
};
