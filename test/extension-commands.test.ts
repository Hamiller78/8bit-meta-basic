import { EventEmitter } from "node:events";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const realRequire = createRequire(import.meta.url);
const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function harness(settings: Record<string, unknown> = {}) {
  const project = mkdtempSync(join(tmpdir(), "metabasic-editor-"));
  temporary.push(project);
  const globalStorage = join(project, "profile-storage");
  mkdirSync(join(project, "source"));
  writeFileSync(join(project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: {
    spectrum128: { compilerTarget: "spectrum", emulator: { type: "fuse", path: "fuse" } },
    firstAtari: { compilerTarget: "atari800xl", emulator: { type: "altirra", path: "altirra" } },
    secondAtari: { compilerTarget: "atari800xl", emulator: { type: "atari800", path: "atari800" } },
    kc85: { compilerTarget: "kc85", emulator: { type: "jkcemu", path: "jkcemu.jar" } },
    disabled: { compilerTarget: "agon", emulator: { type: "fab-agon", path: "" } }
  } }));
  const root = resolve(".");
  const calls: string[][] = [];
  const environments: Array<Record<string, string>> = [];
  const messages: string[] = [];
  const handlers: Record<string, () => Promise<void>> = {};
  const output = { append() {}, appendLine() {}, clear() {}, show() {}, dispose() {} };
  const uri = { fsPath: project };
  let selected = "";
  let input = "";
  let selectedMany: string[] = [];
  let pathChecks: Array<{ label: string; value: string }> = [];
  const pathResults: Array<{ command: string; index: number; value: string; state: string }> = [];
  let dialogResults: Array<string | undefined> = [];
  let prepareApple = false;
  let dashboardMessage: ((message: unknown) => Promise<void>) | undefined;
  let dashboardState: Record<string, unknown> = {};
  let dashboardPanels = 0;
  let owningFolder: { name: string; uri: { fsPath: string } } | undefined;
  const pendingTests: EventEmitter[] = [];
  const pendingPreparations: EventEmitter[] = [];
  const abortMessages: unknown[] = [];
  const children = new Map<number, EventEmitter>();
  let nextPid = 900000001;
  const vscode = {
    window: {
      activeTextEditor: undefined as { document: { uri: { fsPath: string; scheme: string }; isUntitled?: boolean } } | undefined,
      createOutputChannel: () => output,
      createWebviewPanel: (kind: string) => {
        if (kind === "metabasic.projectDashboard") { dashboardPanels += 1; return {
          webview: { html: "", postMessage: async (state: Record<string, unknown>) => { dashboardState = state; return true; }, onDidReceiveMessage: (callback: (message: unknown) => Promise<void>) => { dashboardMessage = callback; return { dispose() {} }; } },
          onDidDispose: () => ({ dispose() {} })
        }; }
        let disposed: () => void = () => {};
        const selectedPaths: Array<{ index: number; value: string }> = [];
        const panel = {
          webview: {
            html: "",
            postMessage: async (message: { command: string; index: number; value: string; state: string }) => { if (message.command === "selected") selectedPaths.push({ index: message.index, value: message.value }); if (message.command === "pathResult") pathResults.push(message); return true; },
            onDidReceiveMessage: (callback: (message: unknown) => Promise<void>) => {
              queueMicrotask(async () => {
                const rows = [...panel.webview.html.matchAll(/data-label="([^"]+)"[\s\S]*?data-index="(\d+)"/gu)];
                for (const check of pathChecks) {
                  const row = rows.find((item) => item[1] === check.label);
                  if (row) await callback({ command: "validatePath", index: Number(row[2]), value: check.value });
                }
                for (const label of selectedMany) {
                  const row = rows.find((item) => item[1] === label);
                  if (row) {
                    const count = selectedPaths.length;
                    await callback({ command: "browse", index: Number(row[2]) });
                    if (selectedPaths.length === count) { panel.dispose(); return; }
                  }
                }
                if (prepareApple) {
                  const row = rows.find((item) => item[1] === "apple2: AppleWin first-time setup");
                  if (row) await callback({ command: "prepareAppleWin", index: Number(row[2]), executable: join(project, "AppleWin.exe") });
                }
                await callback({ command: "save", edits: selectedPaths });
              });
              return { dispose() {} };
            }
          },
          onDidDispose: (callback: () => void) => { disposed = callback; return { dispose() {} }; },
          dispose: () => disposed()
        };
        return panel;
      },
      showQuickPick: async (choices: Array<{ value?: string; label?: string }>, options?: { canPickMany?: boolean }) => options?.canPickMany ? choices.filter((item) => selectedMany.includes(item.label ?? "")) : choices.find((item) => item.value === selected || item.label === selected),
      showOpenDialog: async () => dialogResults.length ? ((value) => value === undefined ? undefined : [{ fsPath: value, scheme: "file" }])(dialogResults.shift()) : [{ fsPath: project, scheme: "file" }],
      showInputBox: async () => input,
      showTextDocument: async () => undefined,
      showErrorMessage: (value: string) => messages.push(value),
      showInformationMessage: (value: string, options?: { modal?: boolean }) => { messages.push(value); return options?.modal ? Promise.resolve("Open AppleWin") : undefined; }
    },
    workspace: {
      workspaceFolders: [{ name: "external-project", uri }],
      textDocuments: [] as Array<{ uri: { fsPath: string }; isDirty: boolean }>,
      saveAll: async () => true,
      openTextDocument: async (filename: string) => ({ uri: { fsPath: filename } }),
      getWorkspaceFolder: () => owningFolder,
      getConfiguration: () => ({ get: (name: string, fallback: unknown) => name === "toolRoot" ? root : settings[name] ?? fallback })
    },
    commands: { registerCommand: (id: string, handler: () => Promise<void>) => { handlers[id] = handler; return { dispose() {} }; } },
    Uri: { file: (fsPath: string) => ({ fsPath, scheme: "file" }) },
    ViewColumn: { Active: 1 }
  };
  const cp = { spawn: (_command: string, args: string[], options: { env: Record<string, string> }) => {
    if (_command === "taskkill") {
      const child = children.get(Number(args[1]));
      if (child) queueMicrotask(() => child.emit("close", null, "SIGTERM"));
      const stop = new EventEmitter();
      queueMicrotask(() => stop.emit("close", 0));
      return stop;
    }
    calls.push(args);
    environments.push(options.env);
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number; connected: boolean; send: (message: unknown, callback: (error?: Error) => void) => void; kill: () => void };
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.pid = nextPid++; children.set(child.pid, child);
    child.connected = true;
    child.send = (message, callback) => { abortMessages.push(message); callback(); queueMicrotask(() => { if (settings.abortCleanupWarning) child.stderr.emit("data", Buffer.from("METABASIC_ABORT_CLEANUP_UNVERIFIED: cleanup failed\n")); child.emit("close", 1, null); }); };
    child.kill = () => { queueMicrotask(() => child.emit("close", null, "SIGTERM")); };
    if (settings.deferPrepare && args.some((part) => part.endsWith("build-target.mjs"))) pendingPreparations.push(child);
    else if (settings.deferTests && args.some((part) => part.endsWith("run-project-tests.mjs"))) pendingTests.push(child);
    else queueMicrotask(() => child.emit("close", 0, null));
    return child;
  } };
  const extension = { exports: {} as { activate: (context: unknown) => void } };
  const extensionPath = resolve("vscode-extension");
  const source = readFileSync(join(extensionPath, "extension.js"), "utf8");
  runInNewContext(source, {
    require: (id: string) => id === "vscode" ? vscode : id === "node:child_process" ? cp : id === "./diagnostics" ? { createMetaBasicDiagnostics: () => ({ clearWorkspace() {}, updateFromTranscript() {}, dispose() {} }) } : id === "./examples" ? realRequire(resolve("vscode-extension/examples.js")) : id === "./project-dashboard" ? realRequire(resolve("vscode-extension/project-dashboard.js")) : id === "./tool-setup" ? realRequire(resolve("vscode-extension/tool-setup.js")) : id === "./java-check" ? realRequire(resolve("vscode-extension/java-check.js")) : id === "./tool-setup-view" ? realRequire(resolve("vscode-extension/tool-setup-view.js")) : id === "./applewin-setup" ? { prepareAppleWin: async () => join(globalStorage, "applewin", "setup", "applewin.ini") } : realRequire(id),
    module: extension, exports: extension.exports, process, console, AbortController, setTimeout, clearTimeout, __dirname: extensionPath
  }, { filename: join(extensionPath, "extension.js") });
  extension.exports.activate({ extensionPath, globalStorageUri: { fsPath: globalStorage }, subscriptions: [] });
  return { project, globalStorage, calls, environments, handlers, messages, vscode, pendingTests, pendingPreparations, abortMessages, pathResults, checkPaths: (...checks: Array<{ label: string; value: string }>) => { pathChecks = checks; }, openFile: (fsPath: string, isUntitled = false) => { vscode.window.activeTextEditor = { document: { uri: { fsPath, scheme: "file" }, isUntitled } }; }, setOwningFolder: () => { owningFolder = vscode.workspace.workspaceFolders[0]; }, select: (value: string) => { selected = value; }, selectMany: (...values: string[]) => { selectedMany = values; }, choosePaths: (...values: Array<string | undefined>) => { dialogResults = values; }, enter: (value: string) => { input = value; }, prepareApple: () => { prepareApple = true; }, dashboardPanels: () => dashboardPanels, dashboardState: () => dashboardState, sendDashboard: async (message: unknown) => { if (!dashboardMessage) throw new Error("dashboard not open"); await dashboardMessage(message); } };
}

