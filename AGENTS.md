# AGENTS.md

Instructions for coding agents working in this repo. It is the example code for the fullstack.school
article "Is node:sqlite ready for production on Node 26?" (https://fullstack.school/node-sqlite/).

- Node 26.11 or later runs the TypeScript in `src/` and `test/` directly: no build step. Imports use the
  `.ts` extension, and only type syntax Node can strip is allowed (`erasableSyntaxOnly`).
- `npm run check` runs the type check, Biome and the tests. Run it before you finish.
- The README is checked in CI against the fullstack.school README standard
  (https://github.com/fullstack-school/example-kit). Code blocks marked `<!-- include: file#region -->` are
  copied from the `#region` markers in the source: change the source, then run
  `npx --yes -p github:fullstack-school/example-kit check-readme --fix`.
- Runtime dependencies are Express and better-sqlite3 only: the article compares the driver with node:sqlite.
- `agents/` is six Claude Code builds kept as written. Do not edit, format or fix them.
