const fs = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const skippedDirectories = new Set(["build", "dist", "node_modules", ".git", ".vscode"]);
const skippedFiles = new Set(["tools.local.json", "metabasic-tools.json"]);
const includedExtensions = new Set([".mbas", ".json", ".txt", ".md"]);

function projectNameError(name) {
  if (!name || name !== name.trim() || name === "." || name === ".." || /[<>:"/\\|?*\x00-\x1f]/u.test(name) || /[. ]$/u.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) {
    return "Enter a valid folder name without path separators or reserved characters.";
  }
  return undefined;
}

async function listExamples(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const examples = [];
  for (const entry of entries) {
    const source = path.join(root, entry.name);
    if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".mbas") {
      examples.push({ label: path.basename(entry.name, path.extname(entry.name)), description: "Single-file example", source, kind: "source" });
    } else if (entry.isDirectory() && !skippedDirectories.has(entry.name.toLowerCase())) {
      const files = await fs.readdir(source, { withFileTypes: true });
      const conventional = files.some((file) => file.isDirectory() && file.name === "source");
      const flat = !conventional && files.some((file) => file.isFile() && file.name === "metabasic.json") && files.some((file) => file.isFile() && file.name.endsWith(".mbas"));
      if (conventional || flat) examples.push({ label: entry.name, description: flat ? "Multi-file example" : "Example project", source, kind: flat ? "flat" : "project" });
    }
  }
  return examples.sort((a, b) => a.label.localeCompare(b.label));
}

async function copyExample(example, destination, toolRoot = path.resolve(__dirname, ".."), { useEmptyFolder = false } = {}) {
  if (useEmptyFolder) {
    // Never merge into a folder containing existing user files.
    if ((await fs.readdir(destination)).length) throw new Error("The selected project folder is no longer empty. Choose an empty folder or create a new one.");
  } else {
    await fs.mkdir(destination);
  }
  if (example.kind === "source") {
    await fs.mkdir(path.join(destination, "source"));
    const name = path.basename(example.source);
    await fs.copyFile(example.source, path.join(destination, "source", name), require("node:fs").constants.COPYFILE_EXCL);
    await fs.writeFile(path.join(destination, "metabasic.json"), `${JSON.stringify({ files: [`source/${name}`] }, null, 2)}\n`, { flag: "wx" });
  } else {
    if (example.kind === "flat") await fs.mkdir(path.join(destination, "source"));
    await copyFiles(example.source, destination, example.kind === "flat");
  }
  const moduleUrl = pathToFileURL(path.join(toolRoot, "scripts", "lib", "project-agent-assets.mjs")).href;
  const { addProjectAgentAssets } = await import(moduleUrl);
  await addProjectAgentAssets(destination);
}

async function copyFiles(source, destination, flatRoot = false) {
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const src = path.join(source, entry.name);
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name.toLowerCase())) continue;
      const dir = path.join(destination, entry.name);
      await fs.mkdir(dir);
      await copyFiles(src, dir);
    } else if (entry.isFile() && !skippedFiles.has(entry.name.toLowerCase()) && includedExtensions.has(path.extname(entry.name).toLowerCase())) {
      if (flatRoot && entry.name === "metabasic.json") {
        const config = JSON.parse(await fs.readFile(src, "utf8"));
        if (!Array.isArray(config.files) || config.files.some((file) => typeof file !== "string" || path.basename(file) !== file || !file.toLowerCase().endsWith(".mbas"))) {
          throw new Error("This flat example has unsupported source paths in metabasic.json.");
        }
        config.files = config.files.map((file) => `source/${file}`);
        await fs.writeFile(path.join(destination, entry.name), `${JSON.stringify(config, null, 2)}\n`, { flag: "wx" });
      } else {
        const dir = flatRoot && entry.name.toLowerCase().endsWith(".mbas") ? path.join(destination, "source") : destination;
        await fs.copyFile(src, path.join(dir, entry.name), require("node:fs").constants.COPYFILE_EXCL);
      }
    }
  }
}

module.exports = { listExamples, copyExample, projectNameError };
