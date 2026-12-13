import { constants } from "node:fs";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const toolRoot = resolve(import.meta.dirname, "../..");
const referenceNames = ["architecture.md", "language-reference.md", "programming-guide.md", "running-programs.md", "sources.md", "targets.md", "toolchain.md"];

async function writeIfMissing(path, contents) {
  await mkdir(dirname(path), { recursive: true });
  try { await writeFile(path, contents, { flag: "wx" }); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
}

async function copyTemplate(source, destination) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name), to = join(destination, entry.name);
    if (entry.isDirectory()) await copyTemplate(from, to);
    else if (entry.isFile()) {
      await mkdir(dirname(to), { recursive: true });
      try { await copyFile(from, to, constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
  }
}

// Copy snapshots from the same tool installation that created the project.
// Existing instructions and references in an example always take precedence.
export async function addProjectAgentAssets(projectPath) {
  const project = resolve(projectPath);
  await copyTemplate(join(toolRoot, "project-template"), project);
  for (const name of referenceNames) {
    const source = await readFile(join(toolRoot, "docs", name), "utf8");
    // Links to other repository resources do not exist in an application project.
    const contents = source.replace(/\]\(\.\.\/([^\s)]+)\)/gu, "](https://github.com/Hamiller78/8bit-meta-basic/blob/main/$1)");
    await writeIfMissing(join(project, ".metabasic", "docs", name), contents);
  }
  await writeIfMissing(join(project, ".metabasic", "docs", "LICENSE"), await readFile(join(toolRoot, "LICENSE"), "utf8"));
}
