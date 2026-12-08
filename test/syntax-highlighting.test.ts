import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { builtinFunctions } from "../src/functions.js";
import { keywords } from "../src/lexer.js";
import { targetEnvironments } from "../src/targets/environment.js";

interface Pattern { readonly match?: string; readonly begin?: string; readonly end?: string; readonly patterns?: readonly Pattern[] }
interface Grammar { readonly repository: Readonly<Record<string, Pattern>> }
const grammar = JSON.parse(readFileSync("vscode-extension/syntaxes/metabasic.tmLanguage.json", "utf8")) as Grammar;
const configuration = JSON.parse(readFileSync("vscode-extension/language-configuration.json", "utf8")) as { readonly wordPattern: string };

function matches(section: string, source: string): string[] {
  return (grammar.repository[section].patterns ?? []).flatMap((pattern) => {
    if (!pattern.match) return [];
    const expression = new RegExp(pattern.match.replace(/^\(\?i\)/, ""), "i");
    const found = expression.exec(source);
    return found && found.index === 0 ? [found[0]] : [];
  });
}

describe("VS Code syntax highlighting", () => {
  it("matches every lexer keyword as a complete token", () => {
    for (const keyword of keywords) {
      expect(["keywords", "assertions", "constants"].flatMap((section) => matches(section, `${keyword.toLowerCase()} `)), keyword).toContain(keyword.toLowerCase());
    }
  });

  it("matches every built-in function including string suffixes", () => {
    for (const name of Object.values(builtinFunctions)) {
      expect(matches("builtins", `${name.toLowerCase()}(1)`), name).toContain(name.toLowerCase());
    }
  });

  it("matches all environment constants for every target", () => {
    for (const environment of Object.values(targetEnvironments)) {
      for (const name of environment.constants.keys()) {
        expect(matches("constants", `${name} `), name).toContain(name);
      }
    }
    for (const name of ["FILE_STORAGE_TAPE", "FILE_STORAGE_DISK"]) expect(matches("constants", name)).toContain(name);
  });

  it("highlights recent instructions, test helpers, and type names without consuming identifiers", () => {
    for (const name of ["PEN_COLORS", "HOT_MODULE", "USES", "INSERT_ELEMENT", "REMOVE_ELEMENT", "SAVE_FILE", "LOAD_FILE", "DELETE_FILE", "BYTE"]) {
      expect(matches("keywords", `${name.toLowerCase()} `), name).toEqual([name.toLowerCase()]);
      expect(matches("keywords", `${name}_value`), name).toEqual([]);
    }
    for (const name of ["ASSERT_BEEP", "ASSERT_SCREEN_BACKGROUND_COLOR", "ASSERT_CELL_TEXT_COLOR"]) {
      expect(matches("assertions", `${name.toLowerCase()} `), name).toEqual([name.toLowerCase()]);
      expect(matches("assertions", `${name}_value`), name).toEqual([]);
    }
    for (const name of ["TEXT$", "FILE_EXISTS", "DEVICE_AVAILABLE", "SET_RND"]) {
      expect(matches("builtins", `${name.toLowerCase()}(`), name).toEqual([name.toLowerCase()]);
      expect(matches("builtins", `${name}extra`), name).toEqual([]);
    }
  });

  it("ends an unfinished string at the end of its source line", () => {
    const string = grammar.repository.strings.patterns?.[0];
    expect(string?.begin).toBe('"');
    const end = new RegExp(string?.end ?? "(?!)");
    expect(end.exec('hello"')?.index).toBe(5);
    expect(end.exec("unfinished")?.index).toBe(10);
  });

  it("does not colour a keyword, function or constant prefix inside another identifier", () => {
    for (const identifier of ["PRINT$", "PRINT%", "RND$", "MID$extra", "NOTE_C4$", "JOY_X%", "ASSERT_BEEP_MORE"]) {
      expect(["keywords", "assertions", "builtins", "constants"].flatMap((section) => matches(section, identifier)), identifier).toEqual([]);
    }
  });

  it("matches decimal literals and keeps type suffixes in editor words", () => {
    for (const number of [".5", "0.5", "1.", "42"]) expect(matches("numbers", number)).toContain(number);
    const word = new RegExp(configuration.wordPattern, "g");
    expect("count% name$ .5".match(word)).toEqual(["count%", "name$", ".5"]);
  });
});
