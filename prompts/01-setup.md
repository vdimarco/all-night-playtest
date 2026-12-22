Read SPEC.md. It is the plan for this repo. This is prompt 1 of 10: project setup only, no features yet.

Set up:
- A TypeScript project for Node 22.18 or newer, using ES modules and the built-in node:test runner. Strict TypeScript. Scripts: `npm test`, `npm run typecheck`, `npm run check` (both).
- MIT license, copyright 2026 Vaughn DiMarco.
- .gitignore covering node_modules, dist, .env and the whole night/ folder (scratch space: the game clone, logs and films live there).
- GitHub Actions CI on push and pull request, Node 22, `npm ci` then `npm run check`. Pin action versions and give the workflow read-only permissions.
- Add the npm package @future-agi/omega-core (not @omega/core, which is a different project) and read its type declarations in node_modules so later prompts can use the real API. Write one small test that imports createWorkQueue and shows that a queue opened on a file path can be reopened with its jobs still there.
- A short README stub that says what the project is and points to SPEC.md. Prompt 10 writes the full README.

Facts:
- This machine runs Node 26; CI runs Node 22. Both must pass.
- The game is already cloned at night/game. Do not change anything in night/.
- Keep dependencies few. SonarQube Cloud analyses this repo, so keep functions small and avoid duplicated code.

Do not commit or push. Run `npm run check` at the end and report its result, plus which omega-core exports you found for: the work queue, workflows and checkpoints, agents, SubagentSupervisor, createShellSubagentProfile and LocalSandbox, with their signatures in brief.

Note: the packages omega-core, esbuild, typescript and @types/node are already installed in node_modules, and package.json is npm's bare default, so rewrite its metadata. The shell has no network access; do not try to download anything. If a later step truly needs another package, say so in the answer instead.
