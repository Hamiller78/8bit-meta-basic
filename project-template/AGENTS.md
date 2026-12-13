# MetaBASIC project instructions

This is an application project for MetaBASIC, a language that compiles to BASIC
for classic computers. Preserve the project's target requirements and keep
generated BASIC useful for inspection and debugging.

Read `metabasic.json`, the relevant source files and tests before making changes.
For application work, follow the [MetaBASIC application skill](.agents/skills/metabasic-app/SKILL.md).
The bundled [programming guide](.metabasic/docs/programming-guide.md),
[language reference](.metabasic/docs/language-reference.md), and
[target reference](.metabasic/docs/targets.md) describe the language and machine
constraints. These are snapshots from the MetaBASIC version used to create this
project; check the installed version if behavior or documentation differs.

Use the MetaBASIC VS Code extension to build, deploy, launch, and run tests. Its
tools are installed separately from this project; do not assume this project has
the compiler repository's `npm` scripts or `scripts/` directory. Preserve user
files and local tool configuration. Do not commit generated `build/` output or
machine-specific paths. Do not commit or publish unless explicitly requested.

For behavioral changes, build and run the relevant tests on available configured
computers. Check complete native captures and report unavailable or incomplete
runs; successful compilation alone does not establish that a program ran.
