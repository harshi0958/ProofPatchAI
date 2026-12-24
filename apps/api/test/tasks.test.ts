import test from "node:test";
import assert from "node:assert/strict";
import { createTask, getTask, updateAgent, findPatch } from "../src/services/tasks.js";
import { parseJsonObject } from "../src/services/gemini.js";

test("task starts with independent agent states", () => {
  const task = createTask({
    repositoryUrl: "https://github.com/example/project",
    bugDescription: "A reproducible authentication failure occurs.",
  });

  assert.equal(getTask(task.id)?.id, task.id);
  assert.equal(task.agents.triage.status, "NOT_STARTED");
  assert.equal(task.agents.verification.status, "NOT_STARTED");
});

test("agent updates preserve task and record completion", () => {
  const task = createTask({
    repositoryUrl: "https://github.com/example/project",
    bugDescription: "An API response is returned with an invalid status.",
  });

  test("patch ownership and duplicate approval state", () => {
    const task = createTask({
      repositoryUrl: "https://github.com/example/project",
      bugDescription: "The API rejects valid authorization headers.",
    });
    task.patches.push({
      id: "PATCH-test",
      findingId: "F-test",
      file: "src/auth.ts",
      originalCode: "const token = null;",
      proposedCode: "const token = \"test\";",
      unifiedDiff: "--- a/src/auth.ts\n+++ b/src/auth.ts\n@@ -1 +1 @@\n-const token = null;\n+const token = \"test\";",
      explanation: "Use a test-only value.",
      potentialSideEffects: [],
      requiredRegressionTests: ["auth unit test"],
      status: "PENDING",
    });

    const located = findPatch("PATCH-test");
    assert.equal(located?.task.id, task.id);
    assert.equal(located?.patch.file, "src/auth.ts");

    located!.patch.status = "APPROVED";
    assert.equal(findPatch("PATCH-test")?.patch.status, "APPROVED");
  });

  test("gemini parser accepts fenced JSON and rejects incomplete JSON", () => {
    assert.deepEqual(parseJsonObject('```json\n{"findings":[]}\n```'), { findings: [] });
    assert.throws(() => parseJsonObject('{"findings":['), /incomplete JSON/i);
  });
  updateAgent(task, "triage", {
    status: "COMPLETED",
    completedAt: "2026-12-24T00:00:00.000Z",
  });

  assert.equal(task.agents.triage.status, "COMPLETED");
  assert.equal(task.agents.triage.completedAt, "2026-12-24T00:00:00.000Z");
});
