# Where the AI was wrong (running log)

| When | What the AI did | How it was caught | Fix |
|---|---|---|---|
| 2026-12-10 | While syncing edits from the editing machine to the build box, the AI's one-way rsync overwrote `apps/api/package.json` that `pnpm add` had just changed remotely, silently dropping `@node-rs/argon2`. Tests still passed from the warm cache. | `tsc --noEmit` failed: "Cannot find module '@node-rs/argon2'". | Re-added the dep; rule: pull remote state after any remote `pnpm add` before the next push. |
