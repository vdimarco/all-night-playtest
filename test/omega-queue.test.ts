import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkQueue } from "@future-agi/omega-core";

test("a work queue on a file keeps its jobs after it is reopened", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "anp-queue-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const filePath = join(dir, "queue.jsonl");

  const first = createWorkQueue({ filePath });
  first.enqueue({ idempotencyKey: "rule1:wall-219:careful", kind: "bug", payload: { seed: 4, night: 1 } });
  first.close?.();

  const reopened = createWorkQueue({ filePath });
  const jobs = reopened.list();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.idempotencyKey, "rule1:wall-219:careful");
  assert.deepEqual(jobs[0]?.payload, { seed: 4, night: 1 });
  assert.equal(jobs[0]?.state, "queued");

  const again = reopened.enqueue({ idempotencyKey: "rule1:wall-219:careful", kind: "bug", payload: {} });
  assert.equal(again.deduped, true);
  reopened.close?.();
});
