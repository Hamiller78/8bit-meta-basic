# MetaBASIC VS Code Extension

This is the first small Visual Studio Code shell around the existing MetaBASIC tools.

Implemented so far:

- Registers `*.mbas` files as the `metabasic` language.
- Adds basic TextMate syntax highlighting.
- Adds commands that call the existing build and launch scripts through a dedicated `MetaBASIC` output channel.
- Turns compiler errors in `file:line:column: message` format into VS Code Problems diagnostics.
- Includes the compiled MetaBASIC compiler and helper scripts when packaged as a `.vsix`.
- Creates projects and modules, and copies bundled examples into new project folders.

After installing or updating a VSIX, run **Developer: Reload Window** in VS Code
to activate its language grammar and bundled tools. Highlighting covers the
language's keywords, built-in functions, constants, comments, strings, and numeric
literals. Completion suggestions and hover documentation are not implemented yet.

Current commands:

- `MetaBASIC: New Project...`
- `MetaBASIC: New Module...`
- `MetaBASIC: Create Project from Example...`
- `MetaBASIC: Build Project`
- `MetaBASIC: Build Target...`
- `MetaBASIC: Deploy Project`
- `MetaBASIC: Deploy Target...`
- `MetaBASIC: Build Tests`
- `MetaBASIC: Launch Project`
- `MetaBASIC: Launch Target...`
- `MetaBASIC: Launch Tests`

New Project asks for a parent folder and a new project name, then creates the
standard source, test, and configuration files. New Module adds source and test
files to the active project; add `USES` declarations where required. Create Project
from Example lists bundled single-file examples and projects and copies the
selection to a new folder. Flat multi-file examples are adapted to the conventional
`source/` layout. Existing destination folders are not overwritten. If a copy or
scaffold fails partway through, the new folder may contain partial output.

Examples retain their own screen and target requirements; use Build Target when
an example does not fit every standard target. Bundled examples omit generated
build files and machine-local tool configuration.

For example, `MetaBASIC: Build Project` runs a compiler-only build:

```text
npm run build:all-targets -- --project <workspace-folder> --profile <profile> --out-dir <workspace-folder>/build --no-tools
```

`MetaBASIC: Deploy Project` runs the same build without `--no-tools`, so configured tools such as `bas2tap`, `petcat`, or the Atari tokenizer can create emulator/device artifacts. VIC-20 deployment produces both the tokenized `.prg` and its same-named THEVIC20 `.cjm` memory/joystick configuration.

Build and deploy target commands select a compiler target, including Agon Light
and the experimental KC 85/3 and Apple II targets. Project-wide builds use the
standard target list; select an experimental target explicitly to build it.
Deploy prepares artifacts; it does not copy them to physical hardware.

`MetaBASIC: Launch Target...` selects a named computer with a configured emulator
path from the project's tool configuration. `Launch Project` launches configured
computers, subject to the Atari selection setting. A launcher completing means it
started the emulator; inspect the emulator or its capture to verify execution.

The Amstrad CPC target builds a `.dsk` image and can launch a configured Caprice32
installation. CPC device and language limitations are described in [targets](../docs/targets.md#amstrad-cpc).

The experimental Apple II target can build and launch ordinary programs in
AppleWin when its DOS disk, AppleCommander, emulator and accepted configuration
are supplied as described in the [running guide](../docs/running-programs.md#apple-ii--applewin).
The extension can launch AppleWin tests; enable `metabasic.mirrorTestOutput` to
capture and verify their results through the emulated printer.

Build artifacts are written below the open project folder, for example:

```text
<workspace-folder>/build/debug/spectrum/<project-name>.bas
```

`MetaBASIC: Launch Tests` runs the equivalent launch script with `--run-tests`, and can optionally mirror test output to the configured target device. A completed command does not by itself establish that all native tests passed; check the fresh captures and their summaries.

When a build command fails because of a MetaBASIC source error, the extension parses compiler output and adds entries to VS Code's Problems panel. Selecting a problem jumps to the reported `.mbas` source location.

## Try It During Development

1. Open this repository in VS Code.
2. Open the `vscode-extension` folder as the extension development folder, or use VS Code's extension host launch flow from this folder.
3. In the Extension Development Host, open a conventional MetaBASIC project folder with:

```text
source/
tests/
```

4. Run `MetaBASIC: Build Project` from the command palette.

Packaged `.vsix` builds use the bundled compiler tools by default. If you want to test against a local checkout instead, set:

```json
{
  "metabasic.toolRoot": "C:/Users/Knees/source/repos/8bit-meta-basic"
}
```

Converter and emulator paths are still local machine configuration. Put them in `metabasic-tools.json` in the open project folder, or point `metabasic.toolConfig` at another JSON file using the same shape as `scripts/tools.example.json`. A project-local `tools.local.json` is also accepted as a compatibility fallback. Launch and deploy commands need this configuration because the extension cannot know where Fuse, Altirra, VICE, `bas2tap`, `petcat`, or the Atari tokenizer live on your machine.

Within the extension, relative host paths in the tool configuration resolve
against the selected project folder. Absolute paths remain unchanged. The Agon
`basicBinary` and `cardProgramName` fields remain relative to its SD card. The
standalone CLI continues to resolve relative paths against its working directory.
Literal paths in tool or emulator argument arrays are passed through unchanged.

When no tool configuration is found, launch commands report the project-local path they expected, for example `<workspace-folder>/metabasic-tools.json`.

## Settings

- `metabasic.toolRoot`: optional path to a MetaBASIC tool checkout for extension development. Leave empty to use bundled tools.
- `metabasic.toolConfig`: optional converter/emulator configuration JSON path. Relative paths are resolved from the open project folder. If empty, `metabasic-tools.json` in the project folder is used when present.
- `metabasic.profile`: `debug`, `balanced`, or `release`.
- `metabasic.runExternalTools`: compatibility setting; use the explicit Deploy commands to run external packaging tools.
- `metabasic.restartEmulators`: whether launch commands request an emulator restart. KC 85 uses isolated JKCEMU sessions and does not support this option.
- `metabasic.mirrorTestOutput`: whether launch test commands pass `--printer-output`.
- `metabasic.testOutputDevice`: `target-default`, `printer`, `text-printer`, `shared-drive`, or `rs232` when mirrored test output is enabled.
- `metabasic.atariEmulator`: restrict all-computer launches to `altirra`, `atari800`, or `auto` (prefer Altirra); `all` includes both when configured. The named-computer picker is independent of this setting.

## Next Milestones

- Add snippets for common MetaBASIC structures.
- Add tool configuration creation and setup guidance.
