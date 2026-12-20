import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadToolConfiguration } from "../target-configurations.mjs";
import { filterProjectTestFiles } from "./build-target.mjs";
import { decodeTestCapture, parseTestCapture } from "./test-capture.mjs";

const EVENT_PREFIX = "METABASIC_TEST_LAUNCH ";

export async function readAvailableCapture(path, read = readFile) {
  try { return await read(path); }
  catch (error) {
    if (error.code === "ENOENT" || error.code === "EBUSY") return undefined;
    throw error;
  }
}

export function parseTestRunArgs(argv) {
  const options = { project: undefined, profile: "release", outDir: "build", config: "scripts/tools.local.json", timeout: 180, targets: [], testOutputDevice: undefined, hidden: false, combined: false };
  const valued = { "--project": "project", "--profile": "profile", "--out-dir": "outDir", "--config": "config", "--timeout": "timeout", "--test-output-device": "testOutputDevice" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--target-configuration") { if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`Missing value for ${arg}.`); options.targets.push(argv[++index]); }
    else if (Object.hasOwn(valued, arg)) { if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`Missing value for ${arg}.`); options[valued[arg]] = argv[++index]; }
    else if (arg === "--hidden") options.hidden = true;
    else if (arg === "--combined") options.combined = true;
    else if (arg === "--skip-build" || arg === "--run-tests" || arg === "--printer-output") { /* Accepted for extension invocation compatibility. */ }
    else throw new Error(`Unknown option "${arg}".`);
  }
  if (!options.project) throw new Error("--project is required for native test runs.");
  options.timeout = Number(options.timeout);
  if (!Number.isFinite(options.timeout) || options.timeout <= 0) throw new Error("--timeout must be a positive number of seconds.");
  return options;
}

export async function runProjectTests(options, hooks = {}) {
  const cwd = hooks.cwd ?? process.cwd();
  const config = await loadToolConfiguration(cwd, options.config);
  const entries = Object.entries(config?.targetConfigurations ?? {}).filter(([name, value]) => value?.emulator?.path && (options.targets.length === 0 || options.targets.includes(name)));
  if (!entries.length) throw new Error(`No configured computers selected in ${options.config}.`);
  const destination = resolve(cwd, options.outDir, "test-runs");
  await mkdir(destination, { recursive: true });
  const runRoot = await mkdtemp(join(destination, "native-"));
  const results = [];
  for (const [index, [name, target]] of entries.entries()) {
    if (hooks.signal?.aborted) break;
    const safeName = name.replace(/[^A-Za-z0-9._-]/gu, "_") || "computer";
    const outputDir = join(runRoot, `${String(index + 1).padStart(2, "0")}-${safeName}`);
    await mkdir(outputDir, { recursive: true });
    console.log(`\n--- ${name}: running native tests ---`);
    let result;
    try { result = await runProjectTarget({ cwd, name, target, outputDir, options }, hooks); }
    catch (error) { result = { status: "incomplete", reason: error instanceof Error ? error.message : String(error) }; }
    results.push({ name, ...result });
    const label = result.status === "passed" ? "PASS" : result.status === "failed" ? "FAIL" : result.status === "aborted" ? "ABORTED" : "UNVERIFIED";
    console.log(`${label} ${name}: ${result.summary ? `${result.summary.PASSED}/${result.summary.TESTS} tests, ${result.summary.ASSERTIONS} assertions, ${result.summary.FAILURES} failures` : result.reason}`);
    if (result.failedTests?.length) console.log(`  Failed tests: ${result.failedTests.join(", ")}`);
    if (result.capturePath) console.log(`  Capture: ${result.capturePath}`);
  }
  console.log("\nNative test results:");
  for (const result of results) console.log(`  ${result.name}: ${result.status.toUpperCase()}${result.reason ? ` — ${result.reason}` : ""}`);
  console.log(`Results directory: ${runRoot}`);
  return { results, runRoot };
}

function testKey(filename, line, name) {
  const absolute = resolve(filename);
  return `${process.platform === "win32" ? absolute.toLowerCase() : absolute}:${line}:${name.toLowerCase()}`;
}

async function projectMbasFiles(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return entries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".mbas"))
    .map((entry) => join(directory, entry.name)).sort((a, b) => a.localeCompare(b));
}

