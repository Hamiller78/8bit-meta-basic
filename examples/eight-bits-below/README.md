# Eight Bits Below

Press any key at the startup prompt. The program seeds its random-number
generator after the key press so emulator startup timing does not fix the seed.
The yellow `P` starts at the entrance. Use the direction keys on C64, VIC-20,
Atari, Agon, and KC 85/3, or Q/A/O/P (up/down/left/right) on Spectrum. Walk over floor
tiles (`.`), through doors (`+`), and back onto the entrance (`<`). On the
Apple IIe in AppleWin, use the arrow keys. The Apple II text display is
monochrome. Walls block
movement. The game has eight named dungeons. Reaching an exit (`>`) returns
the player to the village, where a short description introduces the next dungeon.
After the eighth exit the game ends in victory. Only the entrance room is revealed
at first. Stepping onto a shared door reveals the next room, including its
walls and doors. Discovered rooms stay visible; doors further away do not reveal
their rooms until the player reaches them. Every newly discovered room, including
the entrance room, spawns one red monster inside it. The first dungeon has rats;
each later dungeon adds a new type to the randomly selected pool. A cleared room stays cleared.
Atari uses the screen text colour
because its text mode does not support per-cell colours.

To play on the configured Apple IIe in AppleWin:

```text
npm run launch -- apple2 --project examples/eight-bits-below --profile release
```

AppleWin's **Ctrl+3** enables full-speed emulation, which makes dungeon
generation and turns quicker; **Ctrl+1** returns to approximately 1 MHz. These
are emulator controls, not game keys. Press any game key at the title to start.

The dungeon has a `<` entrance on its left wall and a `>` exit on its right wall.
Both use independently selected random rows, excluding the corners. Splitting
walls place an extra door in front of any existing opening they would block,
so adjacent rooms stay connected through doors rather than gaps in their walls.

Room coordinates and dimensions use integer fields (`x%`, `y%`, `width%`, and
`height%`). Every generated room starts with `isDiscovered% = FALSE`, including
when replacing a previous dungeon. Entrance placement and movement onto door
tiles discover rooms using `DiscoverRoomAt(row, column)`. This boundary-only
lookup reveals at most one new room
per call. `DrawDungeon()` clears the map area and redraws only discovered rooms,
preserving the controls below it. Dungeon parameters and
temporary coordinates use integers too; `FOR` counters remain ordinary numeric
variables because Meta-BASIC does not support integer loop variables yet.

`DrawRoom(roomIndex)` prints one room at its dungeon coordinates, including its
surrounding walls, doors, entrance, or exit. It reads the existing map and leaves
the discovery flag untouched. The dungeon helper `RevealRoomAt` marks and draws
one new room and returns its index (or -1). `DiscoverRoomAt` in the character
module uses that result to spawn a monster and redraw the living monsters.

Combat uses the same `character` struct for the player and monsters. Each
room owns one monster slot. A room selects uniformly among the monster types
unlocked by the current dungeon: the first dungeon has rats, the second rats and
bats, and the eighth all eight types. Their stats are:

| Dungeon unlocked | Monster | Symbol | Health | Armor | Attack dice | Speed |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Rat | R | 2 | 0 | 1 | 1 |
| 2 | Bat | B | 2 | 0 | 1 | 2 |
| 3 | Imp | I | 3 | 0 | 1 | 1 |
| 4 | Skeleton | S | 4 | 1 | 1 | 1 |
| 5 | Orc | O | 5 | 1 | 2 | 1 |
| 6 | Wolf | W | 6 | 1 | 2 | 2 |
| 7 | Ogre | G | 8 | 2 | 2 | 1 |
| 8 | Demon | D | 10 | 2 | 3 | 2 |

`activeMonsterCount%` tracks living monsters. Spawn placement scans the room
interior for an open tile, avoiding the player and other monsters. Selection on
dungeons after the first consumes one random number when a room is discovered.

`RollAttackDamage(attackDice, armor)` rolls one six-sided die per attack die.
1–3 miss, 4–5 count as ordinary hits, and 6 counts as a critical hit worth one
damage that ignores armor. Damage is `criticalHits + max(0, ordinaryHits - armor)`;
armor applies once per attack. Zero attack dice cause no damage and consume no
random values. `AttackMonster(monsterIndex)` applies the player's attack to that
monster; `AttackPlayer(monsterIndex)` applies that monster's attack to the player.
Health stops at zero. Dead characters cannot attack or receive another attack.
These helpers update stored characters directly because struct parameters are
copied. A defeated monster despawns and restores the map tile below it.

