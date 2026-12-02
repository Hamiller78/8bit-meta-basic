import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { compileSource } from "../src/compiler.js";

const execFileAsync = promisify(execFile);

describe("Spectrum compiler", () => {
  it("groups adjacent inverted prints into one native INVERSE run", () => {
    const output = compileSource('print_invert "A"\nprint_invert_at 2, 3, "B"\nprint "C"\n', {
      filename: "invert.mbas",
      target: "spectrum",
      readability: 2
    });

    expect(output.match(/INVERSE 1/g)).toHaveLength(1);
    expect(output.match(/INVERSE 0/g)).toHaveLength(1);
    expect(output).toContain('PRINT AT 1,2;"B"');
  });

  it("renders deterministic exact output for labels, PRINT, IF/ELSE, and backward GOTO", () => {
    const source = [
      "start:",
      '  print "WARNING"',
      "  if confirmed then",
      '    print "ATTACK CONFIRMED"',
      "  else",
      '    print "AWAITING SECOND SOURCE"',
      "  end if",
      "  goto start"
    ].join("\n");

    const expected = [
      "10 REM START:",
      '20 PRINT "WARNING"',
      "30 IF CONFIRMED THEN GO TO 60",
      '40 PRINT "AWAITING SECOND SOURCE"',
      "50 GO TO 80",
      "60 REM __MB_1:",
      '70 PRINT "ATTACK CONFIRMED"',
      "80 REM __MB_2:",
      "90 GO TO 10",
      ""
    ].join("\n");

    expect(compileSource(source, { filename: "flow.mbas", target: "spectrum" })).toBe(expected);
    expect(compileSource(source, { filename: "flow.mbas", target: "spectrum" })).toBe(expected);
  });

  it("resolves forward labels", () => {
    expect(compileSource('goto done\nprint "NO"\ndone:\nprint "YES"\n', { filename: "forward.mbas", target: "spectrum" })).toBe(
      ['10 GO TO 30', '20 PRINT "NO"', "30 REM DONE:", '40 PRINT "YES"', ""].join("\n")
    );
  });

  it("renders GOSUB and RETURN with Spectrum spelling", () => {
    expect(compileSource('gosub drawHeader\nprint "DONE"\ndrawHeader:\nprint "HEADER"\nreturn\n', { filename: "sub.mbas", target: "spectrum" })).toBe(
      ['10 GO SUB 30', '20 PRINT "DONE"', "30 REM DRAWHEADER:", '40 PRINT "HEADER"', "50 RETURN", ""].join("\n")
    );
  });

  it("can omit generated label comment lines while keeping source label comment lines", () => {
    const source = [
      "start:",
      'print "WARNING"',
      "if confirmed then",
      'print "ATTACK CONFIRMED"',
      "else",
      'print "AWAITING SECOND SOURCE"',
      "end if",
      "goto start"
    ].join("\n");

    expect(compileSource(source, { filename: "flow.mbas", target: "spectrum", readability: 1 })).toBe(
      [
        "10 REM START:",
        '20 PRINT "WARNING"',
        "30 IF CONFIRMED THEN GO TO 60",
        '40 PRINT "AWAITING SECOND SOURCE"',
        "50 GO TO 70",
        '60 PRINT "ATTACK CONFIRMED"',
        "70 GO TO 10",
        ""
      ].join("\n")
    );
  });

  it("can omit all label comment lines", () => {
    const source = [
      "start:",
      'print "WARNING"',
      "if confirmed then",
      'print "ATTACK CONFIRMED"',
      "else",
      'print "AWAITING SECOND SOURCE"',
      "end if",
      "goto start"
    ].join("\n");

    expect(compileSource(source, { filename: "flow.mbas", target: "spectrum", readability: 0 })).toBe(
      [
        '10 PRINT "WARNING"',
        '20 IF CONFIRMED = 0 THEN PRINT "AWAITING SECOND SOURCE":GO TO 40',
        '30 PRINT "ATTACK CONFIRMED"',
        "40 GO TO 10",
        ""
      ].join("\n")
    );
  });

  it("renders IF without ELSE", () => {
    expect(compileSource('if ready then\nprint "READY"\nend if\n', { filename: "if.mbas", target: "spectrum" })).toBe(
      ["10 IF READY = 0 THEN GO TO 30", '20 PRINT "READY"', "30 REM __MB_1:", ""].join("\n")
    );
  });

  it("renders FOR/NEXT with single-letter Spectrum loop variables", () => {
    expect(compileSource("for counter = 1 to 3\nprint counter\nnext counter\n", { filename: "for.mbas", target: "spectrum" })).toBe(
      ["10 FOR C=1 TO 3", "20 PRINT C", "30 NEXT C", ""].join("\n")
    );
  });

  it("lowers CONTINUE FOR and EXIT FOR to the current FOR loop labels", () => {
    expect(
      compileSource(
        ["total = 0", "for index = 1 to 5", "if index = 2 then", "continue for", "end if", "if index = 4 then", "exit for", "end if", "total = total + index", "next index", "print total"].join("\n"),
        { filename: "loop-control.mbas", target: "spectrum", readability: 0 }
      )
    ).toBe(
      [
        "10 LET TOTAL=0",
        "20 FOR I=1 TO 5",
        "30 IF I = 2 THEN GO TO 60",
        "40 IF I = 4 THEN GO TO 70",
        "50 LET TOTAL=TOTAL + I",
        "60 NEXT I",
        "70 PRINT TOTAL",
        ""
      ].join("\n")
    );
  });

  it("renders nested Spectrum FOR/NEXT with STEP", () => {
    expect(
      compileSource("for row = 10 to 1 step -2\nfor column = 1 to 2\nprint row; column\nnext column\nnext row\n", {
        filename: "nested-for.mbas",
        target: "spectrum",
        readability: 0
      })
    ).toBe(["10 FOR R=10 TO 1 STEP -2", "20 FOR C=1 TO 2:PRINT R;C:NEXT C", "30 NEXT R", ""].join("\n"));
  });

  it("lowers WHILE/WEND and REPEAT/UNTIL to conditional jumps", () => {
    expect(
      compileSource(
        [
          "count = 0",
          "while count < 3",
          "print count",
          "count = count + 1",
          "wend",
          "repeat",
          "count = count - 1",
          "print count",
          "until count = 0"
        ].join("\n"),
        { filename: "loops.mbas", target: "spectrum" }
      )
    ).toBe(
      [
        "10 LET COUNT=0",
        "20 REM __MB_1:",
        "30 IF COUNT >= 3 THEN GO TO 70",
        "40 PRINT COUNT",
        "50 LET COUNT=COUNT + 1",
        "60 GO TO 20",
        "70 REM __MB_2:",
        "80 REM __MB_3:",
        "90 LET COUNT=COUNT - 1",
        "100 PRINT COUNT",
        "110 IF COUNT <> 0 THEN GO TO 80",
        "120 REM __MB_4:",
        ""
      ].join("\n")
    );
  });

  it("renders primary, unary, binary, comparison, and logical expression forms", () => {
    expect(
      compileSource(
        [
          "decimal = 1.5",
          "grouped = (a + b) * 2",
          "unary = -a + 3",
          "power = base ^ exponent * 3",
          "negativePower = -base ^ exponent",
          "if not confirmed or a <> b and c <= 10 then",
          'print "YES";',
          "end if"
        ].join("\n"),
        { filename: "forms.mbas", target: "spectrum" }
      )
    ).toBe(
      [
        "10 LET DECIMAL=1.5",
        "20 LET GROUPED=(A + B) * 2",
        "30 LET UNARY=-A + 3",
        "40 LET POWER=BASE ^ EXPONENT * 3",
        "50 LET NEGATIVEPOWER=-(BASE ^ EXPONENT)",
        "60 IF ((CONFIRMED) <> 0) AND (((A = B) OR (C > 10)) <> 0) THEN GO TO 80",
        '70 PRINT "YES";',
        "80 REM __MB_1:",
        ""
      ].join("\n")
    );
  });

  it("lowers MOD through portable INT arithmetic", () => {
    expect(compileSource("wrapped = x mod 4\nprint 10 mod 3\n", { filename: "mod.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 LET WRAPPED=(X) - INT((X) / (4)) * (4)", "20 PRINT 1", ""].join("\n")
    );
  });

  it("evaluates constants, substitutes them, and folds constant subexpressions", () => {
    expect(
      compileSource(
        [
          "const screenRows = 24",
          "const warningRow = screenRows - 2",
          "const initialCountdown = 5 * 12",
          'print "SECONDS: "; initialCountdown',
          'print "ROW: "; warningRow + 1',
          "if true and false then",
          'print "NEVER"',
          "end if"
        ].join("\n"),
        { filename: "consts.mbas", target: "spectrum" }
      )
    ).toBe(
      [
        '10 PRINT "SECONDS: ";60',
        '20 PRINT "ROW: ";23',
        ""
      ].join("\n")
    );
  });

  it("renders assignment as Spectrum LET output and PRINT with multiple items and trailing semicolon", () => {
    expect(
      compileSource('urgency = sensorCount * 2 + alertLevel\nprint "SECONDS: "; urgency;\n', {
        filename: "let-print.mbas",
        target: "spectrum"
      })
    ).toBe(["10 LET URGENCY=SENSORCOUNT * 2 + ALERTLEVEL", '20 PRINT "SECONDS: ";URGENCY;', ""].join("\n"));
  });

  it("renders printer device output through a Spectrum stream", () => {
    expect(
      compileSource('open_device TestLog, PRINTER\nprint_device TestLog; "RESULT: "; score\nclose_device TestLog\n', {
        filename: "printer.mbas",
        target: "spectrum"
      })
    ).toBe(['10 OPEN #4,"P"', '20 PRINT #4;"RESULT: ";SCORE', "30 CLOSE #4", ""].join("\n"));
  });

  it("renders RS232 device output through a Spectrum Interface 1 text channel", () => {
    expect(
      compileSource('open_device SerialLog, RS232\nprint_device SerialLog; "RESULT: "; score\nclose_device SerialLog\n', {
        filename: "rs232.mbas",
        target: "spectrum"
      })
    ).toBe(['10 OPEN #4,"t"', '20 PRINT #4;"RESULT: ";SCORE', "30 CLOSE #4", ""].join("\n"));
  });

  it("renders text printer device output through Spectrum LPRINT", () => {
    expect(
      compileSource('open_device TestLog, TEXT_PRINTER\nprint_device TestLog; "RESULT: "; score\nclose_device TestLog\n', {
        filename: "text-printer.mbas",
        target: "spectrum",
        readability: 0
      })
    ).toBe(['10 REM OPEN TEXT_PRINTER', '20 LPRINT "RESULT: ";SCORE', "30 REM CLOSE TEXT_PRINTER", ""].join("\n"));
  });

  it("mirrors the Spectrum test runner output through LPRINT when text-printer is selected", () => {
    const output = compileSource("test Smoke()\nassert_true 1\nend test\n", {
      filename: "text-printer-tests.mbas",
      target: "spectrum",
      readability: 0,
      testMode: true,
      testPrinterOutput: true,
      testOutputDevice: "text-printer"
    });

    expect(output).toContain('LET A$="META CONTROL PROGRAM (M.C.P.) RUN STARTED"');
    expect(output).toContain("LPRINT A$");
    expect(output).toContain("LPRINT A$;");
    expect(output).toContain("POKE 23692,255");
    expect(output).not.toContain("PRINT #");
  });

  it("renders SUPPRESS_SCROLL_PROMPT as a Spectrum scroll counter refresh", () => {
    expect(compileSource('suppress_scroll_prompt\nprint "OK"\n', { filename: "scroll.mbas", target: "spectrum", readability: 0 })).toBe(
      ['10 POKE 23692,255', '20 PRINT "OK"', ""].join("\n")
    );
  });

  it("renders PROGRAM_MODE as Spectrum program setup", () => {
    expect(compileSource('program_mode\nprint "OK"\n', { filename: "program-mode.mbas", target: "spectrum", readability: 0 })).toBe(
      ['10 POKE 23692,255', '20 PRINT "OK"', ""].join("\n")
    );
  });

  it("lowers STRUCT arrays to backing arrays with field access", () => {
    expect(compileSource("struct QueueItem\nRow\nText$(10)\nend struct\ndim Queue AS QueueItem(4)\nQueue(0).Row = 7\nQueue(0).Text$ = \"READY\"\nprint Queue(0).Row; Queue(0).Text$\n", { filename: "struct.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 DIM Q(4):DIM Q$(4,10):DIM M(4)", '20 LET Q(1)=7', '30 LET Q$(1,1 TO 10)="READY":LET M(1)=5', "40 PRINT Q(1);Q$(1,1 TO M(1))", ""].join("\n")
    );
  });

  it("packs numeric fields from each STRUCT array into a two-dimensional Spectrum array", () => {
    const output = compileSource(
      "struct Pair\nLeft%\nRight%\nLabel$(8)\nend struct\ndim Entries AS Pair(3)\ndim Others AS Pair(2)\ndim Scores(3)\nEntries(0).Left% = 7\nEntries(1).Right% = Entries(0).Left% + 2\nOthers(0).Right% = 5\nScores(0) = Entries(1).Right%\nprint Entries(1).Right%; Others(0).Right%; Scores(0)\n",
      { filename: "struct-packed.mbas", target: "spectrum", readability: 0 }
    );
    const lines = output.split("\n");
    const matrixDimensions = lines.filter((line) => /DIM [A-Z]\([23],2\)/u.test(line));
    expect(matrixDimensions).toHaveLength(2);
    const entriesName = /DIM ([A-Z])\(3,2\)/u.exec(output)?.[1];
    const othersName = /DIM ([A-Z])\(2,2\)/u.exec(output)?.[1];
    expect(entriesName).toBeDefined();
    expect(othersName).toBeDefined();
    expect(entriesName).not.toBe(othersName);
    expect(output).toContain(`LET ${entriesName}(1,1)=7`);
    expect(output).toContain(`LET ${entriesName}(2,2)=${entriesName}(1,1) + 2`);
    expect(output).toContain(`LET ${othersName}(1,2)=5`);
    expect(output).toContain(`${entriesName}(2,2);${othersName}(1,2)`);
    expect(output).toMatch(/DIM [A-Z]\$\(3,8\)/u);
    expect(output).toMatch(/DIM [A-Z]\(3\)/u);
  });

  it("turns ENUM members into compile-time integer constants", () => {
    expect(compileSource("enum AlertState\nIdle\nWarning = 3\nDanger\nend enum\nprint Idle; Warning; Danger\n", { filename: "enum.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 PRINT 0;3;4", ""].join("\n")
    );
  });

  it("reports invalid ENUM declarations", () => {
    expect(() => compileSource("enum Bad\nTEXT_ROWS\nend enum\n", { filename: "enum.mbas", target: "spectrum" })).toThrow(
      'Cannot redeclare environment constant "TEXT_ROWS".'
    );
    expect(() => compileSource("enum Bad\nHalf = 1.5\nend enum\n", { filename: "enum.mbas", target: "spectrum" })).toThrow(
      "ENUM values must be compile-time integer constants."
    );
    expect(() => compileSource("enum Bad\nSame\nSame\nend enum\n", { filename: "enum.mbas", target: "spectrum" })).toThrow(
      'Duplicate enum Bad member "Same".'
    );
  });

  it("lowers Spectrum printer availability checks as a best-effort open stream assumption", () => {
    expect(
      compileSource('available = device_available(PRINTER)\nprint available\n', {
        filename: "device-available.mbas",
        target: "spectrum"
      })
    ).toBe(["10 LET AVAILABLE=1", "20 PRINT AVAILABLE", ""].join("\n"));
  });

  it("rejects printing to a device handle that was never opened", () => {
    expect(() => compileSource('print_device TestLog; "RESULT"\n', { filename: "printer.mbas", target: "spectrum" })).toThrow(
      'PRINT_DEVICE uses unknown device handle "TestLog". Open it first with OPEN_DEVICE.'
    );
  });

  it("renders positioned output with Spectrum PRINT AT from source PRINT_AT", () => {
    expect(compileSource('print_at 10, 5, "WARNING";\n', { filename: "at.mbas", target: "spectrum" })).toBe(
      ['10 PRINT AT 9,4;"WARNING";', ""].join("\n")
    );
  });

  it("reports Spectrum constant coordinate ranges", () => {
    expect(() => compileSource('print_at 23, 1, "NO"\n', { filename: "range.mbas", target: "spectrum" })).toThrow(
      "Spectrum PRINT_AT row coordinate 23 is outside the supported range 1..22"
    );
    expect(() => compileSource('print_at 1, 0, "NO"\n', { filename: "range.mbas", target: "spectrum" })).toThrow(
      "Spectrum PRINT_AT column coordinate 0 is outside the supported range 1..32"
    );
  });

  it("rejects generated lines longer than the Spectrum practical editable limit", () => {
    expect(() => compileSource(`print "${"X".repeat(630)}"\n`, { filename: "long-line.mbas", target: "spectrum" })).toThrow(
      "Generated Spectrum BASIC line is 641 characters, exceeding the practical editable line limit of 640."
    );
  });

  it("uses dense line numbering when Spectrum line numbers would exceed 9999", () => {
    const source = Array.from({ length: 1000 }, (_, index) => `print "${index}"`).join("\n");
    const output = compileSource(`${source}\n`, { filename: "many.mbas", target: "spectrum" });

    expect(output.split("\n").at(-2)).toBe('1009 PRINT "999"');
  });

  it("uses Spectrum environment constants and case-insensitive lookup", () => {
    expect(
      compileSource('const row = text_rows\nprint_at row, TEXT_COLUMNS, "EDGE"\n', {
        filename: "env.mbas",
        target: "spectrum"
      })
    ).toBe(['10 PRINT AT 21,31;"EDGE"', ""].join("\n"));
  });

  it("renders Spectrum CLS and every portable background colour without border or text-colour changes", () => {
    const source = ["cls", ...portableColors.map((color) => `cls ${color}`)].join("\n");
    const output = compileSource(`${source}\n`, { filename: "colors.mbas", target: "spectrum" });

    expect(output).toBe(
      [
        "10 CLS",
        "20 PAPER 0",
        "30 CLS",
        "40 PAPER 1",
        "50 CLS",
        "60 PAPER 2",
        "70 CLS",
        "80 PAPER 3",
        "90 CLS",
        "100 PAPER 4",
        "110 CLS",
        "120 PAPER 5",
        "130 CLS",
        "140 PAPER 6",
        "150 CLS",
        "160 PAPER 7",
        "170 CLS",
        ""
      ].join("\n")
    );
    expect(output).not.toContain("BORDER");
    expect(output).not.toContain("INK");
  });

  it("renders Spectrum BORDER_COLOR for every portable colour", () => {
    const source = portableColors.map((color) => `border_color ${color}`).join("\n");

    expect(compileSource(`${source}\n`, { filename: "border.mbas", target: "spectrum" })).toBe(
      ["10 BORDER 0", "20 BORDER 1", "30 BORDER 2", "40 BORDER 3", "50 BORDER 4", "60 BORDER 5", "70 BORDER 6", "80 BORDER 7", ""].join(
        "\n"
      )
    );
  });

  it("renders Spectrum TEXT_COLOR as INK", () => {
    expect(compileSource("text_color WHITE\ntext_color YELLOW\n", { filename: "text-color.mbas", target: "spectrum" })).toBe(
      ["10 INK 7", "20 INK 6", ""].join("\n")
    );
  });

  it("renders Spectrum global and cell colour commands", () => {
    expect(
      compileSource("screen_border_color BLUE\nscreen_background_color BLACK\nscreen_text_color WHITE\ncell_text_color YELLOW\ncell_background_color BLUE\n", {
        filename: "cell-colors.mbas",
        target: "spectrum"
      })
    ).toBe(["10 BORDER 1", "20 PAPER 0", "30 INK 7", "40 INK 6", "50 PAPER 1", ""].join("\n"));
  });

  it("maps long string variable names to Spectrum single-letter string variables", () => {
    expect(compileSource('tickerText$ = "READY"\nprint tickerText$\n', { filename: "strings.mbas", target: "spectrum" })).toBe(
      ['10 LET A$="READY"', "20 PRINT A$", ""].join("\n")
    );
  });

  it("folds compile-time STRING$ and SPACE$ using target constants", () => {
    expect(
      compileSource('const borderLine$ = string$("*", TEXT_COLUMNS - 2)\nprint borderLine$\nprint space$(3)\n', {
        filename: "fill.mbas",
        target: "spectrum"
      })
    ).toBe([`10 PRINT "${"*".repeat(30)}"`, '20 PRINT "   "', ""].join("\n"));
  });

  it("renders MID$ as Spectrum string slicing", () => {
    expect(compileSource('tickerText$ = "HELLO WORLD"\nprint mid$(tickerText$, 2, 5); mid$(tickerText$, 7)\n', { filename: "mid.mbas", target: "spectrum" })).toBe(
      ['10 LET A$="HELLO WORLD"', "20 PRINT A$(2 TO 6);A$(7 TO )", ""].join("\n")
    );
  });

  it("simplifies array indexes and one-character slices inside loops", () => {
    const source = ["dim rows$(3,4)", "for i = 1 to 3", "print mid$(rows$(i - 1), i, 1)", "next i"].join("\n");
    const output = compileSource(source, { filename: "bounded-slices.mbas", target: "spectrum", readability: 2 });
    expect(output).toContain("(R$(I,1 TO M(I)))(I TO I)");
  });

  it("simplifies arithmetic for fractional or modified loop counters", () => {
    const cases = [
      ["for i = 1.5 to 3", "print mid$(rows$(i - 1), i, 1)", "next i"],
      ["for i = 1 to 3 step 0.5", "print mid$(rows$(i - 1), i, 1)", "next i"],
      ["for i = 1 to 3", "i = 1.5", "print mid$(rows$(i - 1), i, 1)", "next i"]
    ];
    for (const body of cases) {
      const output = compileSource(["dim rows$(3,4)", ...body].join("\n"), { filename: "unbounded-slices.mbas", target: "spectrum", readability: 2 });
      expect(output).toContain("(R$(I,1 TO M(I)))(I TO I)");
    }
  });

  it("simplifies arithmetic when control can jump into a loop", () => {
    const source = ["dim rows$(3,4)", "goto inside", "for i = 1 to 3", "inside:", "print mid$(rows$(i - 1), i, 1)", "next i"].join("\n");
    const output = compileSource(source, { filename: "loop-entry.mbas", target: "spectrum", readability: 2 });
    expect(output).toContain("(R$(I,1 TO M(I)))(I TO I)");
  });

  it("combines constant offsets in dynamic string-array indexes", () => {
    const source = ["dim rows$(3,4)", "print mid$(rows$((position - 1)), position, 1)", "print rows$(position - 2)"].join("\n");
    const output = compileSource(source, { filename: "dynamic-slices.mbas", target: "spectrum", readability: 2 });
    expect(output).toContain("(R$(POSITION,1 TO M(POSITION)))(POSITION TO POSITION)");
    expect(output).toContain("POSITION - 1");
    expect(output).not.toContain("POSITION - 2 + 1");
  });

  it("combines constant index offsets without changing operator grouping", () => {
    const source = ["dim values(10)", "dim flags as byte(10)", "print values(position - 2); values(position + 2); values(position - 1); values(position + 0)", "print values((position + other) - 2); values(position * 2)", "print flags(position - 2)"].join("\n");
    const output = compileSource(source, { filename: "index-offsets.mbas", target: "spectrum", readability: 2 });
    expect(output).toContain("V(POSITION - 1);V(POSITION + 3);V(POSITION);V(POSITION + 1)");
    expect(output).toContain("V((POSITION + OTHER) - 1);V(POSITION * 2 + 1)");
    expect(output).toContain("F$(POSITION - 1)");
  });

  it("renders LEN as a Spectrum string length expression", () => {
    expect(compileSource('tickerText$ = "HELLO WORLD"\ntextLength = len(tickerText$)\nprint textLength\n', { filename: "len.mbas", target: "spectrum" })).toBe(
      ['10 LET A$="HELLO WORLD"', "20 LET TEXTLENGTH=LEN A$", "30 PRINT TEXTLENGTH", ""].join("\n")
    );
  });

  it("folds LEN, LEFT$, and RIGHT$ when their arguments are literals", () => {
    expect(compileSource('print len("HELLO"); left$("ABCDE", 2); right$("ABCDE", 0)\n', { filename: "literal-slices.mbas", target: "spectrum" })).toBe(
      ['10 PRINT 5;"AB";""', ""].join("\n")
    );
  });

  it("renders CHR$ and CODE as Spectrum character conversion functions", () => {
    expect(compileSource('digit$ = chr$(48 + value)\nprint digit$; code("A"); asc("B")\n', { filename: "chars.mbas", target: "spectrum" })).toBe(
      ['10 LET A$=CHR$ (48 + VALUE)', '20 PRINT A$;CODE "A";CODE "B"', ""].join("\n")
    );
  });

  it("reads a visible screen character code with portable coordinates", () => {
    expect(compileSource("value = screen_code(3, 4)\n", { filename: "screen.mbas", target: "spectrum" })).toBe(
      ["10 LET VALUE=CODE SCREEN$ ((3 - 1),(4 - 1))", ""].join("\n")
    );
  });

  it("renders LEFT$ and RIGHT$ as Spectrum string slicing", () => {
    expect(compileSource('tickerText$ = "HELLO WORLD"\nprint left$(tickerText$, 5); right$(tickerText$, 5)\n', { filename: "sides.mbas", target: "spectrum" })).toBe(
      ['10 LET A$="HELLO WORLD"', "20 PRINT A$( TO 5);A$(LEN A$ - 4 TO )", ""].join("\n")
    );
  });

  it("keeps a computed RIGHT$ length grouped in its generated start", () => {
    const output = compileSource('text$ = "ABCDE"\nprint right$(text$, amount + 1)\n', { filename: "right-length-expression.mbas", target: "spectrum" });
    expect(output).toContain("A$(LEN A$ - (AMOUNT + 1) + 1 TO )");
  });

  it("parenthesizes Spectrum string slices of function-call results", () => {
    expect(compileSource("print right$(str$(defcon), 1)\n", { filename: "slice-function-result.mbas", target: "spectrum" })).toBe(
      ["10 PRINT (STR$ DEFCON)(LEN (STR$ DEFCON) TO )", ""].join("\n")
    );
  });

  it("renders STR$ and VAL as Spectrum conversion functions", () => {
    expect(compileSource('valueText$ = str$(score + 10)\nscore = val(valueText$)\nprint valueText$; score\n', { filename: "convert.mbas", target: "spectrum" })).toBe(
      ["10 LET A$=STR$ (SCORE + 10)", "20 LET SCORE=VAL A$", "30 PRINT A$;SCORE", ""].join("\n")
    );
  });

  it("renders numeric math functions with Spectrum spelling", () => {
    expect(compileSource("print abs(x); atn(x); cos(x); exp(x); int(x); sgn(x); sin(x); sqr(x)\n", { filename: "math.mbas", target: "spectrum" })).toBe(
      ["10 PRINT ABS X;ATN X;COS X;EXP X;INT X;SGN X;SIN X;SQR X", ""].join("\n")
    );
  });

  it("coerces integer variable assignments and renders them as numeric variables", () => {
    expect(compileSource("counter% = 3.7\nprint counter%\n", { filename: "ints.mbas", target: "spectrum" })).toBe(
      ["10 LET COUNTERI=INT (3.7)", "20 PRINT COUNTERI", ""].join("\n")
    );
  });

  it("renders zero-based numeric and integer arrays using Spectrum one-based array access", () => {
    expect(
      compileSource("dim values(3)\ndim counters%(3)\nvalues(0)=1.5\nvalues(2)=4.5\ncounters%(2)=values(2)\nprint values(0); counters%(2)\n", {
        filename: "arrays.mbas",
        target: "spectrum"
      })
    ).toBe(["10 DIM V(3)", "20 DIM C(3)", "30 LET V(1)=1.5", "40 LET V(3)=4.5", "50 LET C(3)=INT (V(3))", "60 PRINT V(1);C(3)", ""].join("\n"));
  });

  it("does not impose an artificial ten-element array limit", () => {
    expect(
      compileSource('dim values(42)\ndim counters%(42)\ndim messages$(42, 12)\nvalues(41)=1\ncounters%(41)=values(41)\nmessages$(41)="READY"\nprint values(41); counters%(41); messages$(41)\n', {
        filename: "large-arrays.mbas",
        target: "spectrum"
      })
    ).toBe(
      [
        "10 DIM V(42)",
        "20 DIM C(42)",
        "30 DIM M$(42,12)",
        "40 DIM M(42)",
        "50 LET V(42)=1",
        "60 LET C(42)=INT (V(42))",
        '70 LET M$(42,1 TO 12)="READY"',
        "80 LET M(42)=5",
        "90 PRINT V(42);C(42);M$(42,1 TO M(42))",
        ""
      ].join("\n")
    );
  });

  it("keeps Spectrum scalar names distinct from numeric array names and flattens logical chains", () => {
    const source = [
      "dim buckets(2)",
      "b = 0",
      "print buckets(b)",
      "if b = 0 or b = 1 or b = 2 then",
      'print "MATCH"',
      "end if",
      ""
    ].join("\n");

    for (const readability of [0, 2] as const) {
      const output = compileSource(source, { filename: "array-scalar-name.mbas", target: "spectrum", readability });
      expect(output).toContain("DIM B(2)");
      expect(output).not.toContain("LET B=0");
      expect(output).toMatch(/PRINT B\((?:BN|V0) \+ 1\)/u);
      if (readability === 0) {
        expect(output).toMatch(/\((?:BN|V0) = 0\) OR \((?:BN|V0) = 1\) OR \((?:BN|V0) = 2\)/u);
      } else {
        expect(output).toMatch(/\((?:BN|V0) <> 0\) AND \((?:BN|V0) <> 1\) AND \((?:BN|V0) <> 2\)/u);
      }
    }
  });

  it("renders fixed-width string arrays using Spectrum string arrays", () => {
    expect(
      compileSource('dim messages$(3, 12)\nmessages$(0)="READY"\nmessages$(2)="STANDBY"\nprint messages$(0); messages$(2)\n', {
        filename: "string-arrays.mbas",
        target: "spectrum"
      })
    ).toBe(['10 DIM M$(3,12)', "20 DIM M(3)", '30 LET M$(1,1 TO 12)="READY"', "40 LET M(1)=5", '50 LET M$(3,1 TO 12)="STANDBY"', "60 LET M(3)=7", "70 PRINT M$(1,1 TO M(1));M$(3,1 TO M(3))", ""].join("\n"));
  });

  it("renders string slicing of fixed-width string arrays as native string-array ranges", () => {
    expect(
      compileSource("dim messages$(10, 8)\nprint left$(messages$(i), 1)\nmessages$(i)=mid$(messages$(i), 2)\n", {
        filename: "string-array-slice.mbas",
        target: "spectrum"
      })
    ).toBe([
      "10 DIM M$(10,8)",
      "20 DIM M(10)",
      "30 PRINT (M$(I + 1,1 TO M(I + 1)))( TO 1)",
      "40 LET A$=(M$(I + 1,1 TO M(I + 1)))(2 TO )",
      "50 LET M$(I + 1,1 TO 8)=A$",
      "60 LET M(I + 1)=LEN A$",
      "70 IF M(I + 1) <= 8 THEN GO TO 90",
      "80 LET M(I + 1)=8",
      "90 REM __MB_KEY_1:",
      ""
    ].join("\n"));
  });

  it("evaluates a nonliteral string-array assignment once before storing it", () => {
    const source = 'dim rows$(2, 8)\nrows$(index) = left$(rows$(index), 2) + "!"\n';
    const output = compileSource(source, { filename: "string-array-evaluate-once.mbas", target: "spectrum", readability: 2 });
    expect(output).toMatch(/LET [A-Z]\$=\(R\$\(INDEX \+ 1,1 TO M\(INDEX \+ 1\)\)\)\( TO 2\) \+ "!"/u);
    expect(output).toMatch(/LET R\$\(INDEX \+ 1,1 TO 8\)=[A-Z]\$/u);
    expect(output).toMatch(/LET M\(INDEX \+ 1\)=LEN [A-Z]\$/u);
    expect(output.match(/\(R\$\(INDEX \+ 1,1 TO M\(INDEX \+ 1\)\)\)\( TO 2\)/gu)).toHaveLength(1);
  });

  it("evaluates a computed destination and volatile string value once each", () => {
    const source = 'dim rows$(2, 8)\nrows$(int(rnd() * 2)) = chr$(65 + int(rnd() * 2))\n';
    const output = compileSource(source, { filename: "volatile-string-array-write.mbas", target: "spectrum", readability: 2 });
    expect(output.match(/\bRND\b/gu)).toHaveLength(2);
    expect(output).toMatch(/LET [A-Z]\$=CHR\$ \(65 \+ INT \(RND \* 2\)\)/u);
    expect(output).toMatch(/LET R\$\(MBARRAYINDEX \+ 1,1 TO 8\)=[A-Z]\$/u);
  });

  it("keeps Spectrum scalar string variables distinct from string array names", () => {
    expect(
      compileSource('temp$=""\nother$=""\ndim messages$(2, 8)\nmessages$(0)="READY   "\ntemp$=messages$(0)\nother$=""\n', {
        filename: "string-array-conflict.mbas",
        target: "spectrum"
      })
    ).toBe(["10 DIM M$(2,8)", "20 DIM M(2)", "30 LET A$=\"\"", "40 LET B$=\"\"", '50 LET M$(1,1 TO 8)="READY   "', "60 LET M(1)=8", "70 LET A$=M$(1,1 TO M(1))", "80 LET B$=\"\"", ""].join("\n"));
  });

  it("preserves logical string-array lengths in concatenation", () => {
    const output = compileSource('dim names$(3, 8)\nnames$(0)="Pablo"\nnames$(1)="Pablo "\nnames$(2)=""\nprint len(names$(0)); names$(0)+"!"\nprint len(names$(1)); names$(1)+"!"\nprint len(names$(2)); names$(2)+"!"\n', {
      filename: "logical-string-lengths.mbas",
      target: "spectrum",
      readability: 0
    });

    expect(output).toContain("DIM N$(3,8)");
    expect(output).toContain("DIM M(3)");
    expect(output).toContain("LET M(1)=5");
    expect(output).toContain("LET M(2)=6");
    expect(output).toContain("LET M(3)=0");
    expect(output).toContain('PRINT M(1);N$(1,1 TO M(1)) + "!"');
    expect(output).toContain('PRINT M(2);N$(2,1 TO M(2)) + "!"');
    expect(output).toContain('PRINT M(3);N$(3,1 TO M(3)) + "!"');
  });

  it("evaluates computed string-array indexes once", () => {
    expect(
      compileSource('dim names$(3, 8)\nprint names$(int(rnd() * 3))\nnames$(int(rnd() * 3)) = "X"\n', {
        filename: "computed-string-array-index.mbas",
        target: "spectrum",
        readability: 0
      })
    ).toBe(
      [
        "10 DIM N$(3,8):DIM M(3)",
        "20 LET V0=INT (RND * 3)",
        "30 PRINT N$(V0 + 1,1 TO M(V0 + 1))",
        "40 LET V1=INT (RND * 3)",
        '50 LET N$(V1 + 1,1 TO 8)="X":LET M(V1 + 1)=1',
        ""
      ].join("\n")
    );
  });

  it("renders DATA, READ, and RESTORE for Spectrum", () => {
    expect(compileSource('data 10, "READY", true\nread score, status$, confirmed\nprint score; status$; confirmed\nrestore\nread score\n', { filename: "data.mbas", target: "spectrum" })).toBe(
      ["10 READ SCORE,A$,CONFIRMED", "20 PRINT SCORE;A$;CONFIRMED", "30 RESTORE", "40 READ SCORE", '50 DATA 10,"READY",1', ""].join("\n")
    );
  });

  it("renders END as Spectrum STOP", () => {
    expect(compileSource('print "FIRST"\nend\nprint "NEVER"\n', { filename: "end-print.mbas", target: "spectrum", readability: 0 })).toBe(
      ['10 PRINT "FIRST"', "20 STOP", '30 PRINT "NEVER"', ""].join("\n")
    );
  });

  it("folds PI and E environment constants", () => {
    expect(compileSource("print pi; e\n", { filename: "constants.mbas", target: "spectrum", readability: 0 })).toBe(
      [`10 PRINT ${Math.PI};${Math.E}`, ""].join("\n")
    );
  });

  it("keeps apostrophe comments out unless source comments are enabled", () => {
    expect(compileSource("' ignored\nvalue = 1 ' trailing\nprint value ' trailing print comment\n", { filename: "comments.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 LET VALUE=1", "20 PRINT VALUE", ""].join("\n")
    );
  });

  it("emits source comments as REM lines when source comments are enabled", () => {
    expect(compileSource("' heading\nvalue = 1 ' trailing\nprint value ' trailing print comment\n", { filename: "comments.mbas", target: "spectrum", readability: 2, sourceComments: true })).toBe(
      ["10 REM HEADING", "20 LET VALUE=1", "30 REM TRAILING", "40 PRINT VALUE", "50 REM TRAILING PRINT COMMENT", ""].join("\n")
    );
  });

  it("reports invalid array declarations and constant indexes", () => {
    expect(() => compileSource("dim values$(3)\n", { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      "String arrays require element count and fixed width"
    );
    expect(() => compileSource("dim values(3)\nvalues(3)=1\n", { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      'Array "values" index 3 is outside the supported range 0..2'
    );
    expect(() => compileSource("values(0)=1\n", { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      'Array "values" must be declared with DIM before use'
    );
    expect(() => compileSource("dim abs(3)\n", { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      'Cannot declare array "abs" with the same name as a built-in function'
    );
    expect(() => compileSource('dim messages$(3, 4)\nmessages$(0)="READY"\n', { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      'String array "messages$" element width is 4, but assigned string has length 5'
    );
    expect(() => compileSource('dim messages$(3, 4)\nmessages$(0)=1\n', { filename: "arrays.mbas", target: "spectrum" })).toThrow(
      "String array assignments require a string expression"
    );
  });

  it("renders JIFFIES from the Spectrum FRAMES counter", () => {
    expect(compileSource("lastTick = jiffies()\nprint JIFFIES_PER_SECOND\n", { filename: "jiffies.mbas", target: "spectrum" })).toBe(
      ["10 LET LASTTICK=(PEEK 23672 + 256 * PEEK 23673 + 65536 * PEEK 23674)", "20 PRINT 50", ""].join("\n")
    );
  });

  it("keeps Spectrum JIFFIES grouped inside binary expressions", () => {
    expect(compileSource("remaining = targetTime - jiffies()\n", { filename: "jiffies.mbas", target: "spectrum" })).toBe(
      ["10 LET REMAINING=TARGETTIME - (PEEK 23672 + 256 * PEEK 23673 + 65536 * PEEK 23674)", ""].join("\n")
    );
  });

  it("renders FREE_MEMORY through the Spectrum ROM free-memory routine", () => {
    expect(compileSource("memoryLeft = free_memory()\nprint memoryLeft\n", { filename: "memory.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 LET MEMORYLEFT=(65536 - USR 7962)", "20 PRINT MEMORYLEFT", ""].join("\n")
    );
  });

  it("renders RANDOMIZE and RND with Spectrum spelling", () => {
    expect(compileSource("randomize 123\nvalue = rnd()\nrandomize\nprint value\n", { filename: "rnd.mbas", target: "spectrum", readability: 0 })).toBe(
      ["10 RANDOMIZE 123", "20 LET VALUE=RND", "30 RANDOMIZE", "40 PRINT VALUE", ""].join("\n")
    );
  });

  it("renders non-blocking KEY_CODE and target key constants", () => {
    expect(
      compileSource("keyCode = key_code()\nprint KEY_UP; KEY_A; GAME_UP; GAME_FIRE; keyCode\n", {
        filename: "keys.mbas",
        target: "spectrum"
      })
    ).toBe(
      [
        "10 LET A$=INKEY$",
        "20 LET KEYCODE=0",
        '30 IF A$ <> "" THEN GO TO 50',
        "40 GO TO 70",
        "50 REM __MB_KEY_1:",
        "60 LET KEYCODE=CODE A$",
        "70 REM __MB_KEY_2:",
        "80 PRINT 11;97;113;32;KEYCODE",
        ""
      ].join("\n")
    );
  });

  it("renders KEY_PRESSED using Spectrum INKEY$", () => {
    expect(
      compileSource("pressed = key_pressed()\nif key_pressed() then\nprint \"KEY\"\nend if\nprint KEY_NONE\n", {
        filename: "key-pressed.mbas",
        target: "spectrum",
        readability: 0
      })
    ).toBe(["10 LET PRESSED=(INKEY$ <> \"\")", '20 IF (INKEY$ <> "") <> 0 THEN PRINT "KEY"', "30 PRINT 0", ""].join("\n"));
  });

  it("reports invalid compile-time string fill calls", () => {
    expect(() => compileSource('print string$("ab", 1)\n', { filename: "fill.mbas", target: "spectrum" })).toThrow(
      "STRING$ first argument must be a string with exactly one character"
    );
    expect(() => compileSource("print space$(256)\n", { filename: "fill.mbas", target: "spectrum" })).toThrow(
      "SPACE$ result length must not exceed 255 characters"
    );
  });

  it("reports invalid MID$ calls", () => {
    expect(() => compileSource('print mid$("ABC")\n', { filename: "mid.mbas", target: "spectrum" })).toThrow("MID$ expects two or three arguments");
    expect(() => compileSource('print mid$(1, 2, 3)\n', { filename: "mid.mbas", target: "spectrum" })).toThrow(
      "MID$ first argument must be a string expression"
    );
    expect(() => compileSource('print mid$("ABC", "2", 1)\n', { filename: "mid.mbas", target: "spectrum" })).toThrow(
      "MID$ start argument must be numeric"
    );
  });

  it("reports invalid LEN calls", () => {
    expect(() => compileSource("print len()\n", { filename: "len.mbas", target: "spectrum" })).toThrow("LEN expects exactly one argument");
    expect(() => compileSource("print len(123)\n", { filename: "len.mbas", target: "spectrum" })).toThrow("LEN argument must be a string expression");
  });

  it("reports invalid CHR$ and CODE calls", () => {
    expect(() => compileSource("print chr$()\n", { filename: "chars.mbas", target: "spectrum" })).toThrow("CHR$ expects exactly one argument");
    expect(() => compileSource('print chr$("A")\n', { filename: "chars.mbas", target: "spectrum" })).toThrow("CHR$ argument must be numeric");
    expect(() => compileSource("print code(65)\n", { filename: "chars.mbas", target: "spectrum" })).toThrow(
      "CODE argument must be a string expression"
    );
    expect(() => compileSource("print asc(65)\n", { filename: "chars.mbas", target: "spectrum" })).toThrow(
      "ASC argument must be a string expression"
    );
  });

  it("reports invalid SCREEN_CODE calls", () => {
    expect(() => compileSource("print screen_code(1)\n", { filename: "screen.mbas", target: "spectrum" })).toThrow("SCREEN_CODE expects exactly two arguments");
    expect(() => compileSource('print screen_code("1", 1)\n', { filename: "screen.mbas", target: "spectrum" })).toThrow("SCREEN_CODE row and column arguments must be numeric");
    expect(() => compileSource("print screen_code(0, 1)\n", { filename: "screen.mbas", target: "spectrum" })).toThrow("SCREEN_CODE row coordinate 0 is outside the supported range 1..22");
    expect(() => compileSource("print screen_code(1, 33)\n", { filename: "screen.mbas", target: "spectrum" })).toThrow("SCREEN_CODE column coordinate 33 is outside the supported range 1..32");
  });

  it("reports invalid LEFT$ and RIGHT$ calls", () => {
    expect(() => compileSource("print left$(1, 2)\n", { filename: "sides.mbas", target: "spectrum" })).toThrow(
      "LEFT$ first argument must be a string expression"
    );
    expect(() => compileSource('print right$("ABC", "2")\n', { filename: "sides.mbas", target: "spectrum" })).toThrow(
      "RIGHT$ length argument must be numeric"
    );
  });

  it("reports invalid STR$ and VAL calls", () => {
    expect(() => compileSource("print str$()\n", { filename: "convert.mbas", target: "spectrum" })).toThrow("STR$ expects exactly one argument");
    expect(() => compileSource('print str$("A")\n', { filename: "convert.mbas", target: "spectrum" })).toThrow("STR$ argument must be numeric");
    expect(() => compileSource("print val(12)\n", { filename: "convert.mbas", target: "spectrum" })).toThrow(
      "VAL argument must be a string expression"
    );
  });

  it("reports invalid numeric math function calls", () => {
    expect(() => compileSource("print abs()\n", { filename: "math.mbas", target: "spectrum" })).toThrow("ABS expects exactly one argument");
    expect(() => compileSource('print sin("A")\n', { filename: "math.mbas", target: "spectrum" })).toThrow("SIN argument must be numeric");
  });

  it("reports invalid exponentiation operands", () => {
    expect(() => compileSource('print name$ ^ 2\n', { filename: "power.mbas", target: "spectrum" })).toThrow("Operator ^ requires numeric operands");
  });

  it("reports unsupported DATA and READ forms", () => {
    expect(() => compileSource("data rnd()\n", { filename: "data.mbas", target: "spectrum" })).toThrow(
      "DATA values must be compile-time numeric, string, or boolean values"
    );
    expect(() => compileSource("restore table\n", { filename: "data.mbas", target: "spectrum" })).toThrow("RESTORE does not support a target yet");
    expect(() => compileSource("const score = 1\nread score\n", { filename: "data.mbas", target: "spectrum" })).toThrow(
      'Cannot READ into constant "score"'
    );
    expect(() => compileSource("dim values(3)\nread values\n", { filename: "data.mbas", target: "spectrum" })).toThrow(
      'Cannot READ scalar value into array "values"'
    );
  });

  it("reports invalid integer variable uses", () => {
    expect(() => compileSource('counter% = "NO"\n', { filename: "ints.mbas", target: "spectrum" })).toThrow(
      "Integer variable assignments require a numeric expression"
    );
    expect(() => compileSource("for counter% = 1 to 3\nprint counter%\nnext counter%\n", { filename: "ints.mbas", target: "spectrum" })).toThrow(
      "FOR loop variable cannot be an integer variable yet"
    );
  });

  it("reports invalid JIFFIES calls", () => {
    expect(() => compileSource("print jiffies(1)\n", { filename: "jiffies.mbas", target: "spectrum" })).toThrow("JIFFIES expects no arguments");
    expect(() => compileSource("print free_memory(1)\n", { filename: "memory.mbas", target: "spectrum" })).toThrow("FREE_MEMORY expects no arguments");
  });

  it("reports invalid RANDOMIZE and RND uses", () => {
    expect(() => compileSource('randomize "seed"\n', { filename: "rnd.mbas", target: "spectrum" })).toThrow("RANDOMIZE seed must be numeric");
    expect(() => compileSource("print rnd(1)\n", { filename: "rnd.mbas", target: "spectrum" })).toThrow("RND expects no arguments");
  });

  it("reports invalid keyboard function calls", () => {
    expect(() => compileSource("print key_code(1)\n", { filename: "keys.mbas", target: "spectrum" })).toThrow("KEY_CODE expects no arguments");
    expect(() => compileSource("print key_pressed(1)\n", { filename: "keys.mbas", target: "spectrum" })).toThrow("KEY_PRESSED expects no arguments");
    expect(() => compileSource("print key$()\n", { filename: "keys.mbas", target: "spectrum" })).toThrow('Unknown function "key$"');
  });

  it("accepts a constant alias as a CLS colour and rejects invalid colour uses", () => {
    expect(compileSource("const alert_colour = RED\ncls alert_colour\n", { filename: "alias.mbas", target: "spectrum" })).toBe(
      ["10 PAPER 2", "20 CLS", ""].join("\n")
    );
    expect(() => compileSource("const TEXT_ROWS = 1\n", { filename: "redeclare.mbas", target: "spectrum" })).toThrow(
      'redeclare.mbas:1:1: Cannot redeclare environment constant "TEXT_ROWS"'
    );
    expect(() => compileSource("text_columns = 1\n", { filename: "assign.mbas", target: "spectrum" })).toThrow(
      'Cannot assign to environment constant "text_columns"'
    );
    expect(() => compileSource("cls 1\n", { filename: "badcolor.mbas", target: "spectrum" })).toThrow(
      "CLS colour must be a compile-time portable colour"
    );
    expect(() => compileSource("cls runtimeColour\n", { filename: "runtimecolor.mbas", target: "spectrum" })).toThrow(
      'Unknown constant "runtimeColour"'
    );
    expect(() => compileSource("border_color 1\n", { filename: "badborder.mbas", target: "spectrum" })).toThrow(
      "BORDER_COLOR colour must be a compile-time portable colour"
    );
  });

  it("reports constant and assignment diagnostics", () => {
    expect(() => compileSource("const a = 1\nconst A = 2\n", { filename: "dupconst.mbas", target: "spectrum" })).toThrow(
      'dupconst.mbas:2:1: Duplicate constant "A"'
    );
    expect(() => compileSource("const a = missing + 1\n", { filename: "unknownconst.mbas", target: "spectrum" })).toThrow(
      'Unknown constant "missing"'
    );
    expect(() => compileSource("const a = 1\nA = 2\n", { filename: "assignconst.mbas", target: "spectrum" })).toThrow(
      'Cannot assign to constant "A"'
    );
    expect(() => compileSource("const a = 1 / 0\n", { filename: "zero.mbas", target: "spectrum" })).toThrow(
      "Division by zero"
    );
    expect(() => compileSource("const a = 1 mod 0\n", { filename: "zero-mod.mbas", target: "spectrum" })).toThrow(
      "Modulo by zero"
    );
    expect(() => compileSource('const a = "x" - "y"\n', { filename: "types.mbas", target: "spectrum" })).toThrow(
      "Operator - requires numeric operands"
    );
    expect(() => compileSource('x = "x" mod "y"\n', { filename: "mod-types.mbas", target: "spectrum" })).toThrow(
      "Operator MOD requires numeric operands"
    );
  });

  it("reports undefined GOSUB labels", () => {
    expect(() => compileSource("gosub missing\n", { filename: "undef-sub.mbas", target: "spectrum" })).toThrow('Undefined label "missing".');
  });

  it("renders nested IF statements", () => {
    const output = compileSource(
      "if outer then\nif inner then\nprint \"BOTH\"\nelse\nprint \"OUTER\"\nend if\nend if\n",
      { filename: "nested.mbas", target: "spectrum" }
    );

    expect(output).toBe(
      [
        "10 IF OUTER = 0 THEN GO TO 80",
        "20 IF INNER THEN GO TO 50",
        '30 PRINT "OUTER"',
        "40 GO TO 70",
        "50 REM __MB_2:",
        '60 PRINT "BOTH"',
        "70 REM __MB_3:",
        "80 REM __MB_1:",
        ""
      ].join("\n")
    );
  });

  it("renders exact output for the colors example", () => {
    const source = [
      "const titleColumn = 5",
      "const messageRow = 5",
      'const ruleLine$ = string$("-", TEXT_COLUMNS)',
      "",
      "screen_border_color BLUE",
      "screen_background_color BLACK",
      "screen_text_color WHITE",
      "cls",
      "",
      "cell_text_color YELLOW",
      "cell_background_color BLUE",
      "print ruleLine$",
      'print_at 3, titleColumn, "META-BASIC COLOURS"',
      "",
      "screen_text_color CYAN",
      'print_at messageRow, 1, "PRINT AND PRINT_AT"',
      "",
      "screen_text_color WHITE",
      "print ruleLine$"
    ].join("\n");

    expect(compileSource(source, { filename: "colors.mbas", target: "spectrum" })).toBe(
      [
        "10 BORDER 1",
        "20 PAPER 0",
        "30 INK 7",
        "40 CLS",
        "50 INK 6",
        "60 PAPER 1",
        '70 PRINT "--------------------------------"',
        '80 PRINT AT 2,4;"META-BASIC COLOURS"',
        "90 INK 5",
        '100 PRINT AT 4,0;"PRINT AND PRINT_AT"',
        "110 INK 7",
        '120 PRINT "--------------------------------"',
        ""
      ].join("\n")
    );
  });

  it("reports duplicate labels", () => {
    expect(() => compileSource("again:\nAgain:\n", { filename: "dup.mbas", target: "spectrum" })).toThrow(
      'dup.mbas:2:1: Duplicate label "Again"'
    );
  });

  it("reports undefined labels", () => {
    expect(() => compileSource("goto missing\n", { filename: "undef.mbas", target: "spectrum" })).toThrow(
      'undef.mbas:1:1: Undefined label "missing"'
    );
  });

  it("runs the CLI to stdout, writes files, and returns nonzero for invalid source", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mbas-"));

    try {
      // Compile the current source into an isolated directory; do not rely on a
      // possibly stale repository dist/ or a TypeScript loader in each child.
      const cliDir = join(dir, "cli");
      await execFileAsync(process.execPath, ["node_modules/typescript/bin/tsc", "--project", "tsconfig.json", "--outDir", cliDir], {
        cwd: process.cwd()
      });
      await writeFile(join(cliDir, "package.json"), JSON.stringify({ type: "module" }), "utf8");
      const cliPath = join(cliDir, "cli.js");
      const sourcePath = join(dir, "program.mbas");
      const outputPath = join(dir, "program.bas");
      const configPath = join(dir, "metabasic.json");
      await writeFile(sourcePath, 'start:\nprint "OK"\ngoto start\n', "utf8");
      await writeFile(configPath, JSON.stringify({ files: ["program.mbas"] }), "utf8");

      const stdoutRun = await runCli(cliPath, sourcePath, "--target", "spectrum");
      expect(stdoutRun.stdout).toBe(['10 REM START:', '20 PRINT "OK"', "30 GO TO 10", ""].join("\n"));
      expect(stdoutRun.stderr).toBe("");

      const compactRun = await runCli(cliPath, sourcePath, "--target", "spectrum", "--readability", "0");
      expect(compactRun.stdout).toBe(['10 PRINT "OK"', "20 GO TO 10", ""].join("\n"));
      expect(compactRun.stderr).toBe("");

      const configRun = await runCli(cliPath, "--config", configPath, "--target", "spectrum", "--readability", "0");
      expect(configRun.stdout).toBe(compactRun.stdout);
      expect(configRun.stderr).toBe("");

      const fileRun = await runCli(cliPath, sourcePath, "--target", "spectrum", "-o", outputPath);
      expect(fileRun.stdout).toBe("");
      expect(fileRun.stderr).toContain("Transpiler output:");
      expect(fileRun.stderr).toContain("BASIC lines: 3 (10..30)");
      expect(fileRun.stderr).toContain("Variables total: 0");
      await expect(readFile(outputPath, "utf8")).resolves.toBe(stdoutRun.stdout);
      const debugInfo = JSON.parse(await readFile(join(dir, "program.debug.json"), "utf8"));
      expect(debugInfo).toMatchObject({
        formatVersion: 1,
        target: "spectrum",
        lines: [
          { basicLine: 10, source: { filename: sourcePath, line: 1 } },
          { basicLine: 20, source: { filename: sourcePath, line: 2 } },
          { basicLine: 30, source: { filename: sourcePath, line: 3 } }
        ]
      });
      expect(debugInfo.labels).toEqual(expect.arrayContaining([expect.objectContaining({ name: "start", basicLine: 10 })]));

      const explicitDebugPath = join(dir, "custom", "map.json");
      const explicitRun = await runCli(cliPath, sourcePath, "--target", "spectrum", "--debug-info", explicitDebugPath);
      expect(explicitRun.stdout).toBe(stdoutRun.stdout);
      await expect(readFile(explicitDebugPath, "utf8")).resolves.toContain('"formatVersion": 1');

      const invalidPath = join(dir, "invalid.mbas");
      await writeFile(invalidPath, "else\n", "utf8");
      await expect(runCli(cliPath, invalidPath, "--target", "spectrum")).rejects.toMatchObject({
        code: 1
      });

      await expect(runCli(cliPath, sourcePath, "--target", "atari800xl")).resolves.toMatchObject({ stderr: "" });
      await expect(runCli(cliPath, sourcePath, "--target", "c64")).resolves.toMatchObject({ stderr: "" });
      await expect(runCli(cliPath, sourcePath, "--target", "unknown")).rejects.toMatchObject({ code: 1 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

function runCli(cliPath: string, ...args: string[]) {
  return execFileAsync(process.execPath, [cliPath, ...args], {
    cwd: process.cwd()
  });
}

const portableColors = ["BLACK", "BLUE", "RED", "MAGENTA", "GREEN", "CYAN", "YELLOW", "WHITE"] as const;
