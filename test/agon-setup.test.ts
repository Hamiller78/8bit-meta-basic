import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("uses the emulator folder by default and checks the SD card's BASIC interpreter", async () => {
  const { resolveAgonRuntime } = await import("../scripts/lib/launch-agon.mjs");
  const root = await mkdtemp(join(tmpdir(), "metabasic-agon-setup-"));
  try {
    await mkdir(join(root, "emulator"));
    await mkdir(join(root, "card", "bin"), { recursive: true });
    await writeFile(join(root, "emulator", "agon.exe"), "");
    const emulator = { path: "emulator/agon.exe", sdcardPath: "card" };
    await expect(resolveAgonRuntime(root, emulator, "agon", "tools.json")).rejects.toThrow(/BBC BASIC for Agon not found.*bbcbasic24\.bin/);
    await writeFile(join(root, "card", "bin", "bbcbasic24.bin"), "");
    expect((await resolveAgonRuntime(root, emulator, "agon", "tools.json")).workingDirectory).toBe(join(root, "emulator"));
    expect((await resolveAgonRuntime(root, { ...emulator, workingDirectory: "custom" }, "agon", "tools.json")).workingDirectory).toBe(join(root, "custom"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
