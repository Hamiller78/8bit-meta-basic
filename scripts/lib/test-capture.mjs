const FIELD_NAMES = ["TESTS", "PASSED", "FAILED", "ASSERTIONS", "FAILURES", "FREE MEMORY"];

export function decodeTestCapture(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return Buffer.from(bytes).toString("latin1").replaceAll("\x9b", "\n"); }
}

export function parseTestCapture(text, expected) {
  const normalized = text.replace(/\s+/gu, "").toUpperCase();
  if (!normalized.includes("METACONTROLPROGRAM(M.C.P.)RUNFINISHED")) return { status: "incomplete", reason: "Completion banner is missing." };
  const fields = {};
  for (const name of FIELD_NAMES) {
    const match = new RegExp(`^${name}:[ \\t]*(\\d+)`, "imu").exec(text);
    if (!match) return { status: "incomplete", reason: `Missing ${name} summary.` };
    fields[name] = Number(match[1]);
  }
  if (!Number.isInteger(expected) || expected <= 0) return { status: "incomplete", reason: "No expected tests were found in the generated debug information." };
  if (fields.TESTS !== expected || fields.PASSED + fields.FAILED !== fields.TESTS) return { status: "incomplete", reason: `Summary counts do not match the ${expected} expected tests.` };
  const failedTests = [];
  const failedSection = /^FAILED TESTS:[ \t]*$/imu.exec(text);
  if (failedSection) {
    for (const line of text.slice(failedSection.index + failedSection[0].length).replace(/^\r?\n/u, "").split(/\r?\n/u)) {
      const name = line.trim();
      if (!name || name === ">" || name === "OK") break;
      failedTests.push(name);
    }
  }
  return { status: fields.FAILED || fields.FAILURES ? "failed" : "passed", summary: fields, failedTests };
}