async function runProjectTarget(context, hooks) {
  const { cwd, name, outputDir, options } = context;
  const projectRoot = resolve(cwd, options.project);
  const files = await projectMbasFiles(join(projectRoot, "tests"));
  if (options.combined || files.length < 2) return runOne({ ...context, progress: { moduleName: files.length === 1 ? basename(files[0], extname(files[0])) : "All tests", moduleIndex: 1, moduleTotal: 1 } }, hooks);
  // Use the existing module selector and ensure it covers each test file exactly once.
  const modules = [], covered = new Set();
  for (const file of files) {
    if (covered.has(file)) continue;
    const moduleName = basename(file, extname(file));
    const selected = filterProjectTestFiles(files, moduleName);
    if (selected.some((item) => covered.has(item))) return { status: "incomplete", reason: "Overlapping test module names prevent a safe split. Rename the overlapping test files." };
    for (const item of selected) covered.add(item);
    modules.push(moduleName);
  }
  if (modules.length < 2) return runOne({ ...context, progress: { moduleName: modules[0] ?? "All tests", moduleIndex: 1, moduleTotal: 1 } }, hooks);
  // Count original source definitions without compiling an oversized complete runner.
  const { parseSource } = await import(new URL("../../dist/parser.js", import.meta.url));
  const sourceFiles = await projectMbasFiles(join(projectRoot, "source"));
  const expected = new Set();
  for (const file of [...sourceFiles, ...files]) {
    const source = await readFile(file, "utf8");
    const program = parseSource(source.endsWith("\n") || source.endsWith("\r") ? source : `${source}\n`, file);
    for (const statement of program.statements) if (statement.kind === "test") expected.add(testKey(file, statement.location.line, statement.name));
  }
  if (!expected.size) return { status: "incomplete", reason: "No tests were found in the project source and test files." };
  console.log(`Running ${modules.length} test modules separately to reduce memory use. Each run includes only that module's test files; GLOBALS fixtures apply to tests in their own module.`);
  const results = [];
  for (const [index, moduleName] of modules.entries()) {
    if (hooks.signal?.aborted) return { status: "aborted", reason: "Test run aborted." };
    console.log(`\n--- ${name}: module ${moduleName} ---`);
    const moduleDir = join(outputDir, "modules", `${String(index + 1).padStart(2, "0")}-${moduleName.replace(/[^A-Za-z0-9._-]/gu, "_")}`);
    await mkdir(moduleDir, { recursive: true });
    let result;
    try { result = await runOne({ ...context, outputDir: moduleDir, moduleName, progress: { moduleName, moduleIndex: index + 1, moduleTotal: modules.length } }, hooks); }
    catch (error) { result = { status: "incomplete", reason: error instanceof Error ? error.message : String(error) }; }
    results.push({ moduleName, ...result });
    if (result.status === "aborted") return result;
    console.log(`${result.status.toUpperCase()} ${name}/${moduleName}: ${result.summary ? `${result.summary.PASSED}/${result.summary.TESTS} tests, ${result.summary.ASSERTIONS} assertions` : result.reason}`);
    if (result.capturePath) console.log(`  Capture: ${result.capturePath}`);
  }
  const incomplete = results.filter((result) => result.status === "incomplete");
  if (incomplete.length) {
    const failed = results.filter((result) => result.status === "failed").map((result) => result.moduleName);
    return { status: "incomplete", reason: `Unverified modules: ${incomplete.map((result) => `${result.moduleName} (${result.reason})`).join("; ")}${failed.length ? `; failed modules: ${failed.join(", ")}` : ""}` };
  }
  const summary = { TESTS: 0, PASSED: 0, FAILED: 0, ASSERTIONS: 0, FAILURES: 0, "FREE MEMORY": Infinity };
  const executed = new Set();
  for (const result of results) {
    for (const field of ["TESTS", "PASSED", "FAILED", "ASSERTIONS", "FAILURES"]) summary[field] += result.summary[field];
    summary["FREE MEMORY"] = Math.min(summary["FREE MEMORY"], result.summary["FREE MEMORY"]);
    for (const test of result.testDefinitions ?? []) {
      if (!test.source?.filename || !Number.isInteger(test.source.line) || typeof test.name !== "string") return { status: "incomplete", reason: `Module ${result.moduleName} has incomplete test identity information.` };
      executed.add(testKey(test.source.filename, test.source.line, test.name));
    }
  }
  const missing = [...expected].filter((key) => !executed.has(key));
  const unexpected = [...executed].filter((key) => !expected.has(key));
  if (missing.length || unexpected.length || summary.TESTS !== expected.size) return { status: "incomplete", reason: `Module runs covered ${executed.size} of ${expected.size} expected test definitions across ${summary.TESTS} executions; tests may be missing, duplicated, or shared between modules.` };
  return { status: results.some((result) => result.status === "failed") ? "failed" : "passed", summary, failedTests: results.flatMap((result) => result.failedTests ?? []) };
}

