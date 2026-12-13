import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const { checkJava } = require("../vscode-extension/java-check.js");

describe("Java configuration checks", () => {
  it("does not require Java for a native AppleCommander", async () => {
    const run = vi.fn();
    const result = await checkJava({ kind: "applewin", tool: "ac.exe", javaPath: "", root: process.cwd() }, run);
    expect(result.ready).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
  it("checks the selected JAR with the available Java", async () => {
    const run = vi.fn().mockResolvedValueOnce({ stderr: 'openjdk version "17.0.20"', stdout: "" }).mockResolvedValueOnce({ stdout: "AppleCommander", stderr: "" });
    const result = await checkJava({ kind: "applewin", tool: "ac.jar", javaPath: "", root: process.cwd() }, run);
    expect(result).toMatchObject({ ready: true, text: expect.stringContaining("Java 17.0.20") });
    expect(run.mock.calls[1][1]).toEqual(["-jar", expect.stringMatching(/ac\.jar$/), "--version"]);
  });
  it("does not count an incompatible Java runtime as ready", async () => {
    const run = vi.fn().mockResolvedValueOnce({ stderr: 'java version "8"', stdout: "" }).mockRejectedValueOnce({ stderr: "UnsupportedClassVersionError: newer class file version" });
    const result = await checkJava({ kind: "applewin", tool: "ac.jar", javaPath: "", root: process.cwd() }, run);
    expect(result.ready).toBe(false);
    expect(result.text).toContain("newer Java");
  });
  it("does not claim compatibility when no JAR is selected or Java is absent", async () => {
    const missing = await checkJava({ kind: "jkcemu", tool: "", javaPath: "", root: process.cwd() }, vi.fn());
    expect(missing.ready).toBe(false);
    const run = vi.fn().mockRejectedValue(new Error("not found"));
    expect((await checkJava({ kind: "jkcemu", tool: "jkcemu.jar", javaPath: "", root: process.cwd() }, run)).ready).toBe(false);
  });
});