A successful player move or attack gives every living monster a turn. Attempting
to enter a hostile character's tile attacks instead of moving; even a killing
attack leaves the attacker in its old tile. Blocked moves and unrelated keys
do not advance the turn. Each monster moves up to its speed in cardinal steps,
favoring the axis with the greater distance to the player (horizontal on ties).
If blocked it tries the other axis toward the player. Walls, other monsters, and
undiscovered areas block movement; monsters do not search for detours. An attack
ends that monster's turn, including when speed points remain. Player death stops
all remaining actions and ends the game. Reaching the exit clears all old monsters,
increases base attack dice by one (announced in the village), preserves equipment and gold, and returns the player to the village.

Row 17 below the 16-row dungeon shows the latest attack, including the individual
dice in brackets, damage and remaining target health, `NO DMG`, or `DOWN`.
The latest player rolls are also kept above the controls, so a monster
counterattack does not erase them. For example, `ROLLS: 456` means the dice
rolled 4, 5, and 6. Attacks with more than three dice show `[...]` in the
short attack message; all player dice remain visible in the rolls line. Row 18 shows player health and gold or `GAME OVER`.
Row 19 shows the free BASIC memory in bytes sampled after the dungeon is drawn.
The value is a snapshot, not a continuously updated measurement. The exact meaning of
free memory depends on the target BASIC.
All three lines use the dungeon's 22-column width and are cleared before shorter
messages so old text cannot remain. Keeping them within the map width also
avoids Atari editor wrapping that can disturb the controls below.

On screens at least 32 columns wide, a column of `*` separates the legend
from the map, with a blank column on each side. The
32-column layout uses short labels for the map symbols, the most recently encountered or attacked monster and its stats, and the
hero's armor, attack dice, and speed. Screens of 40 columns or more also show
all six equipped items; long names are clipped to fit. Monster stats show current
health (H), armor (A), attack dice (D), and speed (S). The labels H, C, L, F,
M, and O mean head, chest, legs, feet, main hand, and off hand. Player stats
and items update when equipment changes. The 22-column VIC-20 uses the original
map and status layout without a legend.

Each dungeon has three treasures (`$`) in different rooms. A treasure appears when
its room is discovered; walk onto it to collect it once.
Each treasure contains 1 to 10 gold and a random item for one of six
slots: head, chest, legs, feet, main hand, or off hand. Each slot has three
strength tiers. Tier chances depend on the dungeon (each chest rolls independently):

| Dungeon | Tier 1 | Tier 2 | Tier 3 |
| --- | --- | --- | --- |
| 1 | 100% | 0% | 0% |
| 2 | 80% | 20% | 0% |
| 3 | 60% | 40% | 0% |
| 4 | 50% | 40% | 10% |
| 5 | 40% | 40% | 20% |
| 6 | 30% | 40% | 30% |
| 7 | 20% | 40% | 40% |
| 8 | 10% | 40% | 50% |

A better item automatically replaces the current item and a
message announces it; equal or weaker items are left behind. The player starts
with a tier-one sword. Equipment persists between dungeons and its bonuses are
added to the player's base armor, attack dice, and speed. Monsters drop nothing.

At the village, press up to visit the healer or down to enter the next dungeon.
The healer restores health to its maximum of 10, starting at 10 gold. Each
successful heal increases the price by 10 gold for the rest of the game.
Full-health players are not charged. Gold starts at zero and persists between dungeons. Player-facing
text is grouped under `texts/en/`; item names are in `items.json` and dungeon
descriptions in `dungeons.json`. Item names must fit their 16-character fields.

The combat tests use `SET_RND` sequences to exercise complete attacks
deterministically on every target.

Run native tests one module at a time to fit the Atari test runner in memory:

```text
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module dungeon --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module entrance --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module characters --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module campaign --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module legend --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module inventory --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module pickup --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module treasure --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module treasure-tier --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module dice --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module combat --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module attack-report --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module monster-report --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module monster-types --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module spawn --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module spawn-placement --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module spawn-revisit --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module pursuit --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module turns --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module roll-screen --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module exit --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module room-state --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module wall-doors --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module draw-room --test-screen-output --profile release --printer-output
npm run launch -- atari2 --project examples/eight-bits-below --run-tests --module discovery --test-screen-output --profile release --printer-output
```

Use the same module names with other configured target emulators.
The `draw-room`, `discovery`, `spawn`, `spawn-placement`, `spawn-revisit`, `turns`, `roll-screen`, and `exit` tests require `--test-screen-output` because they inspect actual
screen cells, including sentinels outside the room that must remain unchanged.
Stale-message checks inspect the right side of the 22-column status area.
