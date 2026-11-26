import { describe, expect, it } from "vitest";
import { compileSource } from "../src/compiler.js";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, loadBuildConfiguration, loadTexts } from "../src/build-configuration.js";
import { wrapText } from "../src/text-support.js";

const targets = ["spectrum", "atari800xl", "c64", "vic20", "agon"] as const;
describe("localized text and layout", () => {
  it("uses KC 85 lowercase umlauts only when international is requested", () => {
    const source = 'word$="äöüß"\nprint word$\nprint "ÄÖÜ ẞ äöüß"\n';
    const plain = compileSource(source, { filename: "german.mbas", target: "kc85", font: [] });
    expect(plain).toContain('="aeoeuess"');
    expect(plain).toContain('PRINT "AEOEUE SS aeoeuess"');
    const international = compileSource(source, { filename: "german.mbas", target: "kc85", font: ["international"] });
    expect(international).toContain('="äöüß"');
    expect(international).toContain('PRINT "AEOEUE SS äöüß"');
  });
  it("wraps paragraphs and long words deterministically", () => {
    expect(wrapText("one two three\n\nfour", 7)).toEqual(["one two", "three", "", "four"]);
    expect(wrapText("abcdefghij next", 4)).toEqual(["abcd", "efgh", "ij", "next"]);
  });
  for (const target of targets) {
    it(`resolves text inside functions and wraps for ${target}`, () => {
      const result = compileSource('show()\nend\nfunction show()\nprint_text "intro"\nend function', {
        filename: "intro.mbas", target, texts: { intro: "One two three four five six seven eight nine ten eleven twelve.\n\nGrüße!" }
      });
      expect(result).not.toContain("PRINT_TEXT");
      expect(result).toContain(target === "c64" || target === "vic20" ? "GRUESSE!" : "Gruesse!");
      const text = [...result.matchAll(/PRINT "([^"]*)"/g)].map((match) => match[1]);
      const textColumns = target === "spectrum" ? 32 : target === "agon" ? 80 : 40;
      expect(text.every((line) => line.length <= textColumns)).toBe(true);
      expect(result).toBe(compileSource('show()\nend\nfunction show()\nprint_text "intro"\nend function', {
        filename: "intro.mbas", target, texts: { intro: "One two three four five six seven eight nine ten eleven twelve.\n\nGrüße!" }
      }));
    });
    it(`positions without advancing the cursor for ${target}`, () => {
      const result = compileSource('set_pos 3, 4\nprint "Hello"', { filename: "position.mbas", target });
      const position = target === "spectrum"
        ? "PRINT AT 2,3;"
        : target === "atari800xl"
          ? "POSITION 3,2"
          : target === "agon"
            ? "PRINT TAB(3,2);"
            : "POKE 214,2";
      expect(result).toContain(position);
      if (target === "atari800xl") expect(result).not.toContain('PRINT "";');
      expect(() => compileSource("set_pos 0, 1", { filename: "bad.mbas", target })).toThrow(/bad.mbas:1/);
    });
    it(`folds constants before wrapping on ${target}`, () => {
      const result = compileSource('const title$ = "Hello " + "world"\nprint_wrap title$\nprint_centered "Title"\nprint', { filename: "test.mbas", target });
      expect(result).toContain(target === "c64" || target === "vic20" ? "HELLO WORLD" : "Hello world");
      expect(result).toContain('PRINT ""');
    });
  }
  it("reports missing translations and runtime wrapping with source locations", () => {
    expect(() => compileSource('print_text "missing"', { filename: "intro.mbas", target: "c64", language: "de" })).toThrow(/intro.mbas:1.*missing.*de/);
    expect(() => compileSource('print_centered text$("missing")', { filename: "intro.mbas", target: "c64", language: "de" })).toThrow(/intro.mbas:1.*missing.*de/);
    expect(() => compileSource("print_centered text$(key$)", { filename: "intro.mbas", target: "c64", texts: { continue: "Continue" } })).toThrow(/TEXT\$ expects exactly one literal resource name/);
    expect(() => compileSource('print_wrap title$', { filename: "intro.mbas", target: "c64" })).toThrow(/compile-time string/);
    expect(() => compileSource('print_wrap "😀"', { filename: "intro.mbas", target: "c64" })).toThrow(/Unsupported text character/);
  });
  it("resolves keyed text in string constants", () => {
    const output = compileSource('const role$ = text$("role")\nprint role$', {
      filename: "text.mbas",
      target: "c64",
      texts: { role: "ADVISOR" }
    });
    expect(output).toContain('PRINT "ADVISOR"');
  });
  it("selects the C64 lowercase font and preserves quoted text case", () => {
    const result = compileSource('print_wrap "Hello WORLD"', { filename: "text.mbas", target: "c64", font: ["lowercase"] });
    expect(result).toContain("print chr$(14);");
    expect(result).toContain('print "Hello WORLD"');
    expect(result).not.toContain("CHR$(69)");
    expect(result.split("\n").every((line) => line.length <= 80)).toBe(true);
  });
  it("treats lowercase and international letters as independent requested groups", () => {
    const source = 'print text$("message")';
    const texts = { message: "Grüße aus Österreich" };
    const atari = compileSource(source, { filename: "text.mbas", target: "atari800xl", texts, font: ["lowercase", "international"] });
    const spectrum = compileSource(source, { filename: "text.mbas", target: "spectrum", texts, font: ["lowercase", "international"] });
    const c64 = compileSource(source, { filename: "text.mbas", target: "c64", texts, font: ["lowercase", "international"] });
    const agon = compileSource(source, { filename: "text.mbas", target: "agon", texts, font: ["lowercase", "international"] });
    const fallback = compileSource(source, { filename: "text.mbas", target: "c64", texts });

    expect(atari).toContain("POKE 756,204");
    expect(atari).toContain('PRINT "Grüsse aus Österreich"');
    expect(atari).not.toContain("CHR$(10)");
    expect(spectrum).toContain('PRINT "Gruesse aus Oesterreich"');
    expect(c64).toContain('print "Gruesse aus Oesterreich"');
    expect(c64).toContain("print chr$(14);");
    expect(agon).toContain('PRINT "Grüße aus Österreich"');
    expect(fallback).toContain('PRINT "GRUESSE AUS OESTERREICH"');
  });
  it("preserves all-uppercase words when transliterating uppercase umlauts", () => {
    const source = 'print text$("message")';
    const texts = { message: "PRÄSIDENT Präsident ÖL Öl ÜBER Über" };
    const spectrum = compileSource(source, { filename: "text.mbas", target: "spectrum", texts, font: ["lowercase", "international"] });
    const c64 = compileSource(source, { filename: "text.mbas", target: "c64", texts, font: ["lowercase", "international"] });
    const atari = compileSource(source, { filename: "text.mbas", target: "atari800xl", texts, font: ["lowercase", "international"] });

    expect(spectrum).toContain('PRINT "PRAESIDENT Praesident OEL Oel UEBER Ueber"');
    expect(c64).toContain('print "PRAESIDENT Praesident OEL Oel UEBER Ueber"');
    expect(atari).toContain('PRINT "PRÄSIDENT Präsident ÖL Öl ÜBER Über"');
  });

  it("applies target text fallbacks to localized strings stored before output", () => {
    const source = 'const role$ = text$("role")\nvalue$ = role$\nprint value$\n';
    const options = { filename: "stored-text.mbas", texts: { role: "PRÄSIDENT" }, font: ["lowercase", "international"] as const };

    expect(compileSource(source, { ...options, target: "c64" })).toContain('="PRAESIDENT"');
    expect(compileSource(source, { ...options, target: "spectrum" })).toContain('="PRAESIDENT"');
    expect(compileSource(source, { ...options, target: "atari800xl" })).toContain('="PRÄSIDENT"');
    expect(compileSource(source, { ...options, target: "agon" })).toContain('="PRÄSIDENT"');
  });
  it("supports explicit constant widths and rejects invalid widths", () => {
    expect(compileSource('print_wrap "one two three", 7', { filename: "width.mbas", target: "spectrum" })).toBe('10 PRINT "one two"\n20 PRINT "three"\n');
    for (const width of ["0", "33", "1.5", "width"]) {
      expect(() => compileSource(`print_wrap "hello", ${width}`, { filename: "width.mbas", target: "spectrum" })).toThrow(/compile-time integer/);
    }
  });
  it("does not overwrite captured print output when setting the cursor", () => {
    const output = compileSource('test cursor()\nprint "Hello"\nset_pos 1, 1\nassert_print "Hello"\nend test', { filename: "cursor.mbas", target: "spectrum", testMode: true });
    expect(output).not.toContain('LET MBTPOUT$=""');
  });
  it("keeps captured wrapped text within each target's line limit", () => {
    const source = 'function show()\nprint_text "intro"\nend function\ntest names()\nassert_true 1\nend test';
    const intro = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen.";
    for (const target of targets) {
      const output = compileSource(source, { filename: "intro.mbas", target, testMode: true, texts: { intro } });
      const limit = target === "spectrum" ? 204 : target === "atari800xl" ? 120 : target === "agon" ? 251 : 80;
      expect(output.trimEnd().split("\n").every((line) => line.length <= limit)).toBe(true);
    }
  });
  it("encodes embedded quotes without breaking BASIC literals", () => {
    expect(compileSource('print_text "quote"', { filename: "text.mbas", target: "c64", texts: { quote: 'Say "hi"' } })).toContain("CHR$(34)");
  });
  it("uses keyed text in centered and ordinary output", () => {
    const texts = { continue: "PRESS ANY KEY TO CONTINUE" };
    const centered = compileSource('print_centered text$("continue")', { filename: "text.mbas", target: "spectrum", texts });
    expect(centered).toContain('PRINT "   PRESS ANY KEY TO CONTINUE"');
    expect(centered).not.toContain('"continue"');
    expect(compileSource('print text$("continue")', { filename: "text.mbas", target: "c64", texts })).toContain('PRINT "PRESS ANY KEY TO CONTINUE"');
  });
  it("centers localized placeholders using their declared maximum lengths", () => {
    const source = 'print_centered text$("progress"); created = count, 2; total = 11, 2';
    const texts = { progress: "Created: {created} / {total}" };
    const spectrum = compileSource(source, { filename: "progress.mbas", target: "spectrum", texts });
    const c64 = compileSource(source, { filename: "progress.mbas", target: "c64", texts, font: ["lowercase"] });
    expect(spectrum).toContain('PRINT "        Created: ";');
    expect(c64).toContain('print "            Created: ";');
    expect(spectrum).toContain('" / ";11');
    expect(c64).toContain('" / ";"11"'.toLowerCase());
    expect(() => compileSource('print_wrap "{name}"; name = value$, 4', { filename: "invalid.mbas", target: "spectrum" })).toThrow(/PRINT_TEXT and PRINT_CENTERED/);
  });
  it("inserts named values and lets translations reorder them", () => {
    const source = 'print_text "event"; actor = "ALPHA", 5; target = "BETA", 4';
    for (const target of targets) {
      const result = compileSource(source, { filename: "text.mbas", target, texts: { event: "{target} joined {actor}." }, font: ["lowercase"] });
      expect(result).not.toContain("{target}");
      expect(result.indexOf("BETA")).toBeLessThan(result.indexOf("ALPHA"));
      expect(result).toContain(" joined ");
    }
  });
  it("wraps templates using declared maximum value lengths", () => {
    const result = compileSource('const maxName = 8\nprint_text "arrival", 12; name = "Al", maxName', {
      filename: "text.mbas",
      target: "spectrum",
      font: ["lowercase"],
      texts: { arrival: "{name} arrived" }
    });
    expect(result).toContain('PRINT "Al"');
    expect(result).toContain('PRINT "arrived"');
    expect(result.trimEnd().split("\n")).toHaveLength(2);
  });
  it("transliterates before wrapping and suppresses a second newline after a full C64 row", () => {
    const result = compileSource('print_text "heading"', {
      filename: "text.mbas",
      target: "c64",
      font: ["lowercase"],
      texts: { heading: "Die Menschen in San Golpe sprechen über diese Ereignisse:" }
    });
    expect(result).toContain('print "Die Menschen in San Golpe sprechen ueber";');
    expect(result).toContain('print "diese Ereignisse:"');
    expect(result).not.toContain('print ""');
  });
  it("validates localized template placeholders and maximum lengths", () => {
    const compile = (source: string, text: string) => compileSource(source, { filename: "template.mbas", target: "spectrum", texts: { message: text } });
    expect(() => compile('print_text "message"', "Hello {name}")).toThrow(/placeholder.*name.*no PRINT_TEXT binding/i);
    expect(() => compile('print_text "message"; name = name$, 10', "Hello")).toThrow(/binding.*name.*not used/i);
    expect(() => compile('print_text "message"; name = name$, 10; NAME = other$, 10', "{name}")).toThrow(/Duplicate.*name/i);
    expect(() => compile('print_text "message"; name = name$, limit', "{name}")).toThrow(/maximum length.*compile-time integer/i);
    expect(() => compile('print_text "message", 8; name = name$, 9', "{name}")).toThrow(/exceeds.*width 8/i);
    expect(() => compile('print_text "message", 8; name = name$, 8', "ID:{name}")).toThrow(/can be up to 11 characters.*width 8/i);
    expect(() => compile('print_text "message"; name = name$, 10', "Hello {bad-name}")).toThrow(/Invalid localized text placeholder/i);
    expect(compile('print_text "message"', "Use {{name}}")).toContain('PRINT "Use {name}"');
  });
  it("loads keyed short texts beside long text files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mbas-text-resources-"));
    try {
      await mkdir(join(directory, "en"), { recursive: true });
      await writeFile(join(directory, "en", "intro.txt"), "A long introduction.");
      await writeFile(join(directory, "en", "strings.json"), JSON.stringify({ continue: "PRESS ANY KEY", quit: "QUIT" }));
      await writeFile(join(directory, "en", "items.json"), JSON.stringify({ sword: "SWORD" }));
      await expect(loadTexts(directory, "en")).resolves.toEqual({
        continue: "PRESS ANY KEY",
        intro: "A long introduction.",
        quit: "QUIT",
        sword: "SWORD"
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("merges JSON resources for compilation without emitting unused entries", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mbas-text-groups-"));
    try {
      await mkdir(join(directory, "texts", "en"), { recursive: true });
      await writeFile(join(directory, "texts", "en", "items.json"), JSON.stringify({ sword: "IRON SWORD", unused: "UNUSED ITEM" }));
      await writeFile(join(directory, "texts", "en", "dungeons.json"), JSON.stringify({ intro: "DARK DEPTHS" }));
      await writeFile(join(directory, "main.mbas"), 'print text$("sword")\nprint text$("intro")\n');
      const configPath = join(directory, "metabasic.json");
      await writeFile(configPath, JSON.stringify({ files: ["main.mbas"] }));
      const configuration = await loadBuildConfiguration(configPath);
      const listing = await build(configuration, { configPath, target: "spectrum" });
      expect(listing).toContain("IRON SWORD");
      expect(listing).toContain("DARK DEPTHS");
      expect(listing).not.toContain("UNUSED ITEM");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("rejects invalid and duplicate keyed text resources", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mbas-text-resources-"));
    try {
      await mkdir(join(directory, "en"), { recursive: true });
      await writeFile(join(directory, "en", "strings.json"), JSON.stringify({ intro: 42 }));
      await expect(loadTexts(directory, "en")).rejects.toThrow(/strings\.json.*every value must be a string/);
      await writeFile(join(directory, "en", "strings.json"), JSON.stringify({ intro: "Short intro" }));
      await writeFile(join(directory, "en", "intro.txt"), "Long intro");
      await expect(loadTexts(directory, "en")).rejects.toThrow(/Duplicate text resource "intro".*en.*strings\.json/);
      await rm(join(directory, "en", "intro.txt"));
      await writeFile(join(directory, "en", "items.json"), JSON.stringify({ intro: "Duplicate" }));
      await expect(loadTexts(directory, "en")).rejects.toThrow(/Duplicate text resource "intro".*en.*strings\.json/);
      await writeFile(join(directory, "en", "items.json"), "not json");
      await expect(loadTexts(directory, "en")).rejects.toThrow(/Invalid JSON.*items\.json/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("honors configuration defaults, explicit overrides, and relative resource paths", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mbas-texts-"));
    try {
      await mkdir(join(directory, "translations", "en"), { recursive: true });
      await mkdir(join(directory, "translations", "de"), { recursive: true });
      await writeFile(join(directory, "translations", "en", "intro.txt"), "Hello");
      await writeFile(join(directory, "translations", "de", "intro.txt"), "Hallo");
      await writeFile(join(directory, "main.mbas"), 'print_text "intro"');
      const configPath = join(directory, "metabasic.json");
      await writeFile(configPath, JSON.stringify({ files: ["main.mbas"], textsDir: "translations", language: "de", font: [] }));
      const configuration = await loadBuildConfiguration(configPath);
      expect(await build(configuration, { configPath, target: "spectrum" })).toContain('PRINT "Hallo"');
      expect(await build(configuration, { configPath, target: "spectrum", language: "en", font: ["lowercase"] })).toContain('PRINT "Hello"');
      await expect(build(configuration, { configPath, target: "spectrum", language: "fr" })).rejects.toThrow(/main.mbas:1.*intro.*fr/);
      await writeFile(configPath, JSON.stringify({ files: ["main.mbas"], font: "unknown" }));
      await expect(loadBuildConfiguration(configPath)).rejects.toThrow(/Invalid font/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("loads the San-Golpe translations from optional project texts", async () => {
    const configPath = "examples/san-golpe/metabasic.json";
    const configuration = await loadBuildConfiguration(configPath);
    for (const target of targets.filter((candidate) => candidate !== "vic20")) for (const language of ["en", "de"]) {
      const result = await build(configuration, { configPath, target, language });
      const translatedMarker = target === "atari800xl" || target === "agon" ? "veröffentlichte" : "veroeffentlichte";
      expect(result.toLowerCase()).toContain(language === "de" ? translatedMarker : "small");
      expect(result).not.toContain("PRINT_TEXT");
      const uppercaseResult = result.toUpperCase();
      const moduleNames = ["MAIN.MBAS", "CHARACTERS.MBAS", "CHARACTERNAMES.MBAS", "CHARACTERFACTORY.MBAS", "INTELLIGENCE.MBAS", "POLITICS.MBAS", "INTRO.MBAS", "MAINSCREEN.MBAS", "NPCLOGIC.MBAS", "DATA"];
      const moduleOffsets = moduleNames.map((name) => uppercaseResult.indexOf(`MODULE ${name}`));
      expect(moduleOffsets.every((offset) => offset >= 0)).toBe(true);
      expect(moduleOffsets).toEqual([...moduleOffsets].sort((left, right) => left - right));
      expect(uppercaseResult.match(/MODULE MAIN\.MBAS/gu)).toHaveLength(1);
      expect(result).not.toContain("MBINVERSEADDRESS");
    }
  }, 60000);
  it("keeps San-Golpe focused test configurations on the project font", async () => {
    for (const name of ["agentoperations", "characterfactory", "mainscreen", "presidentevents"]) {
      const configuration = await loadBuildConfiguration(`examples/san-golpe/${name}-test.metabasic.json`);
      expect(configuration.font).toEqual(["lowercase", "international"]);
    }
  });
});