async function runOne({ cwd, name, target, outputDir, options, moduleName, progress }, hooks) {
  if (hooks.signal?.aborted) return { status: "aborted", reason: "Test run aborted." };
  if (options.testOutputDevice && target.emulator.type === "jkcemu") return { status: "incomplete", reason: "KC 85 tests use screen capture; select the target-default test output device." };
  if (options.testOutputDevice && target.emulator.type === "fab-agon" && options.testOutputDevice !== "shared-drive") return { status: "incomplete", reason: "Agon tests use shared-drive capture; select the target-default test output device." };
  const started = Date.now();
  let lastProgress = -1;
  const reportProgress = () => {
    const elapsedSeconds = Math.floor((Date.now() - started) / 1000);
    if (elapsedSeconds === lastProgress) return;
    lastProgress = elapsedSeconds;
    hooks.onProgress?.({ target: name, ...progress, elapsedSeconds });
  };
  reportProgress();
  const token = randomUUID();
  const args = [resolve(cwd, "scripts/launch-target.mjs"), name, "--project", resolve(cwd, options.project), "--profile", options.profile, "--out-dir", outputDir, "--config", resolve(cwd, options.config), "--skip-build", "--run-tests", "--printer-output"];
  if (moduleName) args.push("--module", moduleName);
  if (options.testOutputDevice) args.push("--test-output-device", options.testOutputDevice);
  if (options.hidden) args.push("--hidden");
  const state = { event: undefined, closed: false, code: undefined, launchError: undefined, output: "" };
  const child = (hooks.spawn ?? spawn)(process.execPath, args, { cwd, env: { ...process.env, METABASIC_TEST_RUN_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
  let pending = "";
  const consume = (chunk) => {
    pending += chunk;
    const lines = pending.split(/\r\n|\r|\n/u); pending = lines.pop();
    for (const line of lines) {
      if (line.startsWith(EVENT_PREFIX)) {
        try { const event = JSON.parse(line.slice(EVENT_PREFIX.length)); if (event.token === token && Number.isSafeInteger(event.pid) && event.pid > 1 && typeof event.capture === "string") state.event = event; } catch { /* Ignore malformed output. */ }
      } else if (line) { state.output = (state.output + line + "\n").slice(-12000); console.log(line); }
    }
  };
  child.stdout.on("data", (chunk) => consume(chunk.toString()));
  child.stderr.on("data", (chunk) => { const text = chunk.toString(); state.output = (state.output + text).slice(-12000); process.stderr.write(text); });
  child.once("error", (error) => { state.launchError = error.message; state.closed = true; });
  child.once("close", (code) => { if (pending) consume("\n"); state.closed = true; state.code = code; });
  const deadline = Date.now() + options.timeout * 1000;
  let expected;
  let testDefinitions;
  let capture;
  let result;
  try {
    while (Date.now() < deadline) {
      if (hooks.signal?.aborted) { result = { status: "aborted", reason: "Test run aborted." }; break; }
      reportProgress();
      if (state.event && expected === undefined) {
        try {
          const debugPath = join(outputDir, options.profile, target.compilerTarget, `${basename(resolve(cwd, options.project))}.debug.json`);
          const debug = JSON.parse(await readFile(debugPath, "utf8"));
          testDefinitions = debug.testMode && Array.isArray(debug.tests) ? debug.tests : [];
          expected = testDefinitions.length;
        } catch { expected = 0; }
        if (expected === 0) { result = { status: "incomplete", reason: "No expected tests were found in the generated debug information." }; break; }
      }
      if (state.event?.capture) {
        const available = await readAvailableCapture(state.event.capture);
        if (available) { capture = available; result = parseTestCapture(decodeTestCapture(capture), expected); }
        if (result && result.status !== "incomplete") {
          await (hooks.sleep ?? sleep)(500);
          const settled = await readAvailableCapture(state.event.capture);
          if (settled) { capture = settled; result = parseTestCapture(decodeTestCapture(capture), expected); }
          if (settled && result.status !== "incomplete") break;
        }
        if (state.event.error) {
          const errorCapture = await readAvailableCapture(state.event.error);
          const errorText = errorCapture?.toString("utf8").trim();
          if (errorText) { result = { status: "incomplete", reason: `Native runtime error: ${errorText}` }; break; }
        }
      }
      if (state.closed && (!state.event || state.event.managed || state.code)) {
        result ??= { status: "incomplete", reason: state.launchError ?? (state.code ? `Launcher exited with code ${state.code}.` : "Launcher exited before a complete capture was received.") };
        break;
      }
      await (hooks.sleep ?? sleep)(250);
    }
    result ??= { status: "incomplete", reason: `Timed out after ${options.timeout} seconds waiting for a complete capture.` };
    if (result.status === "incomplete" && Date.now() >= deadline) result.reason = `Timed out after ${options.timeout} seconds: ${result.reason} Check emulator startup and capture; an individual test module may also exceed available memory. Try a smaller module${options.profile === "release" ? "" : " or the release profile"}.`;
    if (capture) { const capturePath = join(outputDir, "capture.txt"); await writeFile(capturePath, decodeTestCapture(capture), "utf8"); result.capturePath = capturePath; }
    if (state.code && state.output.includes("Apple II program too large:")) {
      const message = state.output.split(/\r?\n/u).find((line) => line.includes("Apple II program too large:"));
      return { status: "incomplete", code: "apple2-too-large", reason: message?.replace(/^.*Apple II program too large:\s*/u, "") ?? "Apple II program exceeds DOS 3.3 BASIC memory." };
    }
    if (state.launchError && result.status === "incomplete") result.reason = state.launchError;
    if (result.status === "incomplete" && state.code && !capture) result.reason = `Launcher exited with code ${state.code}. ${state.output.trim().split(/\r?\n/u).at(-1) ?? ""}`.trim();
    if (testDefinitions) result.testDefinitions = testDefinitions;
    return result;
  } finally {
    // Managed launchers normally stop their own emulator after finishing.
    if (state.event?.managed && !state.closed && !hooks.signal?.aborted) {
      const stopAt = Date.now() + 3000;
      while (!state.closed && Date.now() < stopAt) await sleep(100);
    }
    // Let an already-starting launcher report its owned emulator before stopping
    // its process tree. This also covers cancellation during compilation.
    if (hooks.signal?.aborted && !state.event && !state.closed) {
      const reportDeadline = Date.now() + 500;
      while (!state.event && !state.closed && Date.now() < reportDeadline) await sleep(50);
    }
    if (!state.event?.managed || !state.closed) {
      for (const pid of [state.event?.pid, state.event?.helperPid]) {
        if (Number.isSafeInteger(pid) && pid > 1) {
          try { (hooks.kill ?? process.kill)(pid); }
          catch (error) { if (hooks.signal?.aborted && error?.code !== "ESRCH") console.error(`METABASIC_ABORT_CLEANUP_UNVERIFIED: Could not stop process ${pid}.`); }
        }
      }
    }
    if (!state.closed && process.platform === "win32" && child.pid && !hooks.spawn) {
      // The named launcher starts another Node process; stopping only its parent
      // could leave a build or emulator starting after a timeout.
      await new Promise((done) => {
        const stop = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        let finished = false;
        const finish = (failed) => {
          if (finished) return;
          finished = true;
          if (failed && !state.closed) {
            if (hooks.signal?.aborted) console.error("METABASIC_ABORT_CLEANUP_UNVERIFIED: Could not confirm that all launcher subprocesses stopped.");
            child.kill();
          }
          done();
        };
        stop.once("error", () => finish(true));
        stop.once("close", (code) => finish(code !== 0));
      });
    } else if (!state.closed && hooks.signal?.aborted && child.pid && !hooks.spawn && process.platform !== "win32") {
      try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill(); }
    } else if (!state.closed) child.kill();
  }
}

export async function runProjectTestsCli() {
  const controller = new AbortController();
  const onMessage = (message) => { if (message?.command === "abort") controller.abort(); };
  if (process.send) process.on("message", onMessage);
  try {
    const onProgress = (progress) => {
      if (process.connected && process.send) {
        try { process.send({ command: "testProgress", ...progress }, () => {}); } catch { /* The dashboard may have closed. */ }
      }
    };
    const report = await runProjectTests(parseTestRunArgs(process.argv.slice(2)), { signal: controller.signal, onProgress });
    if (controller.signal.aborted || report.results.some((result) => result.status !== "passed")) process.exitCode = 1;
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
  finally { if (process.send) { process.off("message", onMessage); if (process.connected) process.disconnect(); } }
}
