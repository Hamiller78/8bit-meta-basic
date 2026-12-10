const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");

// AppleWin itself must write the version after its first-run window has been
// shown; never synthesize that value on the user's behalf.
async function prepareAppleWin(executable, storageRoot, spawnProcess = spawn) {
  if (!path.isAbsolute(executable)) throw new Error("Select the AppleWin executable before starting its first-time setup.");
  await fs.access(executable);
  const root = path.join(storageRoot, "applewin");
  await fs.mkdir(root, { recursive: true });
  const directory = await fs.mkdtemp(path.join(root, "setup-"));
  const configPath = path.join(directory, "applewin.ini");
  try {
    await fs.writeFile(configPath, "[Configuration]\r\n", { encoding: "ascii", flag: "wx" });
    const child = spawnProcess(executable, ["-conf", configPath], { cwd: path.dirname(executable), stdio: "ignore", windowsHide: false });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    if (code !== 0) throw new Error(`AppleWin exited with code ${code ?? "unknown"}. Review its license and close AppleWin normally, then try again.`);
    const contents = await fs.readFile(configPath, "utf8");
    if (!/^Version=([^\r\n]+)$/mu.test(contents)) throw new Error("AppleWin did not save its first-time setup. Review its license and close AppleWin normally, then try again.");
    return configPath;
  } catch (error) {
    await fs.rm(directory, { recursive: true, force: true });
    throw error;
  }
}
module.exports = { prepareAppleWin };
