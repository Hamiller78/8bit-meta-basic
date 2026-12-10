import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadToolConfiguration } from "../target-configurations.mjs";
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
  const options = { project: undefined, profile: "release", outDir: "build", config: "scripts/tools.local.json", timeout: 180, targets: [], testOutputDevice: undefined };
  const valued = { "--project": "project", "--profile": "profile", "--out-dir": "outDir", "--config": "config", "--timeout": "timeout", "--test-output-device": "testOutputDevice" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--target-configuration") { if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`Missing value for ${arg}.`); options.targets.push(argv[++index]); }
    else if (Object.hasOwn(valued, arg)) { if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`Missing value for ${arg}.`); options[valued[arg]] = argv[++index]; }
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
    const safeName = name.replace(/[^A-Za-z0-9._-]/gu, "_") || "computer";
    const outputDir = join(runRoot, `${String(index + 1).padStart(2, "0")}-${safeName}`);
    await mkdir(outputDir, { recursive: true });
    console.log(`\n--- ${name}: running native tests ---`);
    let result;
    try { result = await runOne({ cwd, name, target, outputDir, options }, hooks); }
    catch (error) { result = { status: "incomplete", reason: error instanceof Error ? error.message : String(error) }; }
    results.push({ name, ...result });
    const label = result.status === "passed" ? "PASS" : result.status === "failed" ? "FAIL" : "UNVERIFIED";
    console.log(`${label} ${name}: ${result.summary ? `${result.summary.PASSED}/${result.summary.TESTS} tests, ${result.summary.ASSERTIONS} assertions, ${result.summary.FAILURES} failures` : result.reason}`);
    if (result.failedTests?.length) console.log(`  Failed tests: ${result.failedTests.join(", ")}`);
    if (result.capturePath) console.log(`  Capture: ${result.capturePath}`);
  }
  console.log("\nNative test results:");
  for (const result of results) console.log(`  ${result.name}: ${result.status.toUpperCase()}${result.reason ? ` — ${result.reason}` : ""}`);
  console.log(`Results directory: ${runRoot}`);
  return { results, runRoot };
}

async function runOne({ cwd, name, target, outputDir, options }, hooks) {
  if (options.testOutputDevice && target.emulator.type === "jkcemu") return { status: "incomplete", reason: "KC 85 tests use screen capture; select the target-default test output device." };
  if (options.testOutputDevice && target.emulator.type === "fab-agon" && options.testOutputDevice !== "shared-drive") return { status: "incomplete", reason: "Agon tests use shared-drive capture; select the target-default test output device." };
  const token = randomUUID();
  const args = [resolve(cwd, "scripts/launch-target.mjs"), name, "--project", resolve(cwd, options.project), "--profile", options.profile, "--out-dir", outputDir, "--config", resolve(cwd, options.config), "--skip-build", "--run-tests", "--printer-output"];
  if (options.testOutputDevice) args.push("--test-output-device", options.testOutputDevice);
  if (process.platform === "win32" && target.emulator.type !== "fab-agon") args.push("--hidden");
  const state = { event: undefined, closed: false, code: undefined, launchError: undefined, output: "" };
  const child = (hooks.spawn ?? spawn)(process.execPath, args, { cwd, env: { ...process.env, METABASIC_TEST_RUN_TOKEN: token }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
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
  let capture;
  let result;
  try {
    while (Date.now() < deadline) {
      if (state.event && expected === undefined) {
        try {
          const debugPath = join(outputDir, options.profile, target.compilerTarget, `${basename(resolve(cwd, options.project))}.debug.json`);
          const debug = JSON.parse(await readFile(debugPath, "utf8"));
          expected = debug.testMode && Array.isArray(debug.tests) ? debug.tests.length : 0;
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
    if (result.status === "incomplete" && Date.now() >= deadline) result.reason = `Timed out after ${options.timeout} seconds: ${result.reason}`;
    if (capture) { const capturePath = join(outputDir, "capture.txt"); await writeFile(capturePath, decodeTestCapture(capture), "utf8"); result.capturePath = capturePath; }
    if (state.launchError && result.status === "incomplete") result.reason = state.launchError;
    if (result.status === "incomplete" && state.code && !capture) result.reason = `Launcher exited with code ${state.code}. ${state.output.trim().split(/\r?\n/u).at(-1) ?? ""}`.trim();
    return result;
  } finally {
    // Managed launchers normally stop their own emulator after finishing.
    if (state.event?.managed && !state.closed) {
      const stopAt = Date.now() + 3000;
      while (!state.closed && Date.now() < stopAt) await sleep(100);
    }
    if (!state.event?.managed || !state.closed) {
      for (const pid of [state.event?.pid, state.event?.helperPid]) {
        if (Number.isSafeInteger(pid) && pid > 1) { try { (hooks.kill ?? process.kill)(pid); } catch { /* Already exited. */ } }
      }
    }
    if (!state.closed && process.platform === "win32" && child.pid && !hooks.spawn) {
      // The named launcher starts another Node process; stopping only its parent
      // could leave a build or emulator starting after a timeout.
      await new Promise((done) => {
        const stop = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        stop.once("error", done);
        stop.once("close", done);
      });
    } else if (!state.closed) child.kill();
  }
}

export async function runProjectTestsCli() {
  try {
    const report = await runProjectTests(parseTestRunArgs(process.argv.slice(2)));
    if (report.results.some((result) => result.status !== "passed")) process.exitCode = 1;
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
