# Running generated programs

Use this guide for emulator/device setup, loading, host capture, and runtime
troubleshooting. The [toolchain reference](toolchain.md) owns command options,
configuration fields, packaging, and artifacts. [Targets](targets.md) describes
BASIC dialects and machine capabilities.

Procedures are labelled by evidence:

- **Verified:** repeated successfully on the named emulator or physical device.
- **Documented:** taken from tool/device documentation but not repeated here.
- **Expected:** inferred from compatible formats; still requires a hardware test.

Keep emulator/device version, host OS, video mode, and relevant settings with each
verification record. Historical success is evidence for that setup, not a claim
that every current suite passes on every host.

## Before launching

Install the selected emulator and packaging tools. Start from
`scripts/tools.example.json`, create the ignored local configuration, and set paths
for this machine. Its field definitions are in
[Local tool configuration](toolchain.md#local-tool-configuration).
Emulator arguments must enforce the intended model, ROMs, memory expansion, and
video standard; descriptive computer metadata alone does not set them.

The scripts supply command-line arguments. Manual profiles, host-device mappings,
and installed ROMs may still be required as described below. Close an old emulator
or request `--restart` when switching programs; check the actual result if an
existing instance interferes. General launcher options are documented in
[Emulator launch commands](toolchain.md#emulator-launch-commands).

## Apple II / AppleWin

For an ordinary application, configure the `apple2` target in the tool
configuration with the AppleWin executable (`path`), a DOS 3.3 system disk with
an existing `HELLO` program (`dosDisk`), an AppleCommander Windows executable or
JAR (`appleCommander`), and the accepted AppleWin INI (`acceptedConfig`). Download
`ac-windows-amd64-16.0.exe` from the [AppleCommander 16.0 release](https://github.com/AppleCommander/AppleCommander/releases/tag/16.0)
and select it directly: it is a command-line tool, not an installer, and does not
need Java. For a JAR, optionally set `javaPath`; otherwise `java` on PATH is used.

In the VS Code extension, choose **Set up AppleWin…** after selecting the emulator.
AppleWin opens with separate settings; review its license and close it,
then save the overview. The extension keeps the resulting INI and fills in
`acceptedConfig`. Existing configured INI files remain usable. Standalone CLI
configuration still requires the `acceptedConfig` path explicitly.

Keep AppleCommander, the accepted INI, and the source disk outside `build/` so that
clearing generated output does not remove them. The ignored `local-tools/`
directory is available for machine-local tools and configuration. Then launch, for example:

```text
npm run launch:apple2 -- --source examples/array-demo.mbas
```

`--project` and `--build-config` select other inputs, including paths outside the
compiler checkout. Each launch creates its own boot disk and INI under
`build/temporary/applewin/`, leaving the configured disk and INI unchanged. Printer output
is written to that launch's `printer.txt`. The launch enables AppleWin's
No-Slot Clock, which the Apple II `JIFFIES()` implementation requires. A successful ordinary process launch
does not establish that the BASIC program completed. For a captured test module:

```text
npm run launch:apple2 -- --project language-tests/instruction-suite --run-tests --module screen --printer-output --hidden
```

With `--printer-output`, the launcher waits for a complete summary, verifies the
selected test count and failures, and stops its emulator process. The capture and
disk remain in the launch directory. `--timeout` specifies the deadline in seconds
(default 180). Without capture, test launches remain open for inspection. The
launcher checks the tokenized program against the standard DOS 3.3 Applesoft
memory range before starting AppleWin; fitting the program alone does not ensure
that variables will fit at runtime. For project-wide test runs, `run-project-tests.mjs` runs separate test modules
across all targets, keeps separate captures, and checks their test identities
against the project source. A module that still does not fit is reported as
unverified. The complete instruction suite can
also exceed Apple II memory; use the per-module orchestrator below for full
conformance runs.

The experimental Apple II instruction-suite runner has been checked with AppleWin
1.32.1.0 and both native AppleCommander 16.0 and AppleCommander 1.8.0 with Java 17.
It copies a DOS 3.3 system disk for each module, replaces `HELLO` on the copy with
the tokenized runner, and captures slot-1 parallel-printer output. Supply the paths
to AppleWin, the system disk, AppleCommander, and an AppleWin INI file recording
acceptance of the installed version's license:

```text
npm run test:language:apple2 -- --emulator <AppleWin-x64.exe> --disk <DOS-system.dsk> --applecommander <AppleCommander.exe-or.jar> --accepted-config <applewin.ini>
```

Use `--hidden` to request a hidden AppleWin window, `--module screen` to select one module, `--profile debug` to select the debug
profile, `--model apple2p` to select the Apple II Plus instead of the default
enhanced IIe, `--test-screen-output` to execute screen output during tests, and
`--timeout 120` to change its deadline in seconds. Use `--test-screen-output`
for tests that inspect screen memory, such as the Eight Bits Below discovery and
turn tests. Debug and release
captures are kept separately. The runner writes independent disk copies, INI files, BASIC
listings and captures under `build/test-runs/applewin-suite/`. It does not modify the source
disk or the supplied configuration. AppleWin's About/license dialog appears for a
configuration without an accepted version; accept it interactively before supplying
that INI to the runner. The runner checks the completed summary against the number
of tests in each module. On 2026-11-23, all 11 modules passed in AppleWin 1.32.1.0
on Windows: 97 tests, 291 assertions, zero failures. Colour assertions reflect
requested values, not measured screen colours. Native sound, real keyboard input,
timer behavior and sequential disk files were not verified by that suite.
The user confirmed that `examples/joystick.mbas` responds to AppleWin's numeric
keypad joystick emulation. Configure joystick 1 on AppleWin's Input settings tab;
keyboard auto-centering returns the emulated stick to neutral on release.
After the keyboard-condition fix and an added expression test, a second complete
run on 2026-11-24 passed 98 tests and 293 assertions in the same configuration.
A later run after adding screen-coordinate and unseeded-randomization tests passed
100 tests and 297 assertions in that configuration.
The same 11 modules passed on the Apple II Plus configuration, with 100 tests
and 297 assertions; its captures are under `build/test-runs/applewin-suite/apple2-plus/`.
After adding a string-preservation screen test, all 11 modules passed again on
both models: 101 tests and 298 assertions per configuration.
The suite uses keyboard and clock substitutes and cannot verify real key input,
display glyphs, or the hardware clock. See [Targets](targets.md) for the II Plus
display and keyboard limitations.
The separate `npm run test:language:apple2:disk --` command accepts the same
emulator, disk, AppleCommander and accepted-configuration options and runs numeric
and string array disk round trips, file-existence checks and a deletion with
printer capture enabled. AppleWin 1.32.1.0 passed four tests and 17 assertions;
the runner also checked the disk catalogue to confirm a deleted file and a probed
missing file were absent. It pre-creates an empty file to test that case. The same
four tests and 17 assertions passed in both release and debug profiles.
With `--model apple2p`, the same disk probe passed four tests and 17 assertions
in release on the Apple II Plus, including the catalogue checks.
The runner uses the same disposable disk-copy workflow for this project.
AppleWin speaker WAV capture separately showed tones near C3 through C6 at their
requested durations. In a separate interactive AppleWin test the user heard all
four notes rise in pitch. Physical-hardware behavior remains unverified.
The normal (non-test-mode) `language-tests/apple2-clock-probe.mbas` program
checks the real clock alongside sound and DOS file operations. In AppleWin
1.32.1.0 on Windows it reported positive sound and disk deltas and restored the
saved value on both enhanced IIe and II Plus models. The test-mode instruction suite substitutes clock reads and does not
itself verify the hardware clock. AppleWin's emulated No-Slot Clock follows host
time, including while emulation is accelerated.
The separate `language-tests/apple2-display-probe.mbas` program checks real
screen character codes and a string disk round trip. AppleWin 1.32.1.0 returned
uppercase screen codes on II Plus and lowercase codes on enhanced IIe, while
the restored string retained lowercase on both. An interactive II Plus screen
check also showed the converted text, and Control-K and Control-J produced key
codes 11 and 10. Physical display, keyboard, and disk hardware remain unverified.

## KC 85/3 / JKCEMU

The experimental Windows launcher supports JKCEMU 0.9.9.1. Configure a `kc85`
entry as shown in `scripts/tools.example.json`, with `emulator.path` pointing to
the installed JAR and, if needed, `emulator.javaPath` pointing to `javaw.exe`.
For example, `npm run launch:kc85 -- --source examples/struct-demo.mbas --profile release`
builds the listing and starts JKCEMU with an isolated profile under
`build/temporary/jkcemu/`. The struct demo is also the default source when none is given.
By default the profile selects KC 85/3, starts BASIC, loads a
tokenized `.sss` file with JKCEMU AutoLoad, and enters `RUN`. Use `--type-in`
to enter the listing through AutoInput instead; this can take several minutes.
JKCEMU AutoInput cannot enter the native `ä`, `ö`, `ü`, or `ß` characters in
listings; use the default tokenized loader for programs containing them.
`--fast-load` explicitly selects the default loader. Neither path alters the
user's saved JKCEMU profile. The isolated profile includes an M011 RAM module
in slot 08 and activates it with `SWITCH 8 43` before starting BASIC. It also
includes an M021 joystick/Centronics module in slot 0C. In JKCEMU, use Alt and the arrow
keys for joystick 1, and Alt+Enter or Alt+F1 for fire; alternatively open
Extra → Spielhebel to use the on-screen controls. The launcher
reports process startup only.

For a cassette WAV, build with `npm run build:kc85 -- --source <file.mbas>
--profile release --no-tools --wav`. In JKCEMU, start BASIC, enter
`CLOAD"NAME"` using the cassette filename described in the
[toolchain reference](toolchain.md#kc-853-hc-basic-tokenizer), then play the WAV
through Extra → Audio/Kassette as cassette input. After the load finishes, enter
`RUN`. The WAV path is printed by the build. Playback on physical hardware has
not been verified. In JKCEMU 0.9.9.1, a generated multi-block WAV loaded through
`CLOAD`, and the data instruction module then passed with one test and seven
assertions.
In JKCEMU 0.9.9.1 on Windows, `examples/joystick.mbas` was checked with
programmatically injected joystick input, including directions, fire, a
diagonal with fire, and opposing directions. Physical controls have not been
verified.
To mirror an application's M021 printer output to a host file, add
`--capture-printer` to `npm run launch:kc85` (a JDK is required). The launcher
prints the path to the fresh `printer.txt` in that run's isolated directory;
the file is updated while the emulator runs. For example, launch
`examples/printer-output.mbas` with `--capture-printer`. The emulator's printer
manager remains available as usual. This option cannot be combined with
`--printer-output`, which captures the test runner's screen instead.
For audible `BEEP` output, enable sound in JKCEMU's audio settings. The user
heard `examples/kc85-beep-demo.mbas` with audio enabled in JKCEMU 0.9.9.1 on Windows.
The native `kc85-clock.mbas` regression also passed in JKCEMU 0.9.9.1 on
Windows with and without the M011; it exercises real clock reads and sound.
The user heard `examples/beep-demo.mbas` using the clock and confirmed its sound.
For an interactive keyboard check, run `npm run launch:kc85 -- --source
language-tests/instruction-suite/native/kc85-key-probe.mbas`; the probe retains
the last nonzero key code on screen. With JKCEMU 0.9.9.1 on Windows, interactive
arrow, Enter and Space presses matched the codes in [Keyboard input](targets.md#keyboard-input).
Function keys did not arrive as ordinary BASIC key events in that check.
The native `kc85-tape-probe.mbas` fixture tests a cassette save and load. In
JKCEMU's Extra → Audio/Kassette window, record cassette output before starting
the save, answer `N` to the native `VERIFY ?(Y):` prompt, save the recording,
then select it as cassette input before loading. An automated JKCEMU 0.9.9.1
round trip on Windows passed with numeric, integer, byte and string struct
fields; physical cassette hardware remains unverified.
A user observed the generated release `struct-demo.mbas` run through AutoInput
on JKCEMU 0.9.9.1 with KC 85/3 on Windows. The user also reported that the
single `data` instruction-suite test passed in an interactive run. Captured
instruction-suite results are described below. The typed-input fallback rejects
characters outside JKCEMU's documented AutoInput character set. A module that
compiles can be run interactively with
`npm run launch:kc85 -- --project language-tests/instruction-suite --run-tests --module data --profile release`;
inspect the on-screen result. Add `--printer-output --hidden` to use the fast
loader and capture the final screen instead. Despite the historical option name,
this uses JKCEMU's screen-text API, not a printer. It needs a JDK with Java source
file execution and saves each fresh capture in its isolated `build/temporary/jkcemu/`
run directory. `npm run test:language:kc85 -- --hidden` runs all instruction
modules sequentially; failures and unverified modules are reported separately.
On Windows with JKCEMU 0.9.9.1 and an M011 in slot 08, all eleven modules passed
in a sequential run with 91
tests and 276 assertions. Colour assertions track requested values and do not
inspect the rendered colours. Without expansion, the random module finished with
only 94 bytes free; with the launcher's M011 configuration and unsigned memory
reporting, it passed with 42,187 bytes free.

## Amstrad CPC / Caprice32

Configure a `cpc` target configuration using `scripts/tools.example.json` and set
`emulator.path` to Caprice32's executable. The installation needs its `cap32.cfg`,
ROMs, and resources beside the executable. `npm run launch:cpc -- --project <path>`
builds a CPC DATA disk and starts `MAIN.BAS`; the configuration file used for a run
is staged under `build/temporary/caprice32/` and does not modify the installed configuration.
The emulator's selected model must be a CPC 6128 with BASIC 1.1.
Interactive launches detach the emulator so it can continue after the launcher
exits. The launching environment must provide access to the interactive desktop
and allow detached processes to continue; a successful spawn alone does not
establish that the window is visible.
Caprice32 may require saving a modified disk image through its interface. Preserve
the saved image separately before rebuilding: the build refuses to overwrite an
image changed since it was generated. CPC sessions may run concurrently, but
rebuilding a disk used by another session or sharing a test capture can interfere
with that session. Run captured tests sequentially. On Windows, `--restart`
terminates matching emulator processes.

`npm run test:language:cpc` runs all instruction modules sequentially and requests
visible windows by default. Actual visibility depends on the launching environment
and emulator settings. Use `-- --config <path>` for a nondefault tool configuration. On Windows,
`-- --hidden` sets Node's `windowsHide` option, which suppresses a subprocess
console window but does not guarantee that the emulator's graphical window is
hidden. Other platforms currently reject the option.
Captures are saved under `build/transfer/printer/release/cpc/` per module.
The launcher adds a test-only error report and printer padding to flush Caprice32's
buffer; ordinary program disks are not instrumented. Caprice32 on Windows has been
used to run the instruction modules; verify the current captures for current results.

## Complete emulator test workflow

Follow [Run MetaBASIC emulator tests](../skills/run-metabasic-tests/SKILL.md) for
runner builds, launching, keeping the session alive, waiting, and accepting captured
results. Use [MetaBASIC testing](../skills/metabasic-testing/SKILL.md) for application
tests and [Add a MetaBASIC feature](../skills/add-metabasic-feature/SKILL.md) for
instruction-suite coverage. This guide supplies transport setup and troubleshooting.

## Test capture locations

The supplied configurations use these release capture locations. Replace `<name>`
with the source/project artifact name and `release` with the selected profile.
Configured path overrides take precedence; resolve the actual path before a run.

| Configuration | Transport | Capture |
| --- | --- | --- |
| `spectrum48` | Fuse ZX Printer text | `build/transfer/printer/release/spectrum48/<name>.txt` |
| `spectrum128` | Fuse ZX Printer text | `build/transfer/printer/release/spectrum128/<name>.txt` |
| `c64` | VICE user-port RS-232 | `build/transfer/rs232/release/c64/<name>.txt` |
| `vic20` | VICE user-port RS-232 | `build/transfer/rs232/release/vic20/<name>.txt` |
| `atari1` | Altirra H: shared directory, `H6:MCP.TXT` | `build/transfer/altirra_drive/MCP.TXT` |
| `atari2` | Atari800 H: shared directory, `H1:MCP.TXT` | `build/transfer/atari800_drive/MCP.TXT` |
| `agon` | File on the virtual SD card | `<sdcardPath>/MCP.DAT`; runtime errors in `<sdcardPath>/MCP.ERR` |
| `cpc` | Caprice32 printer | `build/transfer/printer/release/cpc/<name>.txt`; the instruction orchestrator saves each module separately. |
| `kc85` | JKCEMU screen-text API | `build/temporary/jkcemu/launch-<unique>/screen.txt`; the instruction orchestrator uses separate module output directories. |

The historical `--printer-output` launch flag enables the selected transport.
Capture fields and placeholders are defined in the
[toolchain reference](toolchain.md#emulator-fields). Shared Atari/Agon files are
reused across projects; preserve results before another launch clears them.
The sections below explain how each emulator reaches the selected file.

## ZX Spectrum with Fuse

Status: **manual loading partly verified; printer capture verified in Fuse 1.6.0
on Linux/aarch64**.

Configure the selected Fuse entry with its executable and explicit model arguments
(`--machine 48` or `--machine 128`). Keep packaging under `targets.spectrum.tools`
and model-specific arguments under the named configuration. For example:

```text
npm run launch -- spectrum48 --source examples/narf.mbas --restart
```

The tape argument receives the generated `.tap`. Include `-auto-play` when the
installed setup needs it; omit it if playback is already automatic. Use the manual
sequence if loading or startup is not automatic.

### Manual tape loading

1. Start Fuse with a compatible Spectrum model.
2. At the Sinclair prompt, enter `LOAD ""`.
3. Attach the generated `.tap` using the tape menu and start playback.
4. Enter `RUN` if the tape was saved without automatic start.

In the tested keyboard setup, `Tab` enters extended mode; German host layouts may
exchange Y and Z. Quote entry and exact tape-menu paths still need a reproducible
host-specific record. Fuse can be generous about tape timing, so repeat loading
on the physical The Spectrum separately before claiming hardware verification.

### Printer capture setup

Use `TEXT_PRINTER` for this Fuse setup. The selected configuration needs:

```json
"testArgs": ["--speed", "1000"],
"printerArgs": ["--printer", "--zxprinter", "--textfile", "{printerOutput}", "--graphicsfile", "{nullDevice}"]
```

`--zxprinter` is required by the verified 48K capture path. The graphics sink
prevents growth of Fuse's default `printout.pbm`; the
[placeholder reference](toolchain.md#placeholders) defines `{nullDevice}`.
These arguments replace manual printer setup for the verified configuration.
Test launches use the accelerated `testArgs` speed; normal runs retain their
ordinary speed. Choose a percentage suitable for the host.

The minimal verified experiment was a 48K program containing:

```basic
10 LPRINT "HELLO MCP"
20 GO TO 20
```

The host file updated while Fuse was running. Long runner lines can wrap at the
Spectrum text width. The Interface 1 receive-file path raised "Not yet implemented
on Win32" in the Windows experiment; its transmit path did not yield reliable live
text. Printer text capture remains the documented route.

On 2026-09-12, the focused San-Golpe character runner completed in Fuse 1.6.0 on
Linux/aarch64 with 2 tests passed, 46 assertions, and zero failures. The exact
manual tape-loading and physical The Spectrum procedures remain to be recorded.

## Atari 800XL with Altirra

Status: **direct tokenized loading is configured; a clean repeat record of the
broader loading procedure is pending. Minimal H: shared-directory capture is verified**.

Install Altirra with the intended ROM/BASIC profile. Configure `atari1` with the
executable and tokenized loading arguments (`/runbas {artifact}`). Packaging and
artifact selection are described in the
[toolchain reference](toolchain.md#atari-800xl-direct-tokenization).

```text
npm run launch:atari -- --source examples/narf.mbas --restart
```

This uses tokenized `.BAS` by default. A packaged file exposed through an available
disk/device can also be loaded in BASIC with `RUN "D:PROGRAM.BAS"`, or
`LOAD "D:PROGRAM.BAS"` followed by `RUN`. Use `LIST` to inspect it against the
readable listing. The [inspection tools](sources.md#conversion-and-inspection-tools)
can detokenize it for a round-trip comparison. Record the artifact, tool version,
ROM/profile, and host-device mapping when verifying this path.

### Manual loading from a data ATR

The generated ATR contains program files, not a bootable DOS system. To inspect
that artifact in Altirra:

```text
npm run launch:atari -- --source examples/narf.mbas --artifact atr --restart
```

Mount a bootable Atari DOS 2.5 disk as D1 and the generated program ATR as D2.
After cold boot, return to BASIC with `B. RUN CARTRIDGE` if necessary, then enter:

```basic
NEW
ENTER "D2:NARF.LST"
LIST
SAVE "D2:NARF.BAS"
RUN
```

Use the DOS-compatible filename actually staged by the build. On later boots,
`RUN "D2:NARF.BAS"` loads the saved tokenized program. Booting the data ATR alone
causes a boot error. If screen edges are cropped, inspect display size/overscan;
the logical text area can exceed the TV-safe visible area.

### Shared-directory capture setup

Configure Altirra's test profile with a writable Host device (H:) whose H1/H6 path
maps to the repository's `build/transfer/altirra_drive/`, or the selected configuration's
host directory. The runner uses `H6:MCP.TXT`; H6 translates Atari line endings into
host CR/LF. The launcher clears its configured host output before starting.

This H: mapping is a **manual Altirra setting**. A host path in JSON does not create
the emulator profile or install its Host device. Verify that the active profile
maps to the directory prepared by the launcher. Minimal Host-device capture is
verified; printer (`P:`) and serial (`R:`) hooks remain experimental alternatives.

## Atari 800XL with Atari800 7.x

Status: **launcher support present; repeat behavior checks for the installed
emulator and ROM set**.

Configure `atari2` with its executable and ROMs for an 800XL with BASIC. The
supplied argument template is:

```json
"args": ["-xl", "-pal", "-basic", "-H1", "{sharedDrive}", "-hreadwrite", "-run", "{artifact}"]
```

The corresponding `artifactArgs` entries retain those model/host-drive arguments
for the selected loading method. Launch with:

```text
npm run launch:atari800 -- --source examples/narf.mbas --restart
```

`-xl` and `-basic` select the BASIC environment. `-H1` maps the host directory and
`-hreadwrite` enables writes. Unlike Altirra's manual profile mapping, this adapter
passes the host-directory setup on the command line. For capture, retain the
supplied `shared-drive` selection and `H1:MCP.TXT` device specification; the
launcher clears `build/transfer/atari800_drive/MCP.TXT` before starting.

For empty capture, check that the active H1 directory matches the configured host
capture directory and is writable. Programs launched under these Atari profiles
also use the selected host data drive for data-file operations: mounting an ATR
by itself does not install a DOS `D:` handler. Artifact choices and selection among
named computers belong in the [launcher reference](toolchain.md#emulator-launch-commands).

## Commodore computers with VICE

Status: **C64 RS-232 capture verified in VICE 3.7.1 on Linux/aarch64; exact manual
loading still needs a repeat record. VIC-20 setup is supplied in configuration**.

Install VICE and configure `x64sc` for C64 or `xvic` for VIC-20. Retain the
[petcat packaging settings](toolchain.md#commodore-64-petcat).
The supplied `xvic` profile enables all conventional memory expansions with
`-memory all`, matching the expanded PRG layout. Use a project that supports the
VIC-20 display, such as Eight Bits Below:

```text
npm run launch:c64 -- --source examples/narf.mbas --restart
npm run launch:vic20 -- --project examples/eight-bits-below --restart
```

The supplied profiles autostart the packaged PRG. For manual loading, attach or
autostart `.prg` through VICE, then enter `RUN` if it loads without starting.
Use `LIST` to compare the tokenized program with the readable `.bas`. Record VICE
and petcat versions, loading method, and treatment of quotes/PETSCII when verifying
a new host setup.

### RS-232 capture setup

The supplied C64 and VIC-20 configurations select RS-232 with:

```json
"rs232Args": ["-userportdevice", "2", "-rsuserdev", "0", "-rsuserbaud", "2400", "-rsdev1", "{rs232Endpoint}", "-rsdev1baud", "2400"]
```

The launcher starts the capture helper and supplies its dynamic localhost endpoint.
In the VICE GUI, verify:

- Userport RS232/modem enabled and assigned to Serial 1.
- Baud rate 2400.
- Serial 1 shows `127.0.0.1:<port>`, not a literal placeholder or file path.
- `IP232` unchecked.

C64 BASIC device 2 uses this user-port route; ACIA/SwiftLink settings are separate.
`-userportdevice 2` selects the device in the verified VICE 3.7.1 setup; `-rsuser`
is ambiguous in that version and can make it exit before startup. Arguments must
match the installed VICE version. There is normally no need to enter the dynamic
port manually. The helper decodes received PETSCII into readable host text.

The supplied `testArgs: ["-warp"]` keeps tests accelerated after autostart.
`-autostart-warp` accelerates loading only. Keep serial baud rate at 2400 regardless
of warp speed. Printer capture hooks remain available, but printer-to-file behavior
varies by VICE version/settings and is not the preferred documented route.

For an empty file, inspect startup errors and the actual endpoint/device selection.
A listening helper alone does not establish a VICE connection. Use the
[execution skill](../skills/run-metabasic-tests/SKILL.md) to check fresh output and
accept results. For the expanded VIC-20, use the instruction-module orchestrator
listed in the [toolchain reference](toolchain.md#language-conformance-suite), since
a monolithic suite consumes essentially the whole BASIC area.

On 2026-09-12, the focused San-Golpe character runner completed in VICE 3.7.1 on
Linux/aarch64 with 2 tests passed, 46 assertions, and zero failures. That run used
the former `--font mixed` spelling, now `--font lowercase`; current runners inherit
the project setting.

## Agon Light with Fab Agon Emulator

Status: **tokenized launch, German San Golpe intro, and the then-current 50-test
instruction suite verified in Fab Agon Emulator 1.2.5 with BBC BASIC ADL 1.03**.

Put `bin/bbcbasic24.bin` on the selected virtual card. MetaBASIC checks for it before launch. The emulator runs from its executable folder by default; `workingDirectory` can override this for an existing custom setup. This backend uses the ADL
1.03 interpreter; its capabilities are described in [targets](targets.md#agon-light).
Configure Fab Agon's executable, working directory, virtual card path, and
`--sdcard {sdcard}` argument. Launch with:

```text
npm run launch:agon -- --project examples/san-golpe --language de --restart
```

The launcher stages the tokenized program and writes `autoexec.txt` on that card:

```text
LOAD bin/bbcbasic24.bin
RUN . /metabasic.bbc
```

The selected card must be writable. The launcher replaces the staged program and
`autoexec.txt`; keep personal card files under other names. Test launches also
clear `MCP.DAT` and `MCP.ERR` and install an error trap. Ordinary runner output is
written to `MCP.DAT`; an unexpected BBC BASIC error writes its number and generated
line to `MCP.ERR`. Inspect both when diagnosing a run.

For a physical Agon, copy `.bbc` onto SD and use the same interpreter `LOAD`/`RUN`
sequence with the chosen filename. Keep `.bas` for inspection rather than relying
on the plain-text loader to accept UTF-8. Encoding and tokenization belong in the
[toolchain reference](toolchain.md#agon-bbc-basic-tokenizer).

## The C64 Mini

Status: **physical device available; detailed loading procedure unverified here**.

Expected procedure: copy `.prg` to a FAT32 USB stick, open it with the Mini's media
browser, and select a mode providing BASIC/keyboard support. Record firmware,
filename restrictions, companion configuration flags, and the keyboard/controller
and USB-hub arrangement before treating this as verified guidance.

## THEVIC20

Status: **deployment artifacts implemented; physical-device verification pending**.

Copy the generated `.prg` and matching `.cjm` into the same directory on a FAT32
USB stick. They must have exactly the same base name, such as `game.prg` and
`game.cjm`, for THEVIC20 to associate the configuration with the program.

Use the generated sidecar so that model, video standard, expansion memory, and
joystick settings accompany the program. The runtime layout must match the compiled
PRG; ordinary builds do not target unexpanded memory. CJM contents, supported
memory aliases, and fields for producing another layout are defined in
[THEVIC20 deployment settings](toolchain.md#thevic20-deployment-settings).

## The A400 Mini

Status: **physical device available; direct tokenized-BASIC and listing-import
procedures need verification**.

Potential inputs include a device-managed ATR, generated ATR, staged `.LST`, or
tokenized `.BAS`. Early testing suggests the carousel can start `.BAS` programs but
not `.LST` listings; treat that as an observation requiring a clean repeat rather
than a general format guarantee. Where the device manages its own ATR, copy the
staged DOS-compatible `.LST` or `.BAS` into it instead of nesting the generated `.atr`.

Record firmware, how BASIC is selected, accepted formats, raw `.BAS` loading,
file-copy steps, keyboard layout, and USB-hub behavior.

## Test record template

```text
Date:
Host operating system:
Emulator/device and version:
Target model/video standard:
Meta-BASIC commit:
Build command:
External tools and versions:
Generated artifacts:
Loading steps:
Result:
Quirks/failures:
Verification status changed to:
```
