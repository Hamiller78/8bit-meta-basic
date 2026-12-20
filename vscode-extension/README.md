# MetaBASIC VS Code Extension

This is the first small Visual Studio Code shell around the existing MetaBASIC tools.

Implemented so far:

- Registers `*.mbas` files as the `metabasic` language.
- Adds basic TextMate syntax highlighting.
- Adds commands that call the existing build and launch scripts through a dedicated `MetaBASIC` output channel.
- Turns compiler errors in `file:line:column: message` format into VS Code Problems diagnostics.
- Includes the compiled MetaBASIC compiler and helper scripts when packaged as a `.vsix`.
- Creates projects and modules, and copies bundled examples into new project folders.
- Creates or updates project tool configuration and helps select installed tools.

After installing or updating a VSIX, run **Developer: Reload Window** in VS Code
to activate its language grammar and bundled tools. Highlighting covers the
language's keywords, built-in functions, constants, comments, strings, and numeric
literals. Completion suggestions and hover documentation are not implemented yet.

Command Palette entries:

- `MetaBASIC: New Project...`
- `MetaBASIC: New Module...`
- `MetaBASIC: Create Project from Example...`
- `MetaBASIC: Build, Launch and Test...`

**Build, Launch and Test** opens a grid of deploy-ready computers from the active
tool configuration. A computer appears when its emulator, required packaging tools,
and required launch files are configured and exist. Configure Tools and refresh to
add others. This is a configuration check, not a guarantee that a tool or emulator
will run successfully. No target selection is stored in the project.

When opened, the input selector lists workspace folders and the active saved local
`.mbas` file. Choose a project or file there, or use **Choose file…** to browse for a
local `.mbas` file. With nothing open, the dialog starts empty and you can choose
a file. Switch inputs without closing the dialog; results for each input remain
available while the panel stays open. Input selection is disabled while a run is
in progress.

Select **Build BASIC**, **Prepare**, **Launch**, or **Tests** in a row to rerun
that action. Prepare includes the target's tokenization and packaging steps;
launching starts the emulator but does not verify the program. Tests build and run
separate test runners for the project's test modules and verify their captures. Each
action rebuilds its required inputs before running. **Run all tests** prepares the
displayed computers, then tests up to four independent computers at once by default.
Runs sharing an emulator, target, executable, capture path, virtual drive or serial
port remain sequential.
Set `metabasic.maxParallelTests` to any positive integer to change the limit. Test modules
within a computer still run sequentially. The grid shows queued, running, completed
and skipped stages during a run. While tests run, each target shows its current module number and elapsed time; the activity line also names the module. If the project contains no tests it only prepares
the computers. It does not launch the regular application. Results and details
remain available while the panel is open. They are marked stale when project files
or relevant settings change, including unsaved editor changes. Output and diagnostics remain available in the
MetaBASIC output channel and Problems panel. Test emulator visibility follows the
`metabasic.hideTestEmulators` setting.

While a dashboard action is running, **Abort** stops its active work and skips
queued stages. Test runners stop the emulator and capture helper processes they
started; completed results remain visible. If the extension cannot confirm that
all subprocesses stopped, it reports that cleanup is unverified so you can check
the output and emulator windows.

For a selected file, the dialog compiles it directly and writes artifacts under a
`build` folder beside it. Tool paths use the workspace
configuration when the file belongs to a workspace; otherwise they use the shared
configuration or an override relative to the file's folder. The editor context menu
also offers **Build and Launch File**, which opens the same dialog with the active
file selected. The test column is omitted for single-file programs and for projects
with no tests; **Prepare all** then prepares the program for each displayed computer
without starting an emulator.

The previous individual build, deploy and launch command IDs remain available for
existing keybindings and integrations; they are hidden from the Command Palette.

New Project asks for a parent folder and a new project name, then creates the
standard source, test, and configuration files. New Module adds source and test
files to the active project; add `USES` declarations where required. Create Project
from Example lists bundled single-file examples and projects and copies the
selection to an empty folder, or creates a named subfolder when the selected parent
is not empty. Flat multi-file examples are adapted to the conventional `source/`
layout. Existing files are not overwritten. After creation, choose **Open Project**
from the notification to switch to it. If a copy or
scaffold fails partway through, the new folder may contain partial output.

