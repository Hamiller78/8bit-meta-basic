import { EventEmitter } from "node:events";
import { readFileSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";

const realRequire = createRequire(import.meta.url);
const temporary: string[] = [];
afterEach(() => { for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function harness(settings: Record<string, unknown> = {}) {
  const project = mkdtempSync(join(tmpdir(), "metabasic-editor-"));
  temporary.push(project);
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
  const vscode = {
    window: {
      activeTextEditor: undefined,
      createOutputChannel: () => output,
      showQuickPick: async (choices: Array<{ value?: string; label?: string }>) => choices.find((item) => item.value === selected || item.label === selected),
      showOpenDialog: async () => [{ fsPath: project }],
      showInputBox: async () => input,
      showErrorMessage: (value: string) => messages.push(value),
      showInformationMessage: (value: string) => messages.push(value)
    },
    workspace: {
      workspaceFolders: [{ name: "external-project", uri }],
      getWorkspaceFolder: () => undefined,
      getConfiguration: () => ({ get: (name: string, fallback: unknown) => name === "toolRoot" ? root : settings[name] ?? fallback })
    },
    commands: { registerCommand: (id: string, handler: () => Promise<void>) => { handlers[id] = handler; return { dispose() {} }; } }
  };
  const cp = { spawn: (_command: string, args: string[], options: { env: Record<string, string> }) => {
    calls.push(args);
    environments.push(options.env);
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    queueMicrotask(() => child.emit("exit", 0, null));
    return child;
  } };
  const extension = { exports: {} as { activate: (context: unknown) => void } };
  const extensionPath = resolve("vscode-extension");
  const source = readFileSync(join(extensionPath, "extension.js"), "utf8");
  runInNewContext(source, {
    require: (id: string) => id === "vscode" ? vscode : id === "node:child_process" ? cp : id === "./diagnostics" ? { createMetaBasicDiagnostics: () => ({ clearWorkspace() {}, dispose() {} }) } : id === "./examples" ? realRequire(resolve("vscode-extension/examples.js")) : realRequire(id),
    module: extension, exports: extension.exports, process, console, __dirname: extensionPath
  }, { filename: join(extensionPath, "extension.js") });
  extension.exports.activate({ extensionPath, subscriptions: [] });
  return { project, calls, environments, handlers, messages, select: (value: string) => { selected = value; }, enter: (value: string) => { input = value; } };
}

describe("VS Code command integration", () => {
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
      expect(basename(args[0])).toBe("launch-all-targets.mjs");
      expect(args).not.toContain("--atari-emulator");
      expect(args).toContain("spectrum128"); expect(args).toContain("secondAtari");
      expect(args).not.toContain("firstAtari"); expect(args).toContain("kc85");
    }
    expect(h.calls[1]).toContain("--run-tests"); expect(h.calls[1]).toContain("--printer-output");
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
    expect(args[args.indexOf("--config") + 1]).toBe(join(h.project, "metabasic-tools.json"));
  });
});
