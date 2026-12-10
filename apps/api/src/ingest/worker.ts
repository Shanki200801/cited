import { logger } from "../logger";
import { claimJob, completeJob, failJob, requeueStale } from "./jobs";
import { type IngestDeps, type ProcessHooks, processVersion } from "./pipeline";

type RunOpts = ProcessHooks & { order?: "asc" | "desc" };

async function runOne(deps: IngestDeps, opts: RunOpts = {}): Promise<boolean> {
  const job = await claimJob(deps.db, opts.order);
  if (!job) return false;
  try {
    if (job.kind === "ingest_version") await processVersion(deps, String(job.payload.versionId), opts);
    await completeJob(deps.db, job.id);
  } catch (err) {
    const gaveUp = await failJob(deps.db, job, err);
    logger.warn({ err, jobId: job.id, gaveUp }, "job failed");
    if (gaveUp && job.kind === "ingest_version") {
      await deps.db.query(
        "UPDATE document_versions SET status='failed', error='processing failed, please retry' WHERE id=$1 AND status NOT IN ('ready','superseded')",
        [job.payload.versionId],
      );
      await deps.db.query("DELETE FROM pending_files WHERE version_id=$1", [job.payload.versionId]);
    }
  }
  return true;
}

/** Runs queued jobs until none are runnable. Used by tests and the eval runner. */
export async function drainJobs(deps: IngestDeps, opts: RunOpts = {}): Promise<void> {
  while (await runOne(deps, opts));
}

/** Background polling worker. Returns a stop function. */
export function startWorker(deps: IngestDeps, { concurrency = 2, pollMs = 500 } = {}): () => void {
  let stopped = false;
  void requeueStale(deps.db);
  const loop = async () => {
    while (!stopped) {
      try {
        const did = await runOne(deps);
        if (!did) await new Promise((r) => setTimeout(r, pollMs));
      } catch (err) {
        logger.error({ err }, "worker loop error");
        await new Promise((r) => setTimeout(r, pollMs * 4));
      }
    }
  };
  for (let i = 0; i < concurrency; i++) void loop();
  return () => { stopped = true; };
}
