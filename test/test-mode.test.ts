import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileBuildConfiguration } from "../src/build-configuration.js";
import { compileSource } from "../src/compiler.js";

describe("Meta-BASIC test mode", () => {
  it("shares result reporting and preserves user variables named like a potential index", () => {
    const source = ["MBTINDEX=17", "test First()", "assert_eq 17, MBTINDEX", "end test", "test Second()", "assert_eq 17, MBTINDEX", "end test"].join("\n");
    for (const testPrinterOutput of [false, true]) {
      const output = compileSource(source, { filename: "runner.mbas", target: "spectrum", readability: 0, testMode: true, testPrinterOutput });
      expect(count(output, '"PASSED"')).toBe(1);
      expect(count(output, '"FAILED"')).toBe(1);
      expect(output).not.toContain("MBTINDEX1");
      expect(output).toContain("MBTINDEX=17");
      expect(output).toContain('"RUNNING First..."');
      expect(output).toContain('"RUNNING Second..."');
      expect(output).toContain('"First"');
      expect(output).toContain('"Second"');
    }
  });
  it("retains top-level DATA for tests that READ through helper functions", () => {
    const output = compileSource(
      [
        "data 10, \"TEN\"",
        "function LoadData()",
        "restore",
        "read DataCode, DataText$",
        "return DataCode",
        "end function",
        "test DataIsAvailable()",
        "assert_eq 10, LoadData()",
        "end test"
      ].join("\n"),
      { filename: "data.mbas", target: "c64", testMode: true }
    );

    expect(output).toContain('DATA 10,"TEN"');
    expect(output.indexOf('DATA 10,"TEN"')).toBeGreaterThan(output.indexOf("READ"));
  });

  it("discovers one TEST and emits a generated runner instead of normal startup", () => {
    const output = compileSource('print "MAIN"\ntest Smoke()\nassert_true 1\nend test\n', {
      filename: "one-test.mbas",
      target: "spectrum",
      readability: 0,
      testMode: true
    });

    expect(output).toContain("GO SUB");
    expect(output).toContain('PRINT "RUNNING Smoke...";');
    expect(output).toContain('PRINT "PASSED"');
    expect(output).toContain('PRINT "TESTS: ";MBTESTS');
    expect(output).toContain('PRINT "ASSERTIONS: ";MBASSERT');
    expect(output).not.toContain('PRINT "MAIN"');
  });

  it("runs module-style global initializers before the generated test runner", () => {
    const output = compileSource(
      [
        "bonus = 10",
        "function addBonus(score)",
        "return score + bonus",
        "end function",
        "test UsesModuleInitializer()",
        "assert_eq 15, addBonus(5)",
        "end test"
      ].join("\n"),
      { filename: "module-init-tests.mbas", target: "spectrum", testMode: true, readability: 0 }
    );

    expect(output.indexOf("LET BONUS=10")).toBeLessThan(output.indexOf('PRINT "META CONTROL PROGRAM'));
    expect(output).toContain("LET MBF1R=MBF1P1 + BONUS");
  });

  it("uses test-set runtime values for jiffies and keyboard helpers", () => {
    const output = compileSource(
      [
        "test FakeRuntime()",
        "set_jiffies(123)",
        "set_key_code(65)",
        "set_key_pressed(1)",
        "assert_eq 123, jiffies()",
        "assert_eq 65, key_code()",
        "assert_true key_pressed()",
        "set_key_pressed(0)",
        "assert_false key_pressed()",
        "end test"
      ].join("\n"),
      { filename: "fake-runtime.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).toContain("LET MBTJIF=123");
    expect(output).toContain("LET MBTKC=65");
    expect(output).toContain("LET MBTKP=1");
    expect(output).toContain("LET MBTKP=0");
    expect(output).toContain("LET MBAVAC=MBTJIF");
    expect(output).toContain("LET MBAVAC=MBTKC");
    expect(output).toContain("LET MBAB=MBTKP");
    expect(output).not.toContain("PEEK 23672");
    expect(output).not.toContain("INKEY$");
  });

  it("resets test-set runtime values before each test", () => {
    const output = compileSource(
      [
        "test First()",
        "set_jiffies(321)",
        "assert_eq 321, jiffies()",
        "end test",
        "test Second()",
        "assert_eq 0, jiffies()",
        "assert_eq 0, key_code()",
        "assert_false key_pressed()",
        "end test"
      ].join("\n"),
      { filename: "fake-runtime-reset.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "LET MBTJIF=0")).toBeGreaterThanOrEqual(2);
    expect(count(output, "LET MBTKC=0")).toBeGreaterThanOrEqual(2);
    expect(count(output, "LET MBTKP=0")).toBeGreaterThanOrEqual(2);
  });

  it("rejects test runtime setters outside TEST blocks", () => {
    expect(() =>
      compileSource("set_jiffies(1)\n", {
        filename: "fake-runtime-top-level.mbas",
        target: "spectrum",
        testMode: true
      })
    ).toThrow("SET_JIFFIES can only be used inside a TEST when test mode is enabled.");

    expect(() =>
      compileSource("test Bad()\nset_key_code(\"A\")\nend test\n", {
        filename: "fake-runtime-type.mbas",
        target: "spectrum",
        testMode: true
      })
    ).toThrow("SET_KEY_CODE expects a numeric argument.");

    expect(() =>
      compileSource("test Bad()\nset_key_pressed()\nend test\n", {
        filename: "fake-runtime-arity.mbas",
        target: "spectrum",
        testMode: true
      })
    ).toThrow("SET_KEY_PRESSED expects exactly one argument.");

    expect(() =>
      compileSource("test Bad()\nkey_pressed(1)\nend test\n", {
        filename: "fake-runtime-confusing-alias.mbas",
        target: "spectrum",
        testMode: true
      })
    ).toThrow("Standalone calls are supported only for user-defined FUNCTIONs.");
  });

  it("prints M.C.P. runner banners, marks failure with a red final border, and lists failed tests in the summary", () => {
    const output = compileSource(
      ["test Good()", "assert_true 1", "end test", "test Bad()", "assert_true 0", "end test"].join("\n"),
      { filename: "mcp.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).toContain('PRINT "META CONTROL PROGRAM (M.C.P.) RUN STARTED"');
    expect(output).toContain('PRINT "META CONTROL PROGRAM (M.C.P.) RUN FINISHED"');
    expect(output).toContain('PRINT "RUNNING Good...";');
    expect(output).toContain('PRINT "RUNNING Bad...";');
    expect(output).toContain('PRINT "PASSED"');
    expect(output).toContain('PRINT "FAILED"');
    expect(output).toContain("BORDER 2");
    expect(output).not.toContain("PAPER 2");
    expect(output).toContain('PRINT "FAILED TESTS:"');
    expect(output).toContain("DIM M(2)");
    expect(output).toContain("IF M(1) = 0 THEN GO TO");
    expect(output).toContain("IF M(2) = 0 THEN GO TO");
    expect(output).toContain('PRINT "Bad"');
  });

  it("discovers multiple TESTs in deterministic source order", () => {
    const output = compileSource(
      ["test First()", "assert_true 1", "end test", "test Second()", "assert_true 1", "end test"].join("\n"),
      { filename: "order.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "GO SUB")).toBeGreaterThanOrEqual(2);
    expect(output.indexOf("RUNNING First")).toBeLessThan(output.indexOf("RUNNING Second"));
  });

  it("supports LOCAL variables and normal FUNCTION calls inside TEST", () => {
    const output = compileSource(
      [
        "function Add(Left, Right)",
        "return Left + Right",
        "end function",
        "test AdditionWorks()",
        "local Result",
        "Result = Add(2, 3)",
        "assert_eq 5, Result",
        "end test"
      ].join("\n"),
      { filename: "locals.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).toContain("LET MBF1P1=2");
    expect(output).toContain("LET MBF1P2=3");
    expect(output).toContain("LET MBTEST1L1=MBF1R");
    expect(output).toContain("LET MBF1R=MBF1P1 + MBF1P2");
  });

  it("resets explicit GLOBALS assignments before each TEST", () => {
    const output = compileSource(
      [
        "globals",
        "Counter = 0",
        'Status$ = "READY"',
        "end globals",
        "test First()",
        "Counter = Counter + 1",
        'Status$ = "CHANGED"',
        "assert_eq 1, Counter",
        'assert_eq "CHANGED", Status$',
        "end test",
        "test Second()",
        "assert_eq 0, Counter",
        'assert_eq "READY", Status$',
        "end test"
      ].join("\n"),
      { filename: "globals.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "LET COUNTER=0")).toBe(2);
    expect(count(output, 'LET A$="READY"')).toBe(2);
    expect(output.indexOf("LET COUNTER=0")).toBeLessThan(output.indexOf('PRINT "RUNNING First...";'));
    expect(output.lastIndexOf("LET COUNTER=0")).toBeLessThan(output.indexOf('PRINT "RUNNING Second...";'));
  });

  it("generates independent labels for an inline function used in GLOBALS before multiple tests", () => {
    const source = [
      "inline function Fixture(Value)",
      "local Result", "if Value then", "Result = 11", "else", "Result = 22", "end if", "return Result", "end function",
      "globals", "Counter = Fixture(1)", "end globals",
      "test First()", "assert_eq 11, Counter", "end test",
      "test Second()", "assert_eq 11, Counter", "end test"
    ].join("\n");
    expect(() => compileSource(source, { filename: "fixture-labels.mbas", target: "spectrum", readability: 0, testMode: true })).not.toThrow();
  });

  it("rejects GLOBALS blocks in normal builds and non-assignment GLOBALS contents", () => {
    expect(() => compileSource("globals\nScore = 0\nend globals\n", { filename: "normal-globals.mbas", target: "spectrum" })).toThrow(
      "GLOBALS blocks are only valid when testMode is enabled"
    );
    expect(() => compileSource('globals\nprint "NOPE"\nend globals\n', { filename: "bad-globals.mbas", target: "spectrum", testMode: true })).toThrow(
      "GLOBALS blocks currently support only assignments"
    );
  });

  it("lowers ASSERT_TRUE and ASSERT_FALSE success and failure without aborting later assertions", () => {
    const output = compileSource(
      ["test Booleans()", "assert_true 1", "assert_true 0", "assert_false 0", "assert_false 1", "assert_true 1", "end test"].join("\n"),
      { filename: "bools.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(2);
    expect(output).not.toContain("FAIL Booleans");
    expect(output.trimEnd().endsWith("RETURN")).toBe(true);
  });

  it("lowers ASSERT_EQ and ASSERT_NE success and failure without inline diagnostic output", () => {
    const output = compileSource(
      ["test Comparisons()", "assert_eq 5, 5", "assert_eq 5, 4", "assert_ne 5, 4", "assert_ne 5, 5", "end test"].join("\n"),
      { filename: "cmp.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(2);
    expect(output).not.toContain("FAIL Comparisons");
    expect(output).not.toContain('PRINT "EXPECTED: ";');
  });

  it("captures logical PRINT output for ASSERT_PRINT, including multiple output assertions", () => {
    const output = compileSource(
      ['test Output()', 'print "A"; "B"', 'assert_print "AB"', 'print "CONNECTED"', 'assert_print "CONNECTED"', 'assert_print "WRONG"', "end test"].join("\n"),
      { filename: "print.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).not.toContain('PRINT "A";"B"');
    expect(output).not.toContain('PRINT "CONNECTED"');
    expect(output).not.toContain("FAIL Output");
    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(1);
  });

  it("captures logical PRINT_AT output for ASSERT_PRINTAT", () => {
    const output = compileSource(
      ['test PositionedOutput()', 'print_at 2, 3, "HI"', 'assert_printat 2, 3, "HI"', 'assert_printat 2, 4, "NO"', "end test"].join("\n"),
      { filename: "printat.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).not.toContain('PRINT AT 1,2;"HI"');
    expect(output).toContain("LET MBTPROW=2");
    expect(output).toContain("LET MBTPCOL=3");
    expect(output).not.toContain("FAIL PositionedOutput");
    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(1);
  });

  it("can capture test output while also writing it to the real screen", () => {
    const output = compileSource(
      ['test ScreenOutput()', 'print_at 2, 3, "HI"', 'assert_printat 2, 3, "HI"', "end test"].join("\n"),
      { filename: "screen-output.mbas", target: "spectrum", readability: 0, testMode: true, testScreenOutput: true }
    );

    expect(output).toContain("LET MBTPROW=2");
    expect(output).toContain("LET MBTPCOL=3");
    expect(output).toContain('PRINT AT 1,2;"HI"');
    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(1);
  });

  it("tracks portable colour commands for colour assertions", () => {
    const output = compileSource(
      [
        "test Colours()",
        "screen_border_color BLUE",
        "screen_background_color BLACK",
        "screen_text_color WHITE",
        "cell_text_color YELLOW",
        "cell_background_color RED",
        "assert_screen_border_color BLUE",
        "assert_screen_background_color BLACK",
        "assert_screen_text_color WHITE",
        "assert_cell_text_color YELLOW",
        "assert_cell_background_color RED",
        "assert_screen_border_color RED",
        "end test"
      ].join("\n"),
      { filename: "colours.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).toContain("LET MBTCB=1");
    expect(output).toContain("LET MBTCG=0");
    expect(output).toContain("LET MBTCT=7");
    expect(output).toContain("LET MBTCC=6");
    expect(output).toContain("LET MBTCD=2");
    expect(output).not.toContain("BORDER 1");
    expect(output).not.toContain("PAPER 0");
    expect(output).not.toContain("INK 7");
    expect(output).not.toContain("FAIL Colours");
    expect(count(output, "LET MBASSERT=MBASSERT + 1")).toBe(1);
  });

  it("captures CLS colour as screen background colour in test mode", () => {
    const output = compileSource("test ClearColour()\ncls BLUE\nassert_screen_background_color BLUE\nend test\n", {
      filename: "cls-colour.mbas",
      target: "spectrum",
      readability: 0,
      testMode: true
    });

    expect(output).toContain("LET MBTCG=1");
    expect(output).not.toContain("PAPER 1");
    expect(output).not.toContain("CLS");
  });

  it("keeps function unit tests concise with direct return assertions", () => {
    const output = compileSource(
      ["function Double(Value)", "return Value * 2", "end function", "test DoubleWorks()", "assert_eq 8, Double(4)", "end test"].join("\n"),
      { filename: "function-unit.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(output).toContain("LET MBF1P1=4");
    expect(output).toContain("LET MBF1R=MBF1P1 * 2");
    expect(output).not.toContain("FAIL DoubleWorks");
  });

  it("does not let a failed test prevent later tests from running", () => {
    const output = compileSource(
      ["test Fails()", "assert_true 0", "end test", "test StillRuns()", "assert_true 1", "end test"].join("\n"),
      { filename: "later.mbas", target: "spectrum", readability: 0, testMode: true }
    );

    expect(count(output, "GO SUB")).toBeGreaterThanOrEqual(2);
    expect(output).toContain("LET MBTFAIL=MBTFAIL + 1");
    expect(output).toContain("LET MBTPASS=MBTPASS + 1");
  });

  it("emits final summary counters and no test runtime in normal builds", () => {
    const testOutput = compileSource("test Counts()\nassert_true 1\nassert_false 0\nend test\n", {
      filename: "counts.mbas",
      target: "spectrum",
      readability: 0,
      testMode: true
    });

    expect(testOutput).toContain('PRINT "TESTS: ";MBTESTS');
    expect(testOutput).toContain('PRINT "PASSED: ";MBTPASS');
    expect(testOutput).toContain('PRINT "FAILED: ";MBTFAIL');
    expect(testOutput).toContain('PRINT "ASSERTIONS: ";MBASSERT');
    expect(testOutput).toContain('PRINT "FAILURES: ";MBFAIL');
    expect(testOutput).toContain('PRINT "FREE MEMORY: ";(65536 - USR 7962)');
    expect(count(testOutput, "LET MBASSERT=MBASSERT + 1")).toBe(2);

    const normalOutput = compileSource('print "OK"\n', { filename: "normal.mbas", target: "spectrum", readability: 0 });
    expect(normalOutput).not.toContain("MBASSERT");
    expect(normalOutput).not.toContain("MBTESTS");
  });

  it("rejects test-only constructs in normal builds", () => {
    expect(() => compileSource("test Hidden()\nassert_true 1\nend test\n", { filename: "normal-test.mbas", target: "spectrum" })).toThrow(
      "TEST blocks are only valid when testMode is enabled"
    );
    expect(() => compileSource("assert_true 1\n", { filename: "normal-assert.mbas", target: "spectrum" })).toThrow(
      "ASSERT_TRUE can only be used inside a TEST when testMode is enabled"
    );
    expect(() => compileSource('assert_printat 0, 0, "X"\n', { filename: "normal-printat.mbas", target: "spectrum" })).toThrow(
      "ASSERT_PRINTAT can only be used inside a TEST when testMode is enabled"
    );
    expect(() => compileSource("assert_screen_text_color WHITE\n", { filename: "normal-colour.mbas", target: "spectrum" })).toThrow(
      "ASSERT_SCREEN_TEXT_COLOR can only be used inside a TEST when testMode is enabled"
    );
  });

  it("discovers tests distributed across multiple source files", async () => {
    await withTempProject(async (dir) => {
      await writeFile(join(dir, "first.mbas"), "test First()\nassert_true 1\nend test\n", "utf8");
      await writeFile(join(dir, "second.mbas"), "test Second()\nassert_true 1\nend test\n", "utf8");

      const output = await compileBuildConfiguration(
        { files: ["first.mbas", "second.mbas"], testMode: true },
        { baseDir: dir, target: "spectrum", readability: 0 }
      );

      expect(output).toContain("RUNNING First");
      expect(output).toContain("RUNNING Second");
      expect(count(output, "GO SUB")).toBeGreaterThanOrEqual(2);
    });
  });
});

function count(source: string, needle: string): number {
  return source.split(needle).length - 1;
}

async function withTempProject(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "mbas-test-mode-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
