import { describe, expect, it } from "vitest";
import { decodeTestCapture, parseTestCapture } from "../scripts/lib/test-capture.mjs";
import { readAvailableCapture } from "../scripts/lib/run-project-tests.mjs";

const summary = `META CONTROL PROGRAM (M.C.P.) RU\nN FINISHED\nTESTS: 1\nPASSED: 1\nFAILED: 0\nASSERTIONS: 1\nFAILURES: 0\nFREE MEMORY: 1234\n`;

describe("native test capture", () => {
  it("recognizes wrapped completion banners and complete successful summaries", () => {
    expect(parseTestCapture(summary, 1)).toMatchObject({ status: "passed", summary: { TESTS: 1, ASSERTIONS: 1 } });
  });

  it("reports failed assertions and test names", () => {
    const failed = summary.replace("PASSED: 1", "PASSED: 0").replace("FAILED: 0", "FAILED: 1").replace("FAILURES: 0", "FAILURES: 1") + "FAILED TESTS:\nSmoke\n\n";
    expect(parseTestCapture(failed, 1)).toMatchObject({ status: "failed", failedTests: ["Smoke"] });
  });

  it("does not pass incomplete, mismatched, or empty runs", () => {
    expect(parseTestCapture(summary.replace("FREE MEMORY: 1234", ""), 1).status).toBe("incomplete");
    expect(parseTestCapture(summary, 2).status).toBe("incomplete");
    expect(parseTestCapture(summary, 0).status).toBe("incomplete");
    expect(parseTestCapture(summary.replace("PASSED: 1", "PASSED:\n1"), 1).status).toBe("incomplete");
  });

  it("decodes Atari line separators", () => {
    const bytes = Buffer.from(summary.replaceAll("\n", "\x9b"), "latin1");
    expect(parseTestCapture(decodeTestCapture(bytes), 1).status).toBe("passed");
  });

  it("retries capture files that are missing or temporarily locked", async () => {
    const locked = Object.assign(new Error("locked"), { code: "EBUSY" });
    const missing = Object.assign(new Error("missing"), { code: "ENOENT" });
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    await expect(readAvailableCapture("capture", async () => { throw locked; })).resolves.toBeUndefined();
    await expect(readAvailableCapture("capture", async () => { throw missing; })).resolves.toBeUndefined();
    await expect(readAvailableCapture("capture", async () => Buffer.from("ready"))).resolves.toEqual(Buffer.from("ready"));
    await expect(readAvailableCapture("capture", async () => { throw denied; })).rejects.toThrow("denied");
  });
});
