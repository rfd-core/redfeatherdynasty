import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export type AgentRunStatus = 'pending_approval' | 'approved' | 'rejected';

export interface AgentRunStep {
  stepNumber: number;
  agentName: string;
  displayName: string;
  durationMs: number;
  summary: string;
  firewallPassed: boolean;
  output: Record<string, unknown>;
}

export interface AgentRunRecord {
  id: string;
  ownerId: string;
  ownerEmail: string;
  agentName: string;
  mode: 'single' | 'pipeline';
  prompt: string;
  status: AgentRunStatus;
  summary: string;
  output: Record<string, unknown>;
  steps?: AgentRunStep[];
  firewallPassed: boolean;
  reviewNotes?: string;
  createdAt: string;
  updatedAt: string;
}

interface AgentRunStore {
  version: 1;
  updatedAt: string;
  runs: AgentRunRecord[];
}

const DATA_DIR = path.resolve(process.env.RFD_DATA_DIR || path.resolve(process.cwd(), 'data'));
const STORE_PATH = path.resolve(DATA_DIR, 'agent-runs.json');
const VALID_STATUSES: AgentRunStatus[] = ['pending_approval', 'approved', 'rejected'];

function ensureStoreDirectory(): void {
  if (!STORE_PATH.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid agent runs store path.');
  }
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readStore(): AgentRunStore {
  ensureStoreDirectory();
  if (!fs.existsSync(STORE_PATH)) {
    return { version: 1, updatedAt: new Date().toISOString(), runs: [] };
  }

  const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as AgentRunStore;
  if (parsed.version !== 1 || !Array.isArray(parsed.runs)) {
    throw new Error('Agent runs store has an unsupported or invalid format.');
  }
  return parsed;
}

function writeStore(store: AgentRunStore): void {
  ensureStoreDirectory();
  store.updatedAt = new Date().toISOString();
  const temporaryPath = path.resolve(DATA_DIR, `agent-runs.${process.pid}.${randomUUID()}.tmp`);
  fs.writeFileSync(temporaryPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(temporaryPath, STORE_PATH);
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return String(value);
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(value)) {
      if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        result[key] = sanitizeValue(nestedValue, depth + 1);
      }
    }
    return result;
  }
  return String(value);
}

function requiredString(value: unknown, name: string, maximumLength: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximumLength) {
    throw new Error(`"${name}" must be a non-empty string no longer than ${maximumLength} characters.`);
  }
  return value.trim();
}

export function listAgentRuns(): AgentRunRecord[] {
  return readStore().runs.sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}

export function createAgentRun(
  input: Record<string, unknown>,
  operator: { uid: string; email: string }
): AgentRunRecord {
  const mode = input.mode;
  if (mode !== 'single' && mode !== 'pipeline') {
    throw new Error('"mode" must be "single" or "pipeline".');
  }
  if (typeof input.firewallPassed !== 'boolean') {
    throw new Error('"firewallPassed" must be a boolean.');
  }
  if (input.steps !== undefined && !Array.isArray(input.steps)) {
    throw new Error('"steps" must be an array.');
  }

  const now = new Date().toISOString();
  const run: AgentRunRecord = {
    id: `run_${randomUUID().replace(/-/g, '')}`,
    ownerId: operator.uid,
    ownerEmail: operator.email,
    agentName: requiredString(input.agentName, 'agentName', 160),
    mode,
    prompt: requiredString(input.prompt, 'prompt', 2000),
    status: 'pending_approval',
    summary: requiredString(input.summary, 'summary', 1000),
    output: sanitizeValue(input.output ?? {}) as Record<string, unknown>,
    steps: Array.isArray(input.steps)
      ? (sanitizeValue(input.steps.slice(0, 10)) as AgentRunStep[])
      : undefined,
    firewallPassed: input.firewallPassed,
    createdAt: now,
    updatedAt: now,
  };

  const store = readStore();
  store.runs.push(run);
  writeStore(store);
  return run;
}

export function updateAgentRunDecision(
  id: string,
  status: AgentRunStatus,
  reviewNotes: string
): AgentRunRecord {
  if (!VALID_STATUSES.includes(status)) throw new Error('Invalid run decision.');
  if (reviewNotes.length > 1000) throw new Error('Review notes may not exceed 1000 characters.');

  const store = readStore();
  const run = store.runs.find((candidate) => candidate.id === id);
  if (!run) throw new Error('Agent run not found.');
  if (run.status !== 'pending_approval') {
    throw new Error('Only pending runs can be approved or rejected.');
  }

  run.status = status;
  run.reviewNotes = reviewNotes.trim();
  run.updatedAt = new Date().toISOString();
  writeStore(store);
  return run;
}

export function deleteAgentRun(id: string): void {
  const store = readStore();
  const index = store.runs.findIndex((run) => run.id === id);
  if (index < 0) throw new Error('Agent run not found.');
  store.runs.splice(index, 1);
  writeStore(store);
}
