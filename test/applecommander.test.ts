import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

describe("AppleCommander invocation", () => {
  it("runs the native executable directly and passes BASIC through stdin", async () => {
    const { runAppleCommander } = await import("../scripts/lib/applecommander.mjs");
    const spawn = vi.fn().mockReturnValue({ status: 0, stdout: "ok", stderr: "" });
    expect(runAppleCommander("tools/ac.EXE", ["-bas", "disk.dsk", "HELLO"], { javaPath: "missing-java", input: "10 END", spawn })).toBe("ok");
    expect(spawn).toHaveBeenCalledWith(resolve("tools/ac.EXE"), ["-bas", "disk.dsk", "HELLO"], expect.objectContaining({ input: "10 END", windowsHide: true }));
  });

  it("reads tokenized BASIC as bytes without decoding it", async () => {
    const { runAppleCommander } = await import("../scripts/lib/applecommander.mjs");
    const bytes = Buffer.from([0x00, 0x80, 0xff]);
    const spawn = vi.fn().mockReturnValue({ status: 0, stdout: bytes, stderr: Buffer.alloc(0) });
    expect(runAppleCommander("tools/ac.exe", ["-g", "disk.dsk", "HELLO"], { encoding: null, spawn })).toEqual(bytes);
    expect(spawn).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.objectContaining({ encoding: null }));
  });

  it("runs legacy JARs with the configured Java and reports tool failures", async () => {
    const { runAppleCommander } = await import("../scripts/lib/applecommander.mjs");
    const spawn = vi.fn().mockReturnValue({ status: 0, stdout: "", stderr: "" });
    runAppleCommander("tools/ac.jar", ["-ls", "disk.dsk"], { javaPath: "custom-java", spawn });
    expect(spawn).toHaveBeenCalledWith("custom-java", ["-jar", resolve("tools/ac.jar"), "-ls", "disk.dsk"], expect.any(Object));
    spawn.mockReturnValue({ status: 0, stdout: "Error: bad disk", stderr: "" });
    expect(() => runAppleCommander("tools/ac.exe", [], { spawn })).toThrow("Error: bad disk");
    expect(() => runAppleCommander("tools/ac.zip", [], { spawn })).toThrow(".exe");
  });
});
