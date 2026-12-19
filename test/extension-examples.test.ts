import { mkdtemp, mkdir, writeFile, readFile, rm, access } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { listExamples, copyExample, projectNameError } = require("../vscode-extension/examples.js") as {
  listExamples: (root: string) => Promise<Array<{ label: string; kind: string; source: string }>>;
  copyExample: (example: { label: string; kind: string; source: string }, destination: string, toolRoot?: string, options?: { useEmptyFolder?: boolean }) => Promise<void>;
  projectNameError: (name: string) => string | undefined;
};

describe("extension example projects", () => {
  it("offers the repository's standalone, conventional and flat examples", async () => {
    const examples = await listExamples(resolve("examples"));
    expect(examples.find((example) => example.label === "colors")?.kind).toBe("source");
    expect(examples.find((example) => example.label === "eight-bits-below")?.kind).toBe("project");
    expect(examples.find((example) => example.label === "multifile")?.kind).toBe("flat");
  });

  it("copies source, tests and text resources while excluding build output and local configuration", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-copy-example-"));
    try {
      const sample = join(root, "samples", "demo");
      for (const dir of ["source", "tests", "texts/en", "build"]) await mkdir(join(sample, dir), { recursive: true });
      await writeFile(join(sample, "source", "main.mbas"), 'print "READY"\n');
      await writeFile(join(sample, "tests", "main-tests.mbas"), "test Smoke()\nend test\n");
      await writeFile(join(sample, "texts", "en", "intro.txt"), "Hello");
      await writeFile(join(sample, "build", "old.bas"), "generated");
      await writeFile(join(sample, "metabasic-tools.json"), '{"private":true}');
      await writeFile(join(sample, "AGENTS.md"), "Keep these example-specific instructions.");
      await mkdir(join(sample, ".agents", "skills", "metabasic-app"), { recursive: true });
      await writeFile(join(sample, ".agents", "skills", "metabasic-app", "SKILL.md"), "Keep this example-specific skill.");
      const [example] = await listExamples(join(root, "samples"));
      const destination = join(root, "new-demo");
      await copyExample(example, destination);
      expect(await readFile(join(destination, "source", "main.mbas"), "utf8")).toContain("READY");
      expect(await readFile(join(destination, "tests", "main-tests.mbas"), "utf8")).toContain("Smoke");
      expect(await readFile(join(destination, "AGENTS.md"), "utf8")).toBe("Keep these example-specific instructions.");
      expect(await readFile(join(destination, ".agents", "skills", "metabasic-app", "SKILL.md"), "utf8")).toBe("Keep this example-specific skill.");
      expect(await readFile(join(destination, ".metabasic", "docs", "language-reference.md"), "utf8")).toContain("Meta-BASIC language reference");
      expect(await readFile(join(destination, "texts", "en", "intro.txt"), "utf8")).toBe("Hello");
      await expect(access(join(destination, "build"))).rejects.toThrow();
      await expect(access(join(destination, "metabasic-tools.json"))).rejects.toThrow();
      await expect(copyExample(example, destination)).rejects.toThrow();
      expect(await readFile(join(destination, "source", "main.mbas"), "utf8")).toContain("READY");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("refuses to merge an example into a folder that is not empty", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-existing-example-"));
    try {
      await writeFile(join(root, "keep.txt"), "untouched");
      const example = (await listExamples(resolve("examples"))).find((entry) => entry.label === "colors")!;
      await expect(copyExample(example, root, resolve("."), { useEmptyFolder: true })).rejects.toThrow("no longer empty");
      expect(await readFile(join(root, "keep.txt"), "utf8")).toBe("untouched");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("converts the flat multi-file example into a conventional project without changing module dependencies", async () => {
    const root = await mkdtemp(join(tmpdir(), "metabasic-flat-example-"));
    try {
      const example = (await listExamples(resolve("examples"))).find((entry) => entry.label === "multifile");
      expect(example).toBeDefined();
      await copyExample(example!, join(root, "project"));
      const config = JSON.parse(await readFile(join(root, "project", "metabasic.json"), "utf8"));
      expect(config.files).toEqual(["source/main.mbas", "source/functions.mbas", "source/ui.mbas"]);
      expect(await readFile(join(root, "project", "source", "main.mbas"), "utf8")).toContain('uses "functions.mbas"');
      await access(join(root, "project", "source", "functions.mbas"));
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("rejects unsafe and reserved project names", () => {
    for (const name of ["", "..", "a/b", "a\\b", "bad:", "CON", "name.", " padded"]) expect(projectNameError(name), name).toBeTruthy();
    expect(projectNameError("my-game_1")).toBeUndefined();
  });
});