New projects and copies of examples also include `AGENTS.md`, an application
skill under `.agents/skills/`, and a snapshot of the MetaBASIC reference docs under
`.metabasic/docs/`. These help coding agents work without a compiler checkout.
Existing example-specific agent files are preserved. The reference snapshot reflects
the installed MetaBASIC tools at creation time; it does not update automatically.

Examples retain their own screen and target requirements; select a target's Build
BASIC action when an example does not fit every standard target. Bundled examples omit generated
build files and machine-local tool configuration.

For example, the legacy `MetaBASIC: Build Project` command runs a compiler-only build:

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
installation. CPC device and language limitations are described in [targets](https://github.com/Hamiller78/8bit-meta-basic/blob/main/docs/targets.md#amstrad-cpc).

The experimental Apple II target can build and launch ordinary programs in
AppleWin when its DOS disk, AppleCommander, and emulator are supplied as described
in the [running guide](https://github.com/Hamiller78/8bit-meta-basic/blob/main/docs/running-programs.md#apple-ii--applewin).
`MetaBASIC: Launch Tests` captures AppleWin test results through the emulated printer.
For setup, select a DOS 3.3 system disk containing a `HELLO` program, such as
`DOS 3.3 System Master - 680-0210-A.dsk`; a blank disk cannot boot the program.
The launcher copies the selected disk before modifying it.
When that System Master is beside the selected AppleWin executable, the setup
overview fills in its path automatically if no disk has already been selected.

Build artifacts are written below the open project folder, for example:

```text
<workspace-folder>/build/debug/spectrum/<project-name>.bas
```

`MetaBASIC: Launch Tests` builds and runs the tests on each selected configured computer, one at a time. The MetaBASIC output channel reports PASS, FAIL, or UNVERIFIED for each computer, with test and assertion counts and the location of the saved capture. A run is verified only when its fresh capture has a completion banner and a complete summary matching the generated test count. A missing capture, incomplete summary, launch error, or timeout is reported as unverified. Captures and build products are kept in the project's `build/test-runs/` directory. The command stops the emulator processes it starts; it does not restart existing emulators. To reduce memory use on each computer, the command runs multiple test files by module, keeps separate captures, and verifies that all original tests were covered. Each module includes its own test files and all project source. `GLOBALS` fixtures apply only to tests in their own module, whether runs are combined or separate; helpers from other test modules are not included. Keep fixtures and their tests together in the same test module; reusable application helpers can live in project source. Tests defined in shared source files may run more than once; such a result is reported as unverified rather than counted as a pass. Configured transfer paths are used for capturing and can be shared with other runs, so avoid running tests concurrently against the same paths.

When a build command fails because of a MetaBASIC source error, the extension parses compiler output and adds entries to VS Code's Problems panel. Selecting a problem jumps to the reported `.mbas` source location.

## Try It During Development

1. Open this repository in VS Code.
2. Open the `vscode-extension` folder as the extension development folder, or use VS Code's extension host launch flow from this folder.
3. In the Extension Development Host, open a conventional MetaBASIC project folder with:

```text
source/
tests/
```

4. Run `MetaBASIC: Build, Launch and Test...` from the Command Palette and choose a stage.

Packaged `.vsix` builds use the bundled compiler tools by default. If you want to test against a local checkout instead, set:

```json
{
  "metabasic.toolRoot": "C:/Users/Knees/source/repos/8bit-meta-basic"
}
```

Open **MetaBASIC: Build, Launch and Test...** and select **Configure Tools** to set
up tools once for your VS Code profile.
You can run it without a project open. The overview groups the packaging tools,
emulators, and support files in expandable target sections, explains what each is used for, and gives
location hints and project links where available. Type a
path or use its Browse button, then select Save; Cancel closes the overview without
changing the configuration. Saving without paths creates the unconfigured template.
Each section shows whether its fields are empty, partial, complete, being checked,
or need attention. Configured paths must exist and have the expected file or folder
type; the Agon SD card must also contain the configured BBC BASIC binary. Invalid
paths are marked beside the affected field. Java fields count as ready when the
selected JAR starts with the configured Java or the Java found on PATH; native
AppleCommander does not need Java. The Java check runs the JAR with `--version`.
Other checks do not start the tools or verify disk contents, so a complete section
does not guarantee that deployment will succeed. Select **Recheck** if files have
changed outside the dialog.
The C64 and VIC-20 normally share a single petcat selection; configurations with
different petcat paths retain separate selections.
For Apple II, select the AppleWin executable and choose **Set up AppleWin…**.
Review AppleWin's license, close AppleWin, then select Save. The extension
keeps its own setup file; repeat this step after updating AppleWin if needed.
Rerun the command to update paths without replacing other settings. Cancelling a
location picker leaves that entry unchanged; save any unsaved JSON editor changes
before running setup.

By default the configuration is stored in the extension's VS Code profile storage
and shared by projects. An explicit `metabasic.toolConfig` takes precedence; it can
point to a project-relative or absolute JSON path. Existing project-local
`metabasic-tools.json` and then `tools.local.json` files also take precedence over
the shared configuration for compatibility. Configure Tools edits whichever of
these configurations applies to the open project. Open a project without an override,
or close the project, to edit the shared configuration. These files can contain
machine-specific paths; keep them out of source control when appropriate.

The bundled template contains configuration only: setup does not install or
bundle emulators, Java, ROMs, or external packaging tools. Built-in Agon and
KC 85 tokenizers and CPC disk packaging do not require external packaging tools.
Choose files compatible with the supplied command arguments and adjust the JSON
for your installed versions and machine setup. In particular, Altirra's H: host
device mapping must also be configured inside Altirra; see the
[running guide](https://github.com/Hamiller78/8bit-meta-basic/blob/main/docs/running-programs.md#atari-800xl-with-altirra).

Within the extension, relative host paths in the tool configuration resolve
against the selected project folder. Absolute paths remain unchanged. The Agon
`basicBinary` and `cardProgramName` fields remain relative to its SD card. The
standalone CLI continues to resolve relative paths against its working directory.
Literal paths in tool or emulator argument arrays are passed through unchanged.

When no tool configuration is found, launch commands report the shared path they expected. Open the dashboard and select **Configure Tools** to create it.

## Settings

- `metabasic.toolRoot`: optional path to a MetaBASIC tool checkout for extension development. Leave empty to use bundled tools.
- `metabasic.toolConfig`: optional converter/emulator configuration JSON override. Relative paths are resolved from the open project folder. Existing project-local configuration takes precedence over shared profile configuration.
- `metabasic.profile`: `debug`, `balanced`, or `release`.
- `metabasic.runExternalTools`: compatibility setting; use Prepare in the dashboard to run external packaging tools.
- `metabasic.restartEmulators`: whether launch commands request an emulator restart. KC 85 uses isolated JKCEMU sessions and does not support this option.
- `metabasic.mirrorTestOutput`: whether build test commands mirror test output. Launch Tests always captures output.
- `metabasic.testOutputDevice`: `target-default`, `printer`, `text-printer`, `shared-drive`, or `rs232` for test output. Device overrides must be supported by the selected computer; use `target-default` for KC 85 and Agon.
- `metabasic.hideTestEmulators`: request hidden emulator windows during Launch Tests (default `false`; actual hiding depends on the emulator and host).
- `metabasic.testTimeoutSeconds`: maximum time to build, launch, and receive a complete test capture per computer (default 180 seconds).
- `metabasic.atariEmulator`: restrict all-computer launches to `altirra`, `atari800`, or `auto` (prefer Altirra); `all` includes both when configured. The named-computer picker is independent of this setting.

## Next Milestones

- Add snippets for common MetaBASIC structures.
- Improve discovery and verification of external tool installations.
