import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentRunRecord } from './agentRunStore.ts';

test('persists authenticated agent runs and approval decisions', async () => {
  const originalDirectory = process.cwd();
  const originalDataDirectory = process.env.RFD_DATA_DIR;
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'agent-run-store-'));
  const dataDirectory = path.join(temporaryDirectory, 'persistent-data');

  try {
    process.chdir(temporaryDirectory);
    process.env.RFD_DATA_DIR = dataDirectory;
    const store = await import(`./agentRunStore.ts?test=${Date.now()}`);
    const run = store.createAgentRun(
      {
        agentName: 'revenuePipeline',
        mode: 'pipeline',
        prompt: 'Run the workflow',
        summary: 'Workflow completed',
        output: { completed: true },
        firewallPassed: true,
        ownerEmail: 'spoofed@example.com',
        status: 'approved',
      },
      { uid: 'access-user-id', email: 'operator@example.com' }
    );

    assert.equal(run.status, 'pending_approval');
    assert.equal(run.ownerId, 'access-user-id');
    assert.equal(run.ownerEmail, 'operator@example.com');
    assert.deepEqual(
      store.listAgentRuns().map((entry: AgentRunRecord) => entry.id),
      [run.id]
    );

    const persisted = JSON.parse(
      readFileSync(path.join(dataDirectory, 'agent-runs.json'), 'utf8')
    ) as { runs: Array<{ ownerEmail: string; status: string }> };
    assert.equal(persisted.runs[0].ownerEmail, 'operator@example.com');
    assert.equal(persisted.runs[0].status, 'pending_approval');

    const approved = store.updateAgentRunDecision(run.id, 'approved', 'Reviewed.');
    assert.equal(approved.status, 'approved');
    assert.equal(approved.reviewNotes, 'Reviewed.');
    assert.throws(
      () => store.updateAgentRunDecision(run.id, 'rejected', 'Try again.'),
      /Only pending runs/
    );

    store.deleteAgentRun(run.id);
    assert.deepEqual(store.listAgentRuns(), []);
  } finally {
    process.chdir(originalDirectory);
    if (originalDataDirectory === undefined) delete process.env.RFD_DATA_DIR;
    else process.env.RFD_DATA_DIR = originalDataDirectory;
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
