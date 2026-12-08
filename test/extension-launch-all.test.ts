import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("runs all configured launcher adapters without sending restart to JKCEMU", () => {
  const root = mkdtempSync(join(tmpdir(), "metabasic-launch-all-"));
  try {
    mkdirSync(join(root, "scripts", "lib"), { recursive: true });
    for (const file of ["launch-all-targets.mjs", "device-options.mjs", "target-configurations.mjs"]) copyFileSync(resolve("scripts", file), join(root, "scripts", file));
    copyFileSync(resolve("scripts/lib/launch-all-targets.mjs"), join(root, "scripts/lib/launch-all-targets.mjs"));
    const fake = `import { appendFileSync } from "node:fs";\nconst args = process.argv.slice(2);\nif (process.argv[1].includes("launch-kc85") && args.includes("--restart")) process.exit(2);\nappendFileSync("launches.jsonl", JSON.stringify({ script: process.argv[1], args }) + "\\n");\n`;
    writeFileSync(join(root, "scripts", "launch-kc85.mjs"), fake);
    writeFileSync(join(root, "scripts", "launch-spectrum.mjs"), fake);
    writeFileSync(join(root, "tools.json"), JSON.stringify({ targetConfigurations: {
      kc85: { compilerTarget: "kc85", emulator: { type: "jkcemu", path: "test.jar" } },
      spectrum48: { compilerTarget: "spectrum", emulator: { type: "fuse", path: "fuse" } }
    } }));
    execFileSync(process.execPath, ["scripts/launch-all-targets.mjs", "--project", root, "--config", "tools.json", "--skip-build", "--restart"], { cwd: root });
    const calls = readFileSync(join(root, "launches.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { script: string; args: string[] });
    expect(calls).toHaveLength(2);
    expect(calls[0].args).not.toContain("--restart");
    expect(calls[1].args).toContain("--restart");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
