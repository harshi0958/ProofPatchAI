import { Router } from "express";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { z } from "zod";
import { generateGeminiJson, GeminiUnavailableError } from "../services/gemini.js";
import { createTask, getTask, listTasks, updateAgent, touchTask, findPatch } from "../services/tasks.js";

const router = Router();

const urlSchema = z.object({
  repositoryUrl: z.string().url().refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === "github.com";
    } catch {
      return false;
    }
  }, "A valid public GitHub URL is required."),
  bugDescription: z.string().trim().min(10).max(8000),
});

function sendError(res: any, error: unknown) {
  if (error instanceof GeminiUnavailableError) {
    return res.status(error.status).json({ success: false, error: error.message });
  }
  return res.status(500).json({
    success: false,
    error: error instanceof Error ? error.message : "Pipeline operation failed.",
  });
}

router.get("/tasks", (_req, res) => {
  res.json({ success: true, tasks: listTasks() });
});

router.get("/tasks/:id", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  res.json({ success: true, task });
});

router.post("/tasks", async (req, res) => {
  const parsed = urlSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Invalid repair task.", details: parsed.error.flatten() });
  }
  const task = createTask(parsed.data);
  updateAgent(task, "triage", { status: "QUEUED" });
  res.status(201).json({ success: true, task });
});

router.post("/tasks/:id/stages/:stage", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  const stage = req.params.stage;
  const stageFields: Record<string, { field: "repository" | "diagnosis" | "reproduction"; agent: string }> = {
    repository: { field: "repository", agent: "repository" },
    diagnosis: { field: "diagnosis", agent: "diagnosis" },
    reproduction: { field: "reproduction", agent: "reproduction" },
  };
  const mapped = stageFields[stage];
  if (!mapped) return res.status(400).json({ success: false, error: "Invalid pipeline stage." });
  if (!req.body || typeof req.body !== "object") {
    return res.status(400).json({ success: false, error: "Stage output is required." });
  }
  task[mapped.field] = req.body;
  updateAgent(task, mapped.agent, { status: "COMPLETED", completedAt: new Date().toISOString() });
  touchTask(task);
  res.json({ success: true, task });
});

router.post("/tasks/:id/triage", async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  updateAgent(task, "triage", { status: "RUNNING", startedAt: new Date().toISOString() });
  try {
    const { parsed, model } = await generateGeminiJson({
      prompt: `You are the Triage Agent. Analyze this bug report and return JSON only.
BUG REPORT: ${task.bugDescription}
RULES: Do not invent missing information.
Return {"category":"...","affectedFunctionality":[],"severity":"...","priority":"...","expectedBehavior":[],"actualBehavior":[],"missingInformation":[],"summary":"..."}`,
      temperature: 0.1,
    });
    task.triage = { ...parsed, model };
    updateAgent(task, "triage", { status: "COMPLETED", completedAt: new Date().toISOString() });
    res.json({ success: true, task });
  } catch (error) {
    updateAgent(task, "triage", { status: "FAILED", error: error instanceof Error ? error.message : "Triage failed." });
    sendError(res, error);
  }
});

