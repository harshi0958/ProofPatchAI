export type AgentStatus = "NOT_STARTED" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "BLOCKED" | "AWAITING_APPROVAL";

export type AgentState = {
  name: string;
  status: AgentStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
};

export type RepairPatch = {
  id: string;
  findingId: string;
  file: string;
  originalCode: string;
  proposedCode: string;
  unifiedDiff: string;
  explanation: string;
  potentialSideEffects: string[];
  requiredRegressionTests: string[];
  status: "PENDING" | "APPROVED" | "REJECTED";
};

export type TaskRecord = {
  id: string;
  repositoryUrl: string;
  bugDescription: string;
  createdAt: string;
  updatedAt: string;
  agents: Record<string, AgentState>;
  triage?: unknown;
  repository?: unknown;
  diagnosis?: unknown;
  reproduction?: unknown;
  patches: RepairPatch[];
  verification?: unknown;
  review?: unknown;
};

const tasks = new Map<string, TaskRecord>();

export function createTask(input: { repositoryUrl: string; bugDescription: string }): TaskRecord {
  const id = `PP-${cryptoRandomId()}`;
  const now = new Date().toISOString();
  const names = [
    "triage",
    "repository",
    "diagnosis",
    "reproduction",
    "repair",
    "verification",
    "codeReview",
  ];
  const task: TaskRecord = {
    id,
    repositoryUrl: input.repositoryUrl,
    bugDescription: input.bugDescription,
    createdAt: now,
    updatedAt: now,
    agents: Object.fromEntries(names.map((name) => [name, {
      name,
      status: "NOT_STARTED",
    }])) as Record<string, AgentState>,
    patches: [],
  };
  tasks.set(id, task);
  return task;
}

function cryptoRandomId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getTask(id: string) {
  return tasks.get(id);
}

export function listTasks(limit = 20) {
  return [...tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export function updateAgent(
  task: TaskRecord,
  name: string,
  update: Partial<AgentState>
) {
  task.agents[name] = { ...task.agents[name], name, ...update };
  task.updatedAt = new Date().toISOString();
}

export function touchTask(task: TaskRecord) {
  task.updatedAt = new Date().toISOString();
}

export function findPatch(patchId: string) {
  for (const task of tasks.values()) {
    const patch = task.patches.find((item) => item.id === patchId);
    if (patch) return { task, patch };
  }
  return null;
}
