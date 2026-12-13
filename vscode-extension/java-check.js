const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const path = require("node:path");
const run = promisify(execFile);

// Probe the actual selected JAR: its Java requirement may change between releases.
async function checkJava({ kind, tool, javaPath, root }, execute = run) {
  const selected = tool.trim();
  if (!selected) return { ready: false, text: "Select the tool to check its Java requirement." };
  if (kind === "applewin" && /\.exe$/iu.test(selected)) return { ready: true, text: "Java is not needed for the native AppleCommander executable." };
  if (!/\.jar$/iu.test(selected)) return { ready: false, text: "Select a JAR to check Java compatibility." };
  const jar = path.isAbsolute(selected) ? selected : path.resolve(root, selected);
  let java = javaPath.trim();
  if (java && (kind === "jkcemu" || path.isAbsolute(java) || /[\\/]/u.test(java))) java = path.resolve(root, java);
  if (!java) java = kind === "jkcemu" ? "javaw" : "java";
  try {
    // JKCEMU uses javaw; resolve it first so that the console Java is from the same runtime.
    if (kind === "jkcemu" && process.platform === "win32" && !/[\\/]/u.test(java)) {
      const located = await execute("where.exe", [java.endsWith(".exe") ? java : `${java}.exe`], { windowsHide: true, timeout: 5000 });
      java = located.stdout.split(/\r?\n/u).find(Boolean)?.trim() || java;
    }
    const consoleJava = kind === "jkcemu" ? java.replace(/javaw(?=\.exe$|$)/iu, "java") : java;
    const versionResult = await execute(consoleJava, ["-version"], { windowsHide: true, timeout: 5000 });
    const version = /version\s+"([^"\r\n]+)"/iu.exec(`${versionResult.stderr}\n${versionResult.stdout}`)?.[1] ?? "unknown version";
    const result = await execute(consoleJava, ["-jar", jar, "--version"], { cwd: root, windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
    if (kind === "jkcemu" && !/JKCEMU Version\s+0\.9\.9\.1\b/u.test(result.stdout)) return { ready: false, text: `Java ${version} started the JAR, but MetaBASIC requires JKCEMU 0.9.9.1.` };
    return { ready: true, text: `Java ${version} can start the selected JAR${javaPath.trim() ? "" : " (found on PATH)"}.` };
  } catch (error) {
    const detail = `${error.stderr || ""}\n${error.stdout || ""}`;
    if (/UnsupportedClassVersionError|class file version|more recent version of the Java Runtime/iu.test(detail)) return { ready: false, text: "The selected JAR needs a newer Java runtime. Select a newer Java executable." };
    return { ready: false, text: `Could not verify Java and the selected JAR: ${(detail.trim().split(/\r?\n/u).find(Boolean) || error.message).slice(0, 220)}` };
  }
}
module.exports = { checkJava };