router.post("/repair/generate", async (req, res) => {
  const schema = z.object({
    taskId: z.string().min(1),
    finding: z.object({
      id: z.string().optional(),
      title: z.string(),
      file: z.string(),
      evidence: z.string(),
      explanation: z.string().optional(),
      rootCause: z.string().optional(),
    }),
    originalCode: z.string(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ success: false, error: "Invalid repair request.", details: parsed.error.flatten() });

  const task = getTask(parsed.data.taskId);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });

  const finding = parsed.data.finding;
  const file = finding.file.replace(/\\/g, "/");
  if (file.includes("../") || file.startsWith("/") || file.includes("\0")) {
    return res.status(400).json({ success: false, error: "Patch file path is outside the approved workspace." });
  }
  let proposedCode = parsed.data.originalCode;
  let explanation = finding.explanation || finding.rootCause || "AI repair proposal.";
  let potentialSideEffects = ["Review for behavior and API compatibility changes."];
  let requiredRegressionTests = ["Run relevant unit and integration tests in an isolated environment."];

  try {
    const { parsed: repair } = await generateGeminiJson({
      prompt: `You are the Repair Agent. Produce a proposed patch only. Return JSON.
FILE: ${file}
BUG: ${finding.title}
EVIDENCE: ${finding.evidence}
EXPLANATION: ${finding.explanation ?? "Not provided"}
ORIGINAL SOURCE:
${parsed.data.originalCode}
Rules:
- Preserve unrelated code.
- Return complete proposed file content.
- Reject destructive or secret-exposing changes.
- Do not invent files or APIs.
Return {"proposedCode":"complete file content","explanation":"why it fixes the bug","potentialSideEffects":["..."],"requiredRegressionTests":["..."]}`,
      temperature: 0.15,
      maxOutputTokens: 8192,
    });
    if (typeof repair.proposedCode === "string" && repair.proposedCode.trim()) {
      proposedCode = repair.proposedCode;
    }
    if (typeof repair.explanation === "string") explanation = repair.explanation;
    if (Array.isArray(repair.potentialSideEffects)) {
      potentialSideEffects = repair.potentialSideEffects.filter((item): item is string => typeof item === "string");
    }
    if (Array.isArray(repair.requiredRegressionTests)) {
      requiredRegressionTests = repair.requiredRegressionTests.filter((item): item is string => typeof item === "string");
    }
  } catch (error) {
    if (task) updateAgent(task, "repair", { status: "FAILED", error: error instanceof Error ? error.message : "Repair generation failed." });
    return sendError(res, error);
  }

  const originalLines = parsed.data.originalCode.split("\n");
  const proposedLines = proposedCode.split("\n");
  if (/\b(rm\s+-rf|DROP\s+TABLE|DELETE\s+FROM|TRUNCATE\s+)/i.test(proposedCode)) {
    return res.status(422).json({
      success: false,
      error: "Potentially destructive patch rejected.",
    });
  }
  const diff = [
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${originalLines.length} +1,${proposedLines.length} @@`,
    ...originalLines.map((line) => `-${line}`),
    ...proposedLines.map((line) => `+${line}`),
  ].join("\n");

  const patch = {
    id: `PATCH-${randomUUID().slice(0, 8)}`,
    findingId: finding.id ?? `F-${finding.title.slice(0, 24)}`,
    file,
    originalCode: parsed.data.originalCode,
    proposedCode,
    unifiedDiff: diff,
    explanation,
    potentialSideEffects,
    requiredRegressionTests,
    status: "PENDING" as const,
  };
  task.patches.push(patch);
  updateAgent(task, "repair", { status: "AWAITING_APPROVAL" });
  touchTask(task);
  res.status(201).json({ success: true, patch, approvalRequired: true });
});

router.post("/repair/patches/:id/:decision", (req, res) => {
  const decision = req.params.decision;
  if (!["approve", "reject"].includes(decision)) {
    return res.status(400).json({ success: false, error: "Decision must be approve or reject." });
  }
  const result = findPatch(req.params.id);
  if (!result) return res.status(404).json({ success: false, error: "Patch not found." });
  const { task, patch } = result;
  if (patch.status !== "PENDING") {
    return res.status(409).json({ success: false, error: `Patch already ${patch.status.toLowerCase()}.`, patch });
  }
  patch.status = decision === "approve" ? "APPROVED" : "REJECTED";
  updateAgent(task, "repair", { status: patch.status === "APPROVED" ? "AWAITING_APPROVAL" : "COMPLETED" });
  touchTask(task);
  return res.json({ success: true, patch, applied: false, message: patch.status === "APPROVED"
    ? "Patch approved for review; it was not applied automatically."
    : "Patch rejected." });
});

router.post("/tasks/:id/verification", async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  updateAgent(task, "verification", { status: "RUNNING", startedAt: new Date().toISOString() });

  const dockerCheck = await new Promise<{ available: boolean; output: string }>((resolve) => {
    const child = spawn("docker", ["--version"], { windowsHide: true });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk) => { output += chunk.toString(); });
    child.on("error", () => resolve({ available: false, output: "Docker is unavailable." }));
    child.on("close", (code) => resolve({
      available: code === 0,
      output: code === 0 ? output.trim() : "Docker is installed but could not be invoked.",
    }));
  });

  const verification = {
    evidenceStatus: dockerCheck.available ? "PARTIALLY_VERIFIED" : "BLOCKED",
    dockerAvailable: dockerCheck.available,
    steps: [{
      name: "Docker isolation availability",
      command: "docker --version",
      exitCode: dockerCheck.available ? 0 : null,
      timestamp: new Date().toISOString(),
      result: dockerCheck.output,
    }],
    message: dockerCheck.available
      ? "Docker is available, but the verification endpoint did not execute untrusted repository code without an approved workspace image and mount."
      : "Execution verification is BLOCKED because Docker is unavailable or inaccessible.",
  };
  task.verification = verification;
  updateAgent(task, "verification", {
    status: dockerCheck.available ? "BLOCKED" : "BLOCKED",
    completedAt: new Date().toISOString(),
  });
  touchTask(task);
  res.json({ success: true, verification });
});

router.post("/tasks/:id/review", async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found." });
  if (task.patches.length === 0) {
    updateAgent(task, "codeReview", { status: "BLOCKED", error: "No proposed patch is available." });
    return res.status(409).json({
      success: false,
      error: "Code review is blocked until a patch is proposed.",
      evidenceStatus: "BLOCKED",
    });
  }
  updateAgent(task, "codeReview", { status: "RUNNING", startedAt: new Date().toISOString() });
  try {
    const { parsed } = await generateGeminiJson({
      prompt: `You are the Code Review Agent. Review patch proposals and verification evidence.
PATCHES: ${JSON.stringify(task.patches)}
VERIFICATION: ${JSON.stringify(task.verification)}
DIAGNOSIS: ${JSON.stringify(task.diagnosis)}
Return JSON with score (0-100), criticalIssues, highPriorityIssues, suggestions, approvalRecommendation ("APPROVE"|"REQUEST_CHANGES"|"REJECT"), evidence.
Do not treat AI confidence as verification evidence.`,
    });
    const verificationStatus =
      typeof (task.verification as { evidenceStatus?: unknown } | undefined)?.evidenceStatus === "string"
        ? (task.verification as { evidenceStatus: string }).evidenceStatus
        : "BLOCKED";
    if (verificationStatus !== "VERIFIED") {
      parsed.approvalRecommendation = "REQUEST_CHANGES";
      parsed.evidence = {
        status: verificationStatus,
        message: "Final approval is blocked until required verification checks pass with recorded evidence.",
      };
    }
    task.review = parsed;
    updateAgent(task, "codeReview", { status: "COMPLETED", completedAt: new Date().toISOString() });
    touchTask(task);
    res.json({ success: true, review: parsed });
  } catch (error) {
    updateAgent(task, "codeReview", { status: "FAILED", error: error instanceof Error ? error.message : "Review failed." });
    sendError(res, error);
  }
});

export default router;
