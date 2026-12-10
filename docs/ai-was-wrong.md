# Where the AI was wrong (running log)

| When | What the AI did | How it was caught | Fix |
|---|---|---|---|
| 2026-12-10 | While syncing edits from the editing machine to the build box, the AI's one-way rsync overwrote `apps/api/package.json` that `pnpm add` had just changed remotely, silently dropping `@node-rs/argon2`. Tests still passed from the warm cache. | `tsc --noEmit` failed: "Cannot find module '@node-rs/argon2'". | Re-added the dep; rule: pull remote state after any remote `pnpm add` before the next push. |

## Restarts that didn't restart (day 1, evening)

After adding post-hoc citation matching I retested in the browser and saw the same uncited answer, and an
admin-only eval run kept reporting "not an admin" after `ADMIN_EMAILS` was changed. Both had one cause: the
restart script killed the `pnpm` wrapper but not the `node` grandchild, so the first API process kept port 4000
and every "restart" started a new process that silently failed to bind. Four generations of the API were
running, all polling the same job queue with different code. Two sync mistakes made it worse: pushing the
editing mirror to the build machine also pushed stale `.run/*.pid` files and an old `.env`.

Caught by checking which PID actually owned the port (`ss -ltnp`) instead of trusting the log line
"api listening". Fixed by killing the whole process group (`kill -- -PGID`), refusing to start while the
port is still taken, and excluding `.env`/`.run/` from the sync. Lesson: verify a restart by observing the
new behaviour, not by reading the start-up log.