describe("VS Code command integration", () => {
  it("switches between a project and the active file in one dashboard while retaining results", async () => {
    const h = harness();
    const projectSource = join(h.project, "source", "main.mbas"); writeFileSync(projectSource, "test Example()\nend test\n");
    const source = join(h.project, "demo.mbas"), executable = join(h.project, "emulator.exe");
    writeFileSync(source, 'print "HELLO"\n'); writeFileSync(executable, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: { cpc: { compilerTarget: "cpc", emulator: { type: "test", path: executable } } } }));
    h.openFile(source); h.setOwningFolder();
    await h.handlers["metabasic.projectDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "project", hasTests: true });
    await h.sendDashboard({ command: "run", name: "cpc", stage: "basic" });
    expect(h.calls.at(-1)).toContain("--project");
    const inputs = h.dashboardState().inputs as Array<{ value: string; label: string }>;
    const file = inputs.find((item) => item.label.startsWith("File: "))!;
    const project = inputs.find((item) => item.label.startsWith("Project: "))!;
    await h.sendDashboard({ command: "selectInput", value: file.value });
    expect(h.dashboardState()).toMatchObject({ inputKind: "file", project: "demo.mbas", hasTests: false });
    await h.sendDashboard({ command: "run", name: "cpc", stage: "prepare" });
    expect(h.calls.at(-1)).toContain("--source");
    expect(h.calls.at(-1)).toContain(source);
    await h.sendDashboard({ command: "selectInput", value: project.value });
    const rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(h.dashboardState()).toMatchObject({ inputKind: "project", hasTests: true });
    expect(rows[0].stages.basic.text).toBe("✓ Passed");
    expect(h.dashboardPanels()).toBe(1);
  });

  it("opens an empty dashboard and lets the user browse for a file without reopening it", async () => {
    const h = harness();
    h.vscode.workspace.workspaceFolders = [];
    await h.handlers["metabasic.projectDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "none", rows: [] });
    const source = join(h.project, "chosen.mbas"); writeFileSync(source, "print 1\n");
    h.choosePaths(source);
    await h.sendDashboard({ command: "browseFile" });
    expect(h.dashboardState()).toMatchObject({ inputKind: "file", project: "chosen.mbas", hasTests: false });
    h.choosePaths(undefined);
    await h.sendDashboard({ command: "browseFile" });
    expect(h.dashboardState()).toMatchObject({ inputKind: "file", project: "chosen.mbas", hasTests: false });
    expect(h.dashboardPanels()).toBe(1);
  });

  it("opens tool setup from an empty dashboard without a workspace", async () => {
    const h = harness();
    h.vscode.workspace.workspaceFolders = [];
    await h.handlers["metabasic.projectDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "none" });
    await h.sendDashboard({ command: "configure" });
    expect(JSON.parse(readFileSync(join(h.globalStorage, "metabasic-tools.json"), "utf8"))).toHaveProperty("targets");
    expect(h.handlers["metabasic.configureTools"]).toBeDefined();
  });
  it("checks edited tool paths against the active configuration root", async () => {
    const h = harness();
    writeFileSync(join(h.project, "emulator.exe"), "emulator");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "missing.exe" } } } }));
    h.checkPaths({ label: "c64: emulator", value: "missing.exe" }, { label: "c64: emulator", value: "emulator.exe" });
    await h.handlers["metabasic.configureTools"]();
    expect(h.pathResults.map((item) => [item.value, item.state])).toEqual([["missing.exe", "invalid"], ["emulator.exe", "valid"]]);
    expect(JSON.parse(readFileSync(join(h.project, "metabasic-tools.json"), "utf8")).targetConfigurations.c64.emulator.path).toBe("missing.exe");
  });

  it("does not switch inputs while a stage is running", async () => {
    const h = harness({ deferPrepare: true });
    writeFileSync(join(h.project, "source", "main.mbas"), "print 1\n");
    const source = join(h.project, "demo.mbas"), executable = join(h.project, "emulator.exe");
    writeFileSync(source, "print 2\n"); writeFileSync(executable, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: { cpc: { compilerTarget: "cpc", emulator: { type: "test", path: executable } } } }));
    h.openFile(source); h.setOwningFolder();
    await h.handlers["metabasic.projectDashboard"]();
    const file = (h.dashboardState().inputs as Array<{ value: string; label: string }>).find((item) => item.label.startsWith("File: "))!;
    const run = h.sendDashboard({ command: "run", name: "cpc", stage: "prepare" });
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    await h.sendDashboard({ command: "selectInput", value: file.value });
    expect(h.dashboardState()).toMatchObject({ inputKind: "project", busy: true });
    h.pendingPreparations.shift()?.emit("close", 0, null);
    await run;
  });

  it("keeps one build dashboard in the Command Palette and retains legacy command IDs", () => {
    const manifest = JSON.parse(readFileSync(resolve("vscode-extension/package.json"), "utf8"));
    const hidden = manifest.contributes.menus.commandPalette as Array<{ command: string; when: string }>;
    for (const command of ["configureTools", "fileDashboard", "buildProject", "buildTarget", "deployProject", "deployTarget", "buildTests", "launchProject", "launchTarget", "launchTests"]) {
      expect(hidden).toContainEqual({ command: `metabasic.${command}`, when: "false" });
      expect(manifest.contributes.commands.some((item: { command: string }) => item.command === `metabasic.${command}`)).toBe(true);
    }
    expect(hidden.some((item) => item.command === "metabasic.projectDashboard")).toBe(false);
    const visible = manifest.contributes.commands.map((item: { command: string }) => item.command).filter((command: string) => !hidden.some((item) => item.command === command && item.when === "false"));
    expect(visible).toEqual(["metabasic.newProject", "metabasic.newModule", "metabasic.copyExample", "metabasic.projectDashboard"]);
  });
  it("builds and launches the active file without a workspace or project configuration", async () => {
    const h = harness();
    const source = join(h.project, "narf.mbas"), executable = join(h.project, "emulator.exe"), converter = join(h.project, "petcat.exe");
    writeFileSync(source, 'print "HELLO"\n'); writeFileSync(executable, ""); writeFileSync(converter, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targets: { c64: { tools: [{ name: "petcat", path: converter }] } }, targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: executable } } } }));
    h.vscode.workspace.workspaceFolders = [];
    h.openFile(source);
    await h.handlers["metabasic.projectDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "file", project: "narf.mbas", hasTests: false });
    await h.handlers["metabasic.fileDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "file", project: "narf.mbas", hasTests: false });
    await h.sendDashboard({ command: "run", name: "c64", stage: "prepare" });
    expect(h.calls.at(-1)).toContain("--source");
    expect(h.calls.at(-1)).toContain(source);
    expect(h.calls.at(-1)).not.toContain("--project");
    await h.sendDashboard({ command: "run", name: "c64", stage: "launch" });
    expect(h.calls.at(-1)?.some((part) => part.endsWith("launch-target.mjs"))).toBe(true);
    expect(h.calls.at(-1)).toContain(source);
    await h.sendDashboard({ command: "all" });
    expect(h.calls.some((args) => args.some((part) => part.endsWith("run-project-tests.mjs")))).toBe(false);
    writeFileSync(join(h.project, "unrelated.mbas"), "print 42\n");
    await h.sendDashboard({ command: "refresh" });
    let rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.prepare.text).toBe("✓ Passed");
    writeFileSync(source, 'print "CHANGED"\n');
    await h.sendDashboard({ command: "refresh" });
    rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.prepare.text).toBe("⚠ Stale");
    expect(() => readFileSync(join(h.project, "metabasic.json"))).toThrow();
  });

  it("asks for a saved MetaBASIC file before opening the file dashboard", async () => {
    const h = harness();
    h.openFile(join(h.project, "unsaved.mbas"), true);
    await h.handlers["metabasic.fileDashboard"]();
    expect(h.messages.at(-1)).toContain("saved local MetaBASIC .mbas file");
  });
  it("uses workspace-relative tool configuration for a file in a subfolder", async () => {
    const h = harness();
    const directory = join(h.project, "examples"); mkdirSync(directory);
    const source = join(directory, "demo.mbas"); writeFileSync(source, 'print "HELLO"\n');
    writeFileSync(join(h.project, "emulator.exe"), ""); writeFileSync(join(h.project, "petcat.exe"), "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targets: { c64: { tools: [{ name: "petcat", path: "petcat.exe" }] } }, targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: "emulator.exe" } } } }));
    h.openFile(source); h.setOwningFolder();
    await h.handlers["metabasic.fileDashboard"]();
    expect(h.dashboardState().rows).toHaveLength(1);
    await h.sendDashboard({ command: "run", name: "c64", stage: "prepare" });
    expect(h.environments.at(-1)?.METABASIC_CONFIG_ROOT).toBe(h.project);
    expect(h.calls.at(-1)).toContain(join(directory, "build"));
  });
  it("updates project test availability when tests are added", async () => {
    const h = harness();
    const source = join(h.project, "source", "main.mbas"); writeFileSync(source, "print 1\n");
    await h.handlers["metabasic.projectDashboard"]();
    expect(h.dashboardState()).toMatchObject({ inputKind: "project", hasTests: false });
    writeFileSync(source, "test Example()\nend test\n");
    await h.sendDashboard({ command: "refresh" });
    expect(h.dashboardState()).toMatchObject({ hasTests: true });
  });
  it("aborts an active test, skips queued tests and preserves completed results", async () => {
    const h = harness({ deferTests: true, maxParallelTests: 1 });
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const targetConfigurations: Record<string, unknown> = {};
    for (const [index, target] of ["cpc", "agon", "apple2"].entries()) {
      const executable = join(h.project, `emulator-${index}.exe`); writeFileSync(executable, "");
      targetConfigurations[target] = { compilerTarget: target, emulator: { type: `test-${index}`, path: executable } };
    }
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(1));
    h.pendingTests.shift()?.emit("close", 0, null);
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(1));
    await h.sendDashboard({ command: "abort" });
    await run;
    expect(h.abortMessages).toHaveLength(1);
    expect(h.abortMessages[0]).toMatchObject({ command: "abort" });
    const rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows.map((row) => row.stages.tests.text)).toEqual(["✓ Passed", "Aborted", "Skipped"]);
    expect(h.dashboardState().detail).toMatchObject({ title: "Run aborted" });
    expect(h.calls.filter((args) => args.some((part) => part.endsWith("run-project-tests.mjs")))).toHaveLength(2);
  });

  it("aborts a running preparation and does not start its tests", async () => {
    const h = harness({ deferPrepare: true });
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const executable = join(h.project, "emulator.exe"); writeFileSync(executable, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: { cpc: { compilerTarget: "cpc", emulator: { type: "test", path: executable } } } }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    await h.sendDashboard({ command: "abort" });
    await run;
    const stages = (h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>)[0].stages;
    expect(stages.basic.text).toBe("Aborted");
    expect(stages.prepare.text).toBe("Aborted");
    expect(stages.tests.text).toBe("Skipped");
    expect(h.calls.some((args) => args.some((part) => part.endsWith("run-project-tests.mjs")))).toBe(false);
  });
  it("aborts all parallel tests and reports unverified cleanup", async () => {
    const h = harness({ deferTests: true, maxParallelTests: 2, abortCleanupWarning: true });
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const targetConfigurations: Record<string, unknown> = {};
    for (const [index, target] of ["cpc", "agon", "apple2"].entries()) {
      const executable = join(h.project, `emulator-${index}.exe`); writeFileSync(executable, "");
      targetConfigurations[target] = { compilerTarget: target, emulator: { type: `test-${index}`, path: executable } };
    }
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(2));
    h.pendingTests[0].emit("message", { command: "testProgress", target: "cpc", moduleName: "combat-tests", moduleIndex: 2, moduleTotal: 5, elapsedSeconds: 65 });
    await vi.waitFor(() => expect(h.dashboardState().rows[0].stages.tests.text).toBe("2/5 ? 1:05"));
    expect(h.dashboardState().rows[0].stages.tests.detail).toContain("combat-tests");
    expect(h.dashboardState().progress).toContain("combat-tests (2/5, 1:05)");
    h.pendingTests[0].emit("message", { command: "testProgress", target: "agon", moduleName: "wrong", moduleIndex: 1, moduleTotal: 1, elapsedSeconds: 0 });
    expect(h.dashboardState().rows[0].stages.tests.text).toBe("2/5 ? 1:05");
    await h.sendDashboard({ command: "abort" });
    await run;
    expect(h.abortMessages).toHaveLength(2);
    const rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows.map((row) => row.stages.tests.text)).toEqual(["Aborted", "Aborted", "Skipped"]);
    expect(h.dashboardState().detail).toMatchObject({ title: "Run aborted; cleanup unverified" });
  });
  it("shows queued, running and completed stages throughout a full run", async () => {
    const h = harness({ deferPrepare: true, deferTests: true, maxParallelTests: 1 });
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const first = join(h.project, "first.exe"), second = join(h.project, "second.exe");
    writeFileSync(first, ""); writeFileSync(second, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: {
      first: { compilerTarget: "cpc", emulator: { type: "first", path: first } },
      second: { compilerTarget: "agon", emulator: { type: "second", path: second } }
    } }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    const stages = () => (h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>).map((row) => row.stages);
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    expect(stages()[0].basic.text).toBe("Running…");
    expect(stages()[0].prepare.text).toBe("Running…");
    expect(stages()[0].tests.text).toBe("Queued");
    expect(stages()[1].prepare.text).toBe("Queued");
    expect(stages()[1].tests.text).toBe("Queued");
    h.pendingPreparations.shift()?.emit("close", 0, null);
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    expect(stages()[0].prepare.text).toBe("✓ Passed");
    expect(stages()[1].prepare.text).toBe("Running…");
    h.pendingPreparations.shift()?.emit("close", 0, null);
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(1));
    expect(stages()[0].tests.text).toBe("Running…");
    expect(stages()[1].tests.text).toBe("Queued");
    h.pendingTests.shift()?.emit("close", 0, null);
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(1));
    expect(stages()[0].tests.text).toBe("✓ Passed");
    expect(stages()[1].tests.text).toBe("Running…");
    h.pendingTests.shift()?.emit("close", 0, null);
    await run;
    expect(stages()[1].tests.text).toBe("✓ Passed");
  });

  it("marks tests skipped after preparation fails instead of showing an earlier pass", async () => {
    const settings = { deferPrepare: false };
    const h = harness(settings);
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const executable = join(h.project, "emulator.exe"); writeFileSync(executable, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: { cpc: { compilerTarget: "cpc", emulator: { type: "cpc-test", path: executable } } } }));
    await h.handlers["metabasic.projectDashboard"]();
    await h.sendDashboard({ command: "run", name: "cpc", stage: "tests" });
    const stages = () => (h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>)[0].stages;
    expect(stages().tests.text).toBe("✓ Passed");
    settings.deferPrepare = true;
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    expect(stages().tests.text).toBe("Queued");
    h.pendingPreparations.shift()?.emit("close", 1, null);
    await run;
    expect(stages().prepare.text).toBe("✗ Failed");
    expect(stages().tests.text).toBe("Skipped");
  });
  it("marks work that was not started as skipped if the source changes", async () => {
    const h = harness({ deferPrepare: true });
    const source = join(h.project, "source", "main.mbas");
    writeFileSync(source, "test Example()\nend test\n");
    const first = join(h.project, "first.exe"), second = join(h.project, "second.exe");
    writeFileSync(first, ""); writeFileSync(second, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: {
      first: { compilerTarget: "cpc", emulator: { type: "first", path: first } },
      second: { compilerTarget: "agon", emulator: { type: "second", path: second } }
    } }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingPreparations.length).toBe(1));
    writeFileSync(source, "test Changed()\nend test\n");
    h.pendingPreparations.shift()?.emit("close", 0, null);
    await run;
    const rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.prepare.text).toBe("⚠ Stale");
    expect(rows[0].stages.tests.text).toBe("Skipped");
    expect(rows[1].stages.prepare.text).toBe("Skipped");
    expect(rows[1].stages.tests.text).toBe("Skipped");
  });
  it("keeps preparation results visible for computers sharing a compiler target", async () => {
    const h = harness();
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const first = join(h.project, "first.exe"), second = join(h.project, "second.exe");
    writeFileSync(first, ""); writeFileSync(second, "");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targetConfigurations: {
      first: { compilerTarget: "cpc", emulator: { type: "first", path: first } },
      second: { compilerTarget: "cpc", emulator: { type: "second", path: second } }
    } }));
    await h.handlers["metabasic.projectDashboard"]();
    await h.sendDashboard({ command: "all" });
    const rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows.map((row) => row.stages.prepare.text)).toEqual(["✓ Passed", "✓ Passed"]);
  });
  it.each([{ configured: undefined, expected: 4 }, { configured: 6, expected: 6 }])("uses $expected concurrent test slots when configured as $configured", async ({ configured, expected }) => {
    const h = harness({ deferTests: true, ...(configured === undefined ? {} : { maxParallelTests: configured }) });
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    const targetNames = ["agon", "cpc", "apple2", "kc85", "c64", "spectrum"];
    const tool = join(h.project, "converter.exe");
    const spectrumTool = join(h.project, "spectrum-converter.exe");
    writeFileSync(tool, ""); writeFileSync(spectrumTool, "");
    const targetConfigurations: Record<string, unknown> = {};
    for (const [index, target] of targetNames.entries()) {
      const executable = join(h.project, `emulator-${index}.exe`);
      writeFileSync(executable, "");
      targetConfigurations[target] = { compilerTarget: target, emulator: { type: `test-${index}`, path: executable } };
    }
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targets: { c64: { tools: [{ name: "petcat", path: tool }] }, spectrum: { tools: [{ name: "bas2tap", path: spectrumTool }] } }, targetConfigurations }));
    await h.handlers["metabasic.projectDashboard"]();
    const run = h.sendDashboard({ command: "all" });
    await vi.waitFor(() => expect(h.pendingTests.length).toBe(expected));
    for (const child of h.pendingTests.splice(0)) child.emit("close", 0, null);
    if (expected < 6) {
      await vi.waitFor(() => expect(h.pendingTests.length).toBe(6 - expected));
      for (const child of h.pendingTests.splice(0)) child.emit("close", 0, null);
    }
    await run;
  });
  it("runs dashboard stages for configured computers and marks changed inputs stale", async () => {
    const h = harness();
    const executable = join(h.project, "emulator.exe");
    const converter = join(h.project, "petcat.exe");
    writeFileSync(executable, ""); writeFileSync(converter, "");
    writeFileSync(join(h.project, "source", "main.mbas"), "test Example()\nend test\n");
    writeFileSync(join(h.project, "metabasic-tools.json"), JSON.stringify({ targets: { c64: { tools: [{ name: "petcat", path: converter }] } }, targetConfigurations: { c64: { compilerTarget: "c64", emulator: { type: "vice", path: executable } } } }));
    await h.handlers["metabasic.projectDashboard"]();
    await h.sendDashboard({ command: "run", name: "c64", stage: "prepare" });
    expect(h.calls.at(-1)?.some((part) => part.endsWith("build-target.mjs"))).toBe(true);
    expect(h.calls.at(-1)).not.toContain("--no-tools");
    let rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.prepare.text).toBe("✓ Passed");
    await h.sendDashboard({ command: "run", name: "c64", stage: "tests" });
    expect(h.calls.at(-1)?.some((part) => part.endsWith("run-project-tests.mjs"))).toBe(true);
    expect(h.calls.at(-1)).toContain("--target-configuration");
    await h.sendDashboard({ command: "run", name: "c64", stage: "launch" });
    expect(h.calls.at(-1)?.some((part) => part.endsWith("launch-target.mjs"))).toBe(true);
    expect(h.calls.at(-1)).toContain("c64");
    rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.launch.text).toBe("✓ Started");
    writeFileSync(join(h.project, "source", "main.mbas"), "test Changed()\nend test\n");
    await h.sendDashboard({ command: "refresh" });
    rows = h.dashboardState().rows as Array<{ stages: Record<string, { text: string }> }>;
    expect(rows[0].stages.prepare.text).toBe("⚠ Stale");
    expect(rows[0].stages.tests.text).toBe("⚠ Stale");
    const previousCalls = h.calls.length;
    await h.sendDashboard({ command: "run", name: "c64", stage: "tests" });
    expect(h.calls).toHaveLength(previousCalls + 2);
    expect(h.calls.at(-2)?.some((part) => part.endsWith("build-target.mjs"))).toBe(true);
    expect(h.calls.at(-1)?.some((part) => part.endsWith("run-project-tests.mjs"))).toBe(true);
  });
  it("creates a portable tool template and stores selected emulator paths", async () => {
    const h = harness();
    rmSync(join(h.project, "metabasic-tools.json"));
    const emulator = join(h.project, "fuse.exe");
    h.selectMany("spectrum48: emulator"); h.choosePaths(emulator);
    await h.handlers["metabasic.configureTools"]();
    const config = JSON.parse(readFileSync(join(h.globalStorage, "metabasic-tools.json"), "utf8"));
    expect(config.targetConfigurations.spectrum48.emulator.path).toBe(emulator);
    expect(config.targetConfigurations.agon.emulator.path).toBe("");
    expect(config.targetConfigurations.agon.emulator.sdcardPath).toBe("");
    expect(h.messages.at(-1)).toContain("created");
  });

  it("configures petcat for both Commodore targets with one selection", async () => {
    const h = harness();
    rmSync(join(h.project, "metabasic-tools.json"));
    const petcat = join(h.project, "petcat.exe");
    h.selectMany("C64 and VIC-20: petcat"); h.choosePaths(petcat);
    await h.handlers["metabasic.configureTools"]();
    const config = JSON.parse(readFileSync(join(h.globalStorage, "metabasic-tools.json"), "utf8"));
    expect(config.targets.c64.tools.find((tool: { name: string }) => tool.name === "petcat").path).toBe(petcat);
    expect(config.targets.vic20.tools.find((tool: { name: string }) => tool.name === "petcat").path).toBe(petcat);
  });

  it("saves the settings created by guided AppleWin setup", async () => {
    const h = harness();
    rmSync(join(h.project, "metabasic-tools.json"));
    h.selectMany("apple2: emulator"); h.choosePaths(join(h.project, "AppleWin.exe")); h.prepareApple();
    await h.handlers["metabasic.configureTools"]();
    const config = JSON.parse(readFileSync(join(h.globalStorage, "metabasic-tools.json"), "utf8"));
    expect(config.targetConfigurations.apple2.emulator.path).toBe(join(h.project, "AppleWin.exe"));
    expect(config.targetConfigurations.apple2.emulator.acceptedConfig).toBe(join(h.globalStorage, "applewin", "setup", "applewin.ini"));
  });

  it("updates only selected paths and cancels without writing", async () => {
    const h = harness();
    const configPath = join(h.project, "metabasic-tools.json");
    const previous = readFileSync(configPath, "utf8");
    h.selectMany("spectrum128: emulator", "firstAtari: emulator");
    h.choosePaths(join(h.project, "fuse.exe"), undefined);
    await h.handlers["metabasic.configureTools"]();
    expect(readFileSync(configPath, "utf8")).toBe(previous);
    h.selectMany("spectrum128: emulator"); h.choosePaths(join(h.project, "fuse.exe"));
    await h.handlers["metabasic.configureTools"]();
    const config = JSON.parse(readFileSync(configPath, "utf8"));
    expect(config.targetConfigurations.spectrum128.emulator.path).toBe(join(h.project, "fuse.exe"));
    expect(config.targetConfigurations.firstAtari.emulator.path).toBe("altirra");
  });

  it("refuses to overwrite unsaved editor changes", async () => {
    const h = harness();
    const configPath = join(h.project, "metabasic-tools.json");
    const previous = readFileSync(configPath, "utf8");
    h.vscode.workspace.textDocuments.push({ uri: { fsPath: configPath }, isDirty: true });
    await h.handlers["metabasic.configureTools"]();
    expect(readFileSync(configPath, "utf8")).toBe(previous);
    expect(h.messages.at(-1)).toContain("Save the open changes");
  });

  it("creates a template at the configured tool-config location without changing the project fallback", async () => {
    const h = harness({ toolConfig: "settings/shared-tools.json" });
    const fallback = join(h.project, "metabasic-tools.json");
    const previous = readFileSync(fallback, "utf8");
    mkdirSync(join(h.project, "settings"));
    await h.handlers["metabasic.configureTools"]();
    expect(JSON.parse(readFileSync(join(h.project, "settings", "shared-tools.json"), "utf8")).targetConfigurations.agon.emulator.path).toBe("");
    expect(readFileSync(fallback, "utf8")).toBe(previous);
  });
  it("creates projects and adds modules using the existing scaffolder", async () => {
    const h = harness();
    h.enter("new-game"); await h.handlers["metabasic.newProject"]();
    expect(h.calls[0]).toContain("new-project");
    expect(h.calls[0]).toContain(join(h.project, "new-game"));
    h.enter("combat"); await h.handlers["metabasic.newModule"]();
    expect(h.calls[1]).toContain("new-module");
    expect(h.calls[1]).toContain(h.project);
    expect(h.calls[1]).toContain("combat");
  });

  it("copies a bundled single-file example into a conventional project", async () => {
    const h = harness();
    h.select("colors"); h.enter("colors-copy");
    await h.handlers["metabasic.copyExample"]();
    expect(readFileSync(join(h.project, "colors-copy", "source", "colors.mbas"), "utf8")).toBe(readFileSync(resolve("examples/colors.mbas"), "utf8"));
    expect(JSON.parse(readFileSync(join(h.project, "colors-copy", "metabasic.json"), "utf8")).files).toEqual(["source/colors.mbas"]);
  });

  it("copies an example directly into a selected empty folder", async () => {
    const h = harness();
    const destination = join(h.project, "narf-test");
    mkdirSync(destination);
    h.select("narf2"); h.choosePaths(destination);
    await h.handlers["metabasic.copyExample"]();
    expect(readFileSync(join(destination, "source", "main.mbas"), "utf8")).toBe(readFileSync(resolve("examples/narf2/source/main.mbas"), "utf8"));
    expect(JSON.parse(readFileSync(join(destination, "metabasic.json"), "utf8")).files).toContain("source/main.mbas");
    expect(h.messages.at(-1)).toContain(`Created project from narf2 at ${destination}`);
  });

  it("refuses an existing project folder and rejects path traversal", async () => {
    const h = harness();
    mkdirSync(join(h.project, "existing"));
    writeFileSync(join(h.project, "existing", "keep.txt"), "keep");
    h.enter("existing"); await h.handlers["metabasic.newProject"]();
    expect(h.calls).toHaveLength(0);
    expect(readFileSync(join(h.project, "existing", "keep.txt"), "utf8")).toBe("keep");
    h.select("colors"); h.enter("../escape"); await h.handlers["metabasic.copyExample"]();
    expect(h.messages.at(-1)).toContain("valid folder name");
  });

  it("builds and deploys an external project using the expected tool modes", async () => {
    const h = harness();
    await h.handlers["metabasic.buildProject"]();
    h.select("agon"); await h.handlers["metabasic.buildTarget"]();
    await h.handlers["metabasic.deployProject"]();
    h.select("kc85"); await h.handlers["metabasic.deployTarget"]();
    await h.handlers["metabasic.buildTests"]();
    expect(h.calls.map((args) => basename(args[0]))).toEqual(["build-all.mjs", "build-target.mjs", "build-all.mjs", "build-target.mjs", "build-all.mjs"]);
    for (const args of h.calls) expect(args).toContain(h.project);
    for (const env of h.environments) expect(env.METABASIC_CONFIG_ROOT).toBe(h.project);
    expect(h.calls[0]).toContain("--no-tools"); expect(h.calls[1]).toContain("agon");
    expect(h.calls[2]).not.toContain("--no-tools"); expect(h.calls[3]).toContain("kc85");
    expect(h.calls[4]).toContain("--run-tests"); expect(h.calls[4]).toContain("--no-tools");
  });

  it("launches named computers and omits KC 85's unsupported restart option", async () => {
    const h = harness();
    h.select("spectrum128"); await h.handlers["metabasic.launchTarget"]();
    h.select("kc85"); await h.handlers["metabasic.launchTarget"]();
    expect(basename(h.calls[0][0])).toBe("launch-target.mjs");
    expect(h.calls[0]).toContain("spectrum128"); expect(h.calls[0]).toContain("--restart");
    expect(h.calls[1]).toContain("kc85"); expect(h.calls[1]).not.toContain("--restart");
    expect(h.messages.at(-1)).toContain("check the emulator");
  });

  it("passes supported all-target flags and respects the Atari selection for test launches", async () => {
    const h = harness({ atariEmulator: "atari800", mirrorTestOutput: true, testOutputDevice: "target-default" });
    await h.handlers["metabasic.launchProject"](); await h.handlers["metabasic.launchTests"]();
    for (const args of h.calls) {
      expect(args).not.toContain("--atari-emulator");
      expect(args).toContain("spectrum128"); expect(args).toContain("secondAtari");
      expect(args).not.toContain("firstAtari"); expect(args).toContain("kc85");
    }
    expect(basename(h.calls[0][0])).toBe("launch-all-targets.mjs");
    expect(basename(h.calls[1][0])).toBe("run-project-tests.mjs");
    expect(h.calls[1]).toContain("--run-tests"); expect(h.calls[1]).toContain("--printer-output");
    expect(h.calls[1]).not.toContain("--restart");
    expect(h.calls[1]).not.toContain("--hidden");
  });

  it("passes the optional hidden-emulators setting only to test launches", async () => {
    const h = harness({ hideTestEmulators: true });
    await h.handlers["metabasic.launchProject"]();
    await h.handlers["metabasic.launchTests"]();
    expect(h.calls[0]).not.toContain("--hidden");
    expect(h.calls[1]).toContain("--hidden");
  });

  it("launches all configured computers by default without the obsolete Atari option", async () => {
    const h = harness();
    await h.handlers["metabasic.launchProject"]();
    expect(h.calls[0]).not.toContain("--atari-emulator");
    expect(h.calls[0]).not.toContain("--target-configuration");
    expect(h.calls[0]).toContain("--restart");
  });

  it("explains a missing tool configuration when choosing a computer", async () => {
    const h = harness(); rmSync(join(h.project, "metabasic-tools.json"));
    await h.handlers["metabasic.launchTarget"]();
    expect(h.calls).toHaveLength(0);
    expect(h.messages[0]).toContain("metabasic-tools.json");
  });

  it("does not fall back to the tool installation's local configuration for a project build", async () => {
    const h = harness(); rmSync(join(h.project, "metabasic-tools.json"));
    await h.handlers["metabasic.buildProject"]();
    const args = h.calls[0];
    expect(args[args.indexOf("--config") + 1]).toBe(join(h.globalStorage, "metabasic-tools.json"));
  });

  it("reuses profile-wide tools for projects without a local override", async () => {
    const h = harness();
    rmSync(join(h.project, "metabasic-tools.json"));
    h.selectMany("spectrum48: emulator"); h.choosePaths(join(h.project, "fuse.exe"));
    await h.handlers["metabasic.configureTools"]();
    await h.handlers["metabasic.buildProject"]();
    const config = join(h.globalStorage, "metabasic-tools.json");
    expect(h.calls[0][h.calls[0].indexOf("--config") + 1]).toBe(config);
    const second = join(h.project, "another-project"); mkdirSync(second);
    h.vscode.workspace.workspaceFolders = [{ name: "another-project", uri: { fsPath: second } }];
    await h.handlers["metabasic.buildProject"]();
    expect(h.calls[1][h.calls[1].indexOf("--config") + 1]).toBe(config);
  });

  it("configures profile-wide tools without an open project", async () => {
    const h = harness();
    h.vscode.workspace.workspaceFolders = [];
    h.selectMany("spectrum48: emulator"); h.choosePaths(join(h.project, "fuse.exe"));
    await h.handlers["metabasic.configureTools"]();
    expect(JSON.parse(readFileSync(join(h.globalStorage, "metabasic-tools.json"), "utf8")).targetConfigurations.spectrum48.emulator.path).toBe(join(h.project, "fuse.exe"));
  });
});
