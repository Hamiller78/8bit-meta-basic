---
name: metabasic-app
description: Develop and test applications written in MetaBASIC using the project's sources, bundled language documentation, and installed MetaBASIC tools.
---

# Develop a MetaBASIC application

1. Read the project's `metabasic.json`, affected source modules, and tests. Use
   the [programming guide](../../../.metabasic/docs/programming-guide.md),
   [language reference](../../../.metabasic/docs/language-reference.md), and
   [targets](../../../.metabasic/docs/targets.md) for source syntax and platform
   restrictions. Generated native BASIC is not MetaBASIC source syntax.
2. Keep the project's module order and target requirements intact. Add explicit
   `USES` declarations where a module accesses another module's declarations, and
   add new source modules to the project's ordered `files` list when applicable.
3. Add focused tests in `tests/` for changed behavior. Initialize shared state,
   use supported test facilities for deterministic inputs, and keep tests practical
   on slow target machines. Do not invent language features or target capabilities.
4. Use **MetaBASIC: Build Project** and **MetaBASIC: Launch Tests** in VS Code, or
   the corresponding scripts in the installed MetaBASIC tool directory if available.
   This application repository does not necessarily contain Node, npm scripts,
   emulators, or the MetaBASIC compiler checkout. Ask for the tool location when it
   cannot be determined; do not claim a test ran based on compilation alone.
5. For each native test run, require a fresh capture with the completion banner,
   test counts matching the selected tests, zero failed tests and assertions, and
   a free-memory value. Report failures, missing or incomplete captures, and
   unavailable targets explicitly. See the [running guide](../../../.metabasic/docs/running-programs.md).

The reference documents are snapshots supplied with the project. Consult the
installed tool version or the upstream MetaBASIC project when they disagree.
