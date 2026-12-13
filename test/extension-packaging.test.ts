import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("VS Code extension packaging", () => {
  it("includes the repository license with the extension", async () => {
    expect(await readFile(resolve("vscode-extension/LICENSE"), "utf8")).toBe(await readFile(resolve("LICENSE"), "utf8"));
  });

  it("includes shared script modules without bundling local tool configuration", async () => {
    const root = await mkdtemp(join(tmpdir(), "mbas-extension-"));
    try {
      await mkdir(join(root, "scripts", "lib"), { recursive: true });
      await mkdir(join(root, "dist"), { recursive: true });
      await mkdir(join(root, "vscode-extension"), { recursive: true });
      await mkdir(join(root, "project-template", ".agents", "skills", "metabasic-app"), { recursive: true });
      await mkdir(join(root, "docs"), { recursive: true });
      await writeFile(join(root, "LICENSE"), "License for reference documentation");
      await writeFile(join(root, "project-template", "AGENTS.md"), "Project instructions");
      await writeFile(join(root, "project-template", ".agents", "skills", "metabasic-app", "SKILL.md"), "Skill instructions");
      await writeFile(join(root, "docs", "language-reference.md"), "Language reference");
      await mkdir(join(root, "examples", "demo", "source"), { recursive: true });
      await mkdir(join(root, "examples", "demo", "build"), { recursive: true });
      await writeFile(join(root, "examples", "demo", "source", "main.mbas"), 'print "READY"\n');
      await writeFile(join(root, "examples", "demo", "build", "old.bas"), "generated");
      await writeFile(join(root, "examples", "demo", "tools.local.json"), '{"private":true}');
      await writeFile(join(root, "examples", "colors.mbas"), 'print "COLORS"\n');
      await copyFile(resolve("scripts/package-vscode-extension.mjs"), join(root, "scripts", "package-vscode-extension.mjs"));
      await writeFile(join(root, "scripts", "build-all.mjs"), 'import "./lib/build-target.mjs";\n');
      await writeFile(join(root, "scripts", "lib", "build-target.mjs"), 'export const ready = true;\n');
      await writeFile(join(root, "scripts", "tools.local.json"), '{"private":true}');
      await writeFile(join(root, "scripts", "tools.example.json"), '{"targets":{}}');
      await writeFile(join(root, "dist", "cli.js"), "export {};\n");
      execFileSync(process.execPath, [join(root, "scripts", "package-vscode-extension.mjs")]);
      expect(await readFile(join(root, "vscode-extension", "tools", "scripts", "lib", "build-target.mjs"), "utf8")).toContain("ready");
      await expect(readFile(join(root, "vscode-extension", "tools", "scripts", "tools.local.json"), "utf8")).rejects.toThrow();
      expect(JSON.parse(await readFile(join(root, "vscode-extension", "tools", "scripts", "tools.example.json"), "utf8"))).toEqual({ targets: {} });
      expect(await readFile(join(root, "vscode-extension", "tools", "examples", "demo", "source", "main.mbas"), "utf8")).toContain("READY");
      expect(await readFile(join(root, "vscode-extension", "tools", "examples", "colors.mbas"), "utf8")).toContain("COLORS");
      expect(await readFile(join(root, "vscode-extension", "tools", "project-template", ".agents", "skills", "metabasic-app", "SKILL.md"), "utf8")).toContain("Skill instructions");
      expect(await readFile(join(root, "vscode-extension", "tools", "docs", "language-reference.md"), "utf8")).toContain("Language reference");
      expect(await readFile(join(root, "vscode-extension", "tools", "LICENSE"), "utf8")).toContain("License for reference documentation");
      await expect(readFile(join(root, "vscode-extension", "tools", "examples", "demo", "build", "old.bas"), "utf8")).rejects.toThrow();
      await expect(readFile(join(root, "vscode-extension", "tools", "examples", "demo", "tools.local.json"), "utf8")).rejects.toThrow();
      execFileSync(process.execPath, [join(root, "vscode-extension", "tools", "scripts", "build-all.mjs")]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
