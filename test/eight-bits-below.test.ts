import { describe, expect, it } from "vitest";
import { build, loadBuildConfiguration, loadTexts } from "../src/build-configuration.js";

const configPath = "examples/eight-bits-below/metabasic.json";
const targets = ["spectrum", "atari800xl", "c64", "vic20", "agon"] as const;
const modules = ["dungeon", "entrance", "characters", "room-state", "wall-doors", "draw-room", "discovery", "dice", "combat", "attack-report", "monster-report", "monster-types", "spawn", "spawn-placement", "spawn-revisit", "pursuit", "turns", "roll-screen", "exit", "inventory", "pickup", "treasure", "treasure-tier", "legend", "campaign"] as const;
const screenModules: readonly string[] = ["draw-room", "discovery", "spawn", "spawn-placement", "spawn-revisit", "turns", "roll-screen", "exit", "legend"];

describe("Eight Bits Below", () => {
  it("uses selected resources for the title, item names, and control hints", async () => {
    const configuration = await loadBuildConfiguration(configPath);
    const english = await loadTexts("examples/eight-bits-below/texts", "en");
    const game = await build(configuration, { configPath, target: "apple2", readability: 0,
      texts: { ...english, title: "PROBE TITLE", itemHelmet1: "PROBE HELMET", moveHint: "PROBE MOVE" } });
    expect(game).toContain("PROBE TITLE");
    expect(game).toContain("PROBE HELMET");
    expect(game).toContain("PROBE MOVE");
    expect(game).not.toContain('"LEATHER CAP"');
  });
  for (const target of targets) {
    it(`compiles the game for ${target}`, async () => {
      const configuration = await loadBuildConfiguration(configPath);
      const game = await build(configuration, { configPath, target, readability: 0 });
      expect(game).toContain("EIGHT BITS BELOW");
      expect(game).not.toContain("ASSERT");
      if (target === "vic20") {
        expect(game).not.toContain("P HERO");
        expect(game).not.toContain("P PLAYER");
      } else if (target === "spectrum") {
        expect(game).toContain("P HERO");
        expect(game).not.toContain("P PLAYER");
      } else {
        expect(game).toContain("P PLAYER");
        expect(game).not.toContain("P HERO");
      }
    }, 120_000);

    for (const module of modules) {
      it(`compiles ${module} native rule tests for ${target}`, async () => {
        const configuration = await loadBuildConfiguration(configPath);
        const tests = await build({
          ...configuration,
          testMode: true,
          ...(screenModules.includes(module) ? { testScreenOutput: true } : {}),
          files: [...configuration.files, `tests/${module}-tests.mbas`]
        }, { configPath, target, readability: 0 });
        expect(tests).toContain("META CONTROL PROGRAM");
      }, 120_000);
    }
  }
});
