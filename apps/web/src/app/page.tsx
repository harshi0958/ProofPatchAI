
"use client";

import { useEffect, useState } from "react";

type Finding = {
  title: string;
  severity: string;
  confidence: string;
  file: string;
  lineNumber: number | null;
  evidence: string;
  explanation: string;
  recommendation: string;
};

type DiagnosisResult = {
  success: boolean;
  analysisStatus: string;
  model: string;
  repositoryUrl: string;
  analyzedFiles: number;
  analyzedBytes: number;
  diagnosis: {
    summary: string;
    rootCause: string;
    confidence: string;
    findings: Finding[];
    missingInformation: string[];
    suggestedTests: string[];
  };
};

type ReproductionCase = {
  id: string;
  findingTitle: string;
  severity: string;
  objective: string;
  prerequisites: string[];
  steps: string[];
  testInputs: string[];
  expectedResult: string;
  failureConditions: string[];
  verificationChecklist: string[];
  status: "NOT_RUN";
};

type ReproductionResult = {
  success: boolean;
  planningStatus: string;
  executionStatus: string;
  model: string;
  repositoryUrl: string;
  generatedAt: string;
  summary: string;
  environmentRequirements: string[];
  cases: ReproductionCase[];
  limitations: string[];
  safety: {
    sourceCodeExecuted: boolean;
    testsExecuted: boolean;
    realDataAccessed: boolean;
    evidenceValidated: boolean;
    message: string;
  };
};

type PipelineTask = {
  id: string;
  agents: Record<string, {
    name: string;
    status: "NOT_STARTED" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "BLOCKED" | "AWAITING_APPROVAL";
  }>;
};

type RepairPatch = {
  id: string;
  file: string;
  originalCode: string;
  proposedCode: string;
  unifiedDiff: string;
  explanation: string;
  potentialSideEffects: string[];
  requiredRegressionTests: string[];
  status: "PENDING" | "APPROVED" | "REJECTED";
};

const agents = [
  { name: "Triage Agent", detail: "Understands the bug report", icon: "◈" },
  { name: "Repository Analyst", detail: "Inspects project structure", icon: "⌘" },
  { name: "AI Diagnosis", detail: "Diagnoses evidence-backed findings", icon: "◇" },
  { name: "Reproduction Agent", detail: "Generates reproduction plans", icon: "◎" },
  { name: "Repair Agent", detail: "Creates a candidate patch", icon: "⚡" },
  { name: "Verification Agent", detail: "Runs regression checks", icon: "✓" },
  { name: "Code Review Agent", detail: "Reviews the proposed changes", icon: "⌕" },
];

const API_URL = "http://localhost:5000";

export default function Home() {
  const [apiOnline, setApiOnline] = useState(false);
  const [repository, setRepository] = useState("");
  const [bug, setBug] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reproductionError, setReproductionError] = useState("");
  const [result, setResult] = useState<DiagnosisResult | null>(null);
  const [reproduction, setReproduction] =
    useState<ReproductionResult | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [pipelineTask, setPipelineTask] = useState<PipelineTask | null>(null);
  const [patches, setPatches] = useState<RepairPatch[]>([]);
  const [pipelineError, setPipelineError] = useState("");
  const [verification, setVerification] = useState<Record<string, unknown> | null>(null);
  const [review, setReview] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/api/health`)
      .then((response) => {
        if (!response.ok) throw new Error("API unavailable");
        return response.json();
      })
      .then(() => setApiOnline(true))
      .catch(() => setApiOnline(false));
  }, []);

  function setAgentStatus(name: string, status: PipelineTask["agents"][string]["status"]) {
    setPipelineTask((current) => {
      if (!current) return current;
      return {
        ...current,
        agents: {
          ...current.agents,
          [name]: {
            name,
            status,
          },
        },
      };
    });
  }

  async function postTaskStage(taskId: string, stage: "repository" | "diagnosis" | "reproduction", output: unknown) {
    await fetch(`${API_URL}/api/tasks/${taskId}/stages/${stage}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(output),
    });
  }

  async function generatePatch(finding: Finding) {
    if (!pipelineTask) {
      setPipelineError("Create and submit a repair task before generating a patch.");
      return;
    }
    setPipelineError("");
    setAgentStatus("repair", "RUNNING");
    try {
      const response = await fetch(`${API_URL}/api/repair/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: pipelineTask.id,
          finding: {
            title: finding.title,
            file: finding.file,
            evidence: finding.evidence,
            explanation: finding.explanation,
          },
          originalCode: finding.evidence,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Patch generation failed.");
      setPatches((current) => [...current, data.patch]);
      setAgentStatus("repair", "AWAITING_APPROVAL");
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : "Patch generation failed.");
      setAgentStatus("repair", "FAILED");
    }
  }

  async function decidePatch(patchId: string, decision: "approve" | "reject") {
    setPipelineError("");
    try {
      const response = await fetch(`${API_URL}/api/repair/patches/${patchId}/${decision}`, {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Patch ${decision} failed.`);
      setPatches((current) => current.map((patch) => patch.id === patchId ? data.patch : patch));
      setAgentStatus("repair", decision === "approve" ? "AWAITING_APPROVAL" : "COMPLETED");
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : `Patch ${decision} failed.`);
    }
  }

  async function runVerification() {
    if (!pipelineTask) return;
    setPipelineError("");
    setAgentStatus("verification", "RUNNING");
    try {
      const response = await fetch(`${API_URL}/api/tasks/${pipelineTask.id}/verification`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Verification failed.");
      setVerification(data.verification);
      setAgentStatus("verification", "BLOCKED");
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : "Verification failed.");
      setAgentStatus("verification", "FAILED");
    }
  }

  async function runReview() {
    if (!pipelineTask) return;
    setPipelineError("");
    setAgentStatus("codeReview", "RUNNING");
    try {
      const response = await fetch(`${API_URL}/api/tasks/${pipelineTask.id}/review`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Code review failed.");
      setReview(data.review);
      setAgentStatus("codeReview", "COMPLETED");
    } catch (err) {
      setPipelineError(err instanceof Error ? err.message : "Code review failed.");
      setAgentStatus("codeReview", "FAILED");
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!repository.trim() || !bug.trim() || loading) return;

    setLoading(true);
    setError("");
    setReproductionError("");
    setResult(null);
    setReproduction(null);
    setPipelineTask(null);
    setPatches([]);
    setVerification(null);
    setReview(null);
    setPipelineError("");
    setSubmitted(false);
    let taskId = "";

    try {
      const taskResponse = await fetch(`${API_URL}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repositoryUrl: repository.trim(),
          bugDescription: bug.trim(),
        }),
      });
      const taskData = await taskResponse.json();
      if (taskResponse.ok) {
        taskId = taskData.task.id;
        setPipelineTask(taskData.task);
        const triageResponse = await fetch(
          `${API_URL}/api/tasks/${taskData.task.id}/triage`,
          { method: "POST" }
        );
        if (triageResponse.ok) {
          const triageData = await triageResponse.json();
          setPipelineTask(triageData.task);
        }
      }

      // STEP 1: Inspect GitHub repository
      const inspectionResponse = await fetch(
        `${API_URL}/api/repositories/analyze`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            repositoryUrl: repository.trim(),
          }),
        }
      );

      const inspection = await inspectionResponse.json();

      if (!inspectionResponse.ok) {
        throw new Error(
          inspection.error || "Repository inspection failed."
        );
      }

      if (
        !inspection.repository?.url ||
        !Array.isArray(inspection.sourceFiles)
      ) {
        throw new Error("Invalid repository inspection response.");
      }
      setAgentStatus("repository", "COMPLETED");
      if (taskId) await postTaskStage(taskId, "repository", inspection);

      // STEP 2: Gemini AI diagnosis
      const diagnosisResponse = await fetch(
        `${API_URL}/api/ai/diagnose`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            repositoryUrl: inspection.repository.url,
            bugDescription: bug.trim(),
            sourceFiles: inspection.sourceFiles,
          }),
        }
      );

      const diagnosisData: DiagnosisResult =
        await diagnosisResponse.json();

      if (!diagnosisResponse.ok) {
        throw new Error(
          (diagnosisData as unknown as { error?: string }).error ||
            "AI diagnosis failed."
        );
      }

      // Keep diagnosis visible even if reproduction planning fails.
      setResult(diagnosisData);
      setAgentStatus("diagnosis", "COMPLETED");
      setSubmitted(true);
      if (taskId) await postTaskStage(taskId, "diagnosis", diagnosisData);

      // STEP 3: Generate reproduction plans
      if (diagnosisData.diagnosis.findings.length === 0) {
        setReproductionError(
          "No evidence-backed findings were available for reproduction planning."
        );
        return;
      }

      try {
        const reproductionResponse = await fetch(
          `${API_URL}/api/reproduction/plan`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              repositoryUrl: inspection.repository.url,
              bugDescription: bug.trim(),
              diagnosis: diagnosisData.diagnosis,
              sourceFiles: inspection.sourceFiles,
            }),
          }
        );

        const reproductionData: ReproductionResult =
          await reproductionResponse.json();

        if (!reproductionResponse.ok) {
          throw new Error(
            (reproductionData as unknown as { error?: string }).error ||
              "Reproduction planning failed."
          );
        }

        setReproduction(reproductionData);
        setAgentStatus("reproduction", "COMPLETED");
        if (taskId) await postTaskStage(taskId, "reproduction", reproductionData);
      } catch (err) {
        setReproductionError(
          err instanceof Error
            ? err.message
            : "Reproduction planning failed."
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#090b10] text-[#e8eaf0]">
      <div className="flex min-h-screen">
        <aside className="hidden w-[245px] shrink-0 border-r border-white/[0.07] bg-[#0d1017] px-5 py-7 lg:flex lg:flex-col">
          <div className="flex items-center gap-3 px-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500 text-xl font-bold text-white shadow-lg shadow-indigo-500/20">
              P
            </div>
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight">
                ProofPatch<span className="text-indigo-400"> AI</span>
              </h1>
              <p className="text-[10px] tracking-[2px] text-gray-500">
                AUTONOMOUS ENGINEERING
              </p>
            </div>
          </div>

          <div className="mt-12">
            <p className="mb-4 px-3 text-[10px] font-semibold tracking-[2px] text-gray-600">
              WORKSPACE
            </p>
            <nav className="space-y-1">
              {[
                ["▦", "Dashboard", true],
                ["⌘", "Repair Tasks", false],
                ["◈", "Repositories", false],
                ["◷", "Activity Logs", false],
              ].map(([icon, label, active]) => (
                <div
                  key={String(label)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-3 text-sm ${
                    active
                      ? "border border-indigo-400/15 bg-indigo-500/10 font-medium text-indigo-300"
                      : "text-gray-500"
                  }`}
                >
                  <span className="text-lg">{icon}</span>
                  {label}
                  {active && (
                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-indigo-400" />
                  )}
                </div>
              ))}
            </nav>
          </div>

          <div className="mt-auto rounded-xl border border-white/[0.07] bg-white/[0.025] p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-gray-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              System status
            </div>
            <p className="text-[11px] leading-5 text-gray-500">
              Repository analysis and AI diagnosis are connected.
              Reproduction planning is available.
            </p>
          </div>

          <div className="mt-5 flex items-center gap-3 border-t border-white/[0.07] pt-5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-500/20 text-sm font-semibold text-indigo-300">
              HJ
            </div>
            <div>
              <p className="text-xs font-medium">Developer Workspace</p>
              <p className="text-[10px] text-gray-600">Personal account</p>
            </div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="flex h-[72px] items-center justify-between border-b border-white/[0.07] px-5 md:px-9">
            <div>
              <p className="text-xs text-gray-500">Workspace / Overview</p>
              <h2 className="mt-1 text-sm font-semibold">
                Engineering Dashboard
              </h2>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-xs">
              <span
                className={`h-2 w-2 rounded-full ${
                  apiOnline ? "bg-emerald-400" : "bg-red-400"
                }`}
              />
              <span className="text-gray-400">
                {apiOnline ? "API Connected" : "API Offline"}
              </span>
            </div>
          </header>

          <div className="mx-auto max-w-[1450px] space-y-8 p-5 md:p-9">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div>
                <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-indigo-400/20 bg-indigo-400/[0.07] px-3 py-1.5 text-[10px] font-semibold tracking-wider text-indigo-300">
                  <span>✦</span> EVIDENCE-GATED AI ENGINEERING
                </div>
                <h1 className="text-3xl font-semibold tracking-tight md:text-[38px]">
                  Welcome to ProofPatch
                  <span className="text-indigo-400">.</span>
                </h1>
                <p className="mt-2 text-sm text-gray-500">
                  Find the bug. Engineer the fix. Prove it works.
                </p>
              </div>
              <div className="text-xs text-gray-500">
                BUILD PREVIEW{" "}
                <span className="ml-1 text-indigo-300">v0.2.0</span>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ["Total repair tasks", pipelineTask ? "1" : "0", pipelineTask ? "Current task active" : "No tasks submitted yet", "⌘"],
                ["Verified fixes", verification && (verification as { evidenceStatus?: string }).evidenceStatus === "VERIFIED" ? "1" : "0", "Requires actual test evidence", "✓"],
                ["Pending reviews", patches.filter((patch) => patch.status === "PENDING").length.toString(), patches.some((patch) => patch.status === "PENDING") ? "Awaiting review" : "No pending patches", "◷"],
                ["Connected repositories", submitted ? "1" : "0", submitted ? "Repository analyzed" : "Connect a repository to begin", "◈"],
              ].map(([title, value, detail, icon]) => (
                <div
                  key={title}
                  className="rounded-xl border border-white/[0.07] bg-[#10141d] p-5"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-gray-500">{title}</p>
                    <span className="text-lg text-indigo-300">{icon}</span>
                  </div>
                  <p className="mt-4 text-3xl font-semibold">{value}</p>
                  <p className="mt-2 text-[11px] text-gray-600">{detail}</p>
                </div>
              ))}
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-[1.35fr_0.85fr]">
              <div className="rounded-2xl border border-white/[0.08] bg-[#10141d] p-6 md:p-7">
                <div className="mb-6">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <span className="text-indigo-400">✦</span>
                    Start a new repair task
                  </div>
                  <p className="mt-2 text-xs leading-5 text-gray-500">
                    Provide your repository and describe the bug you want investigated.
                  </p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div>
                    <label className="mb-2 block text-xs font-medium text-gray-400">
                      GitHub repository URL
                    </label>
                    <input
                      value={repository}
                      onChange={(e) => {
                        setRepository(e.target.value);
                        setSubmitted(false);
                      }}
                      placeholder="https://github.com/username/repository"
                      className="w-full rounded-lg border border-white/10 bg-[#0a0d13] px-4 py-3 text-sm outline-none transition placeholder:text-gray-700 focus:border-indigo-400/60"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-xs font-medium text-gray-400">
                      Bug description
                    </label>
                    <textarea
                      value={bug}
                      onChange={(e) => {
                        setBug(e.target.value);
                        setSubmitted(false);
                      }}
                      rows={5}
                      placeholder="Describe what is going wrong, what you expected to happen, and how to reproduce the issue..."
                      className="w-full resize-y rounded-lg border border-white/10 bg-[#0a0d13] px-4 py-3 text-sm leading-6 outline-none transition placeholder:text-gray-700 focus:border-indigo-400/60"
                    />
                  </div>

                  <div className="flex flex-col justify-between gap-4 border-t border-white/[0.07] pt-5 sm:flex-row sm:items-center">
                    <p className="text-[11px] text-gray-600">
                      Analysis and planning only · No repository changes.
                    </p>
                    <button
                      type="submit"
                      disabled={!repository.trim() || !bug.trim() || loading}
                      className="rounded-lg bg-indigo-500 px-5 py-3 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {loading ? "Processing..." : "Analyze repository →"}
                    </button>
                  </div>

                  {loading && (
                    <div className="rounded-lg border border-indigo-400/20 bg-indigo-400/[0.07] p-4 text-xs text-indigo-200">
                      Inspecting repository, requesting Gemini diagnosis and generating reproduction plans...
                      <p className="mt-2 text-gray-400">
                        Please wait. This may take a little time.
                      </p>
                    </div>
                  )}

                  {error && (
                    <div className="rounded-lg border border-red-400/20 bg-red-400/[0.07] p-4 text-xs text-red-300">
                      {error}
                      <button type="submit" className="ml-3 underline">
                        Retry analysis
                      </button>
                    </div>
                  )}

                  {reproductionError && (
                    <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.07] p-4 text-xs text-amber-300">
                      Reproduction Planner: {reproductionError}
                      <p className="mt-2 text-gray-400">
                        Your AI diagnosis is still available below.
                      </p>
                      <button type="submit" className="mt-3 underline">
                        Retry full analysis
                      </button>
                    </div>
                  )}
                </form>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#10141d] p-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">
                    Agent orchestration
                  </h3>
                  <span className="rounded-md border border-amber-400/20 bg-amber-400/[0.07] px-2 py-1 text-[9px] font-semibold tracking-wider text-amber-300">
                    PIPELINE PREVIEW
                  </span>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  Connected analysis and planning pipeline.
                </p>

                <div className="mt-6 space-y-0">
                  {agents.map((agent, index) => {
                    const pipelineKeys = [
                      "triage",
                      "repository",
                      "diagnosis",
                      "reproduction",
                      "repair",
                      "verification",
                      "codeReview",
                    ];
                    const status =
                      pipelineTask?.agents?.[pipelineKeys[index]]?.status ??
                      "NOT_STARTED";
                    return (
                      <div
                        key={agent.name}
                        className="relative flex gap-4 pb-5 last:pb-0"
                      >
                        {index !== agents.length - 1 && (
                          <div className="absolute left-[15px] top-9 h-[calc(100%-20px)] w-px bg-white/10" />
                        )}
                        <div className="z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-indigo-400/20 bg-indigo-400/[0.08] text-sm text-indigo-300">
                          {agent.icon}
                        </div>
                        <div className="pt-0.5">
                          <p className="text-xs font-medium text-gray-200">
                            {agent.name}
                          </p>
                          <p className="mt-1 text-[11px] text-gray-600">
                            {agent.detail}
                          </p>
                        </div>
                        <span
                          className={`ml-auto pt-1 text-[9px] ${
                            status === "COMPLETED"
                              ? "text-emerald-400"
                              : status === "FAILED"
                                ? "text-red-400"
                                : status === "BLOCKED"
                                  ? "text-amber-400"
                                  : status === "RUNNING" || status === "QUEUED"
                                    ? "text-indigo-300"
                                    : "text-gray-600"
                          }`}
                        >
                          {status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {result && (
              <section className="space-y-5 rounded-2xl border border-indigo-400/20 bg-[#10141d] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">
                      AI Diagnosis Results
                    </h2>
                    <p className="mt-1 text-xs text-gray-500">
                      Repository analysis completed successfully.
                    </p>
                  </div>
                  <span className="rounded-md border border-emerald-400/20 bg-emerald-400/[0.07] px-3 py-2 text-xs text-emerald-300">
                    AI Analysis Complete
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">Files analyzed</p>
                    <p className="mt-2 text-2xl font-semibold">
                      {result.analyzedFiles}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">AI model</p>
                    <p className="mt-2 break-all text-sm font-semibold">
                      {result.model}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">Confidence</p>
                    <p className="mt-2 text-2xl font-semibold capitalize">
                      {result.diagnosis.confidence}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-indigo-300">
                    Summary
                  </h3>
                  <p className="mt-2 text-sm leading-7 text-gray-300">
                    {result.diagnosis.summary}
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-indigo-300">
                    Root Cause Analysis
                  </h3>
                  <p className="mt-2 text-sm leading-7 text-gray-300">
                    {result.diagnosis.rootCause}
                  </p>
                </div>

                <div>
                  <h3 className="mb-3 text-sm font-semibold">
                    Detected Findings ({result.diagnosis.findings.length})
                  </h3>

                  {result.diagnosis.findings.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      No findings were returned by the AI analysis.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {result.diagnosis.findings.map((finding, index) => (
                        <div
                          key={`${finding.file}-${index}`}
                          className="rounded-xl border border-white/[0.08] bg-[#0b0e15] p-5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h4 className="text-sm font-semibold">
                              {finding.title}
                            </h4>
                            <span className="rounded-md bg-amber-400/10 px-2 py-1 text-[10px] font-semibold uppercase text-amber-300">
                              {finding.severity}
                            </span>
                          </div>

                          <p className="mt-2 break-all text-xs text-indigo-300">
                            {finding.file}
                            {finding.lineNumber
                              ? ` · Line ${finding.lineNumber}`
                              : ""}
                          </p>

                          <p className="mt-3 text-xs leading-6 text-gray-400">
                            {finding.explanation}
                          </p>

                          <div className="mt-3 rounded-lg bg-black/30 p-3">
                            <p className="mb-2 text-[10px] font-semibold uppercase text-gray-500">
                              Source evidence
                            </p>
                            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-xs leading-5 text-gray-300">
                              {finding.evidence}
                            </pre>
                          </div>

                          <p className="mt-3 text-xs leading-6 text-emerald-300">
                            Recommendation: {finding.recommendation}
                          </p>
                          <p className="mt-2 text-[10px] text-gray-500">
                            Finding confidence: {finding.confidence}
                          </p>
                          <button
                            type="button"
                            onClick={() => generatePatch(finding)}
                            disabled={!pipelineTask}
                            className="mt-4 rounded-lg border border-indigo-400/30 bg-indigo-400/[0.08] px-3 py-2 text-[11px] font-semibold text-indigo-300 disabled:opacity-40"
                          >
                            Generate proposed repair
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-semibold">Suggested Tests</h3>
                  <ul className="mt-2 list-disc space-y-2 pl-5 text-xs leading-6 text-gray-400">
                    {result.diagnosis.suggestedTests.map((test, index) => (
                      <li key={index}>{test}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="text-sm font-semibold">
                    Missing Information
                  </h3>
                  <ul className="mt-2 list-disc space-y-2 pl-5 text-xs leading-6 text-gray-400">
                    {result.diagnosis.missingInformation.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>

                <p className="border-t border-white/[0.07] pt-4 text-[11px] text-amber-300">
                  AI analysis only. Findings have not yet been reproduced or independently verified by executing tests.
                </p>
              </section>
            )}

            {reproduction && (
              <section className="space-y-6 rounded-2xl border border-purple-400/20 bg-[#10141d] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">
                      Reproduction Planner
                    </h2>
                    <p className="mt-1 text-xs text-gray-500">
                      AI-generated test plans based on evidence-backed findings.
                    </p>
                  </div>
                  <span className="rounded-md border border-purple-400/20 bg-purple-400/[0.07] px-3 py-2 text-xs text-purple-300">
                    PLAN GENERATED
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">Reproduction cases</p>
                    <p className="mt-2 text-2xl font-semibold">
                      {reproduction.cases.length}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">Execution status</p>
                    <p className="mt-2 text-sm font-semibold text-amber-300">
                      NOT EXECUTED
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0b0e15] p-4">
                    <p className="text-xs text-gray-500">AI model</p>
                    <p className="mt-2 break-all text-sm font-semibold">
                      {reproduction.model}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-purple-300">
                    Planning Summary
                  </h3>
                  <p className="mt-2 text-sm leading-7 text-gray-300">
                    {reproduction.summary}
                  </p>
                </div>

                {reproduction.environmentRequirements.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold">
                      Environment Requirements
                    </h3>
                    <ul className="mt-2 list-disc space-y-2 pl-5 text-xs leading-6 text-gray-400">
                      {reproduction.environmentRequirements.map(
                        (item, index) => (
                          <li key={index}>{item}</li>
                        )
                      )}
                    </ul>
                  </div>
                )}

                <div className="space-y-5">
                  <h3 className="text-sm font-semibold">
                    Generated Reproduction Cases
                  </h3>

                  {reproduction.cases.map((testCase) => (
                    <article
                      key={testCase.id}
                      className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0b0e15] p-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-semibold text-purple-300">
                            {testCase.id}
                          </p>
                          <h4 className="mt-1 text-sm font-semibold">
                            {testCase.findingTitle}
                          </h4>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <span className="rounded-md bg-amber-400/10 px-2 py-1 text-[10px] uppercase text-amber-300">
                            {testCase.severity}
                          </span>
                          <span className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-gray-400">
                            {testCase.status}
                          </span>
                        </div>
                      </div>

                      <div>
                        <h5 className="text-xs font-semibold text-indigo-300">
                          Objective
                        </h5>
                        <p className="mt-2 text-xs leading-6 text-gray-400">
                          {testCase.objective}
                        </p>
                      </div>

                      {testCase.prerequisites.length > 0 && (
                        <div>
                          <h5 className="text-xs font-semibold">
                            Prerequisites
                          </h5>
                          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-6 text-gray-400">
                            {testCase.prerequisites.map((item, index) => (
                              <li key={index}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div>
                        <h5 className="text-xs font-semibold">
                          Reproduction Steps
                        </h5>
                        <ol className="mt-2 list-decimal space-y-2 pl-5 text-xs leading-6 text-gray-400">
                          {testCase.steps.map((step, index) => (
                            <li key={index}>{step}</li>
                          ))}
                        </ol>
                      </div>

                      {testCase.testInputs.length > 0 && (
                        <div>
                          <h5 className="text-xs font-semibold">
                            Test Inputs
                          </h5>
                          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-6 text-gray-400">
                            {testCase.testInputs.map((item, index) => (
                              <li key={index}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="rounded-lg border border-emerald-400/10 bg-emerald-400/[0.04] p-4">
                        <h5 className="text-xs font-semibold text-emerald-300">
                          Expected Result
                        </h5>
                        <p className="mt-2 text-xs leading-6 text-gray-300">
                          {testCase.expectedResult}
                        </p>
                      </div>

                      {testCase.failureConditions.length > 0 && (
                        <div>
                          <h5 className="text-xs font-semibold text-red-300">
                            Failure Conditions
                          </h5>
                          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-6 text-gray-400">
                            {testCase.failureConditions.map((item, index) => (
                              <li key={index}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {testCase.verificationChecklist.length > 0 && (
                        <div>
                          <h5 className="text-xs font-semibold text-indigo-300">
                            Verification Checklist
                          </h5>
                          <ul className="mt-2 space-y-2 text-xs leading-6 text-gray-400">
                            {testCase.verificationChecklist.map(
                              (item, index) => (
                                <li key={index} className="flex gap-2">
                                  <span className="text-indigo-300">□</span>
                                  <span>{item}</span>
                                </li>
                              )
                            )}
                          </ul>
                        </div>
                      )}
                    </article>
                  ))}
                </div>

                {reproduction.limitations.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold">
                      Planning Limitations
                    </h3>
                    <ul className="mt-2 list-disc space-y-2 pl-5 text-xs leading-6 text-gray-400">
                      {reproduction.limitations.map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.05] p-4">
                  <p className="text-xs font-semibold text-amber-300">
                    Safety & Execution Notice
                  </p>
                  <p className="mt-2 text-xs leading-6 text-gray-400">
                    {reproduction.safety.message}
                  </p>
                  <div className="mt-3 grid gap-2 text-[11px] text-gray-400 sm:grid-cols-2">
                    <p>
                      Source code executed:{" "}
                      {reproduction.safety.sourceCodeExecuted ? "Yes" : "No"}
                    </p>
                    <p>
                      Tests executed:{" "}
                      {reproduction.safety.testsExecuted ? "Yes" : "No"}
                    </p>
                    <p>
                      Real data accessed:{" "}
                      {reproduction.safety.realDataAccessed ? "Yes" : "No"}
                    </p>
                    <p>
                      Evidence matched:{" "}
                      {reproduction.safety.evidenceValidated ? "Yes" : "No"}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {(patches.length > 0 || pipelineError) && (
              <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#10141d] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">Repair & Verification</h2>
                    <p className="mt-1 text-xs text-gray-500">
                      Proposed patches are never applied automatically.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={runVerification} disabled={!pipelineTask} className="rounded-lg border border-white/10 px-3 py-2 text-xs">
                      Run verification
                    </button>
                    <button type="button" onClick={runReview} disabled={patches.length === 0} className="rounded-lg border border-indigo-400/30 px-3 py-2 text-xs text-indigo-300">
                      Run code review
                    </button>
                  </div>
                </div>

                {pipelineError && (
                  <div className="rounded-lg border border-red-400/20 bg-red-400/[0.07] p-4 text-xs text-red-300">
                    {pipelineError}
                  </div>
                )}

                {patches.map((patch) => (
                  <div key={patch.id} className="rounded-xl border border-white/[0.08] bg-[#0b0e15] p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs text-indigo-300">{patch.file}</p>
                        <p className="mt-2 text-xs text-gray-400">{patch.explanation}</p>
                      </div>
                      <span className="text-[10px] font-semibold text-amber-300">{patch.status}</span>
                    </div>
                    <pre className="mt-4 max-h-72 overflow-auto rounded-lg border border-white/[0.07] bg-black/30 p-4 text-[11px] leading-5 text-gray-300">
                      {patch.unifiedDiff}
                    </pre>
                    {patch.status === "PENDING" && (
                      <div className="mt-4 flex gap-2">
                        <button type="button" onClick={() => decidePatch(patch.id, "approve")} className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-white">
                          Approve
                        </button>
                        <button type="button" onClick={() => decidePatch(patch.id, "reject")} className="rounded-lg border border-red-400/30 px-3 py-2 text-xs text-red-300">
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}

                {verification && (
                  <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.05] p-4 text-xs">
                    <p className="font-semibold text-amber-300">Evidence Gate: {String((verification as { evidenceStatus?: string }).evidenceStatus)}</p>
                    <p className="mt-2 text-gray-400">{String((verification as { message?: string }).message)}</p>
                  </div>
                )}

                {review && (
                  <div className="rounded-lg border border-indigo-400/20 bg-indigo-400/[0.05] p-4 text-xs">
                    <p className="font-semibold text-indigo-300">Code Review Report</p>
                    <pre className="mt-3 whitespace-pre-wrap text-gray-300">{JSON.stringify(review, null, 2)}</pre>
                  </div>
                )}

                {review && (
                  <div className="rounded-lg border border-white/[0.08] bg-[#0b0e15] p-5 text-xs">
                    <h3 className="font-semibold text-gray-200">Final Engineering Report</h3>
                    <dl className="mt-3 grid gap-2 text-gray-400 sm:grid-cols-2">
                      <div><dt className="text-gray-600">Task</dt><dd>{pipelineTask?.id ?? "Unavailable"}</dd></div>
                      <div><dt className="text-gray-600">Diagnosis</dt><dd>{result?.analysisStatus ?? "Unavailable"}</dd></div>
                      <div><dt className="text-gray-600">Reproduction</dt><dd>{reproduction?.executionStatus ?? "NOT_EXECUTED"}</dd></div>
                      <div><dt className="text-gray-600">Verification</dt><dd>{String((verification as { evidenceStatus?: string } | null)?.evidenceStatus ?? "NOT_RUN")}</dd></div>
                      <div><dt className="text-gray-600">Patch decisions</dt><dd>{patches.map((patch) => `${patch.id}:${patch.status}`).join(", ") || "None"}</dd></div>
                      <div><dt className="text-gray-600">Review</dt><dd>{String((review as { approvalRecommendation?: string }).approvalRecommendation ?? "Unavailable")}</dd></div>
                    </dl>
                  </div>
                )}
              </section>
            )}

            <div className="grid gap-6 xl:grid-cols-2">
              <div className="rounded-2xl border border-white/[0.08] bg-[#10141d] p-6">
                <h3 className="text-sm font-semibold">Evidence Gate</h3>
                <p className="mt-2 text-xs text-gray-500">
                  A fix is only verified when execution evidence supports it.
                </p>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {[
                    ["Verified", "✓", "All required checks pass", "emerald"],
                    ["Partially verified", "◐", "Some checks remain incomplete", "amber"],
                    ["Blocked", "⊘", "Verification failed or unavailable", "red"],
                  ].map(([name, icon, detail, color]) => (
                    <div
                      key={name}
                      className="rounded-xl border border-white/[0.07] bg-[#0b0e15] p-4"
                    >
                      <span
                        className={`text-lg ${
                          color === "emerald"
                            ? "text-emerald-400"
                            : color === "amber"
                              ? "text-amber-400"
                              : "text-red-400"
                        }`}
                      >
                        {icon}
                      </span>
                      <p className="mt-3 text-xs font-semibold">{name}</p>
                      <p className="mt-2 text-[10px] leading-5 text-gray-600">
                        {detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#10141d] p-6">
                <h3 className="text-sm font-semibold">Latest activity</h3>
                <p className="mt-2 text-xs text-gray-500">
                  Your engineering activity will appear here.
                </p>
                <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-white/10 py-8 text-center">
                  <span className="text-2xl text-gray-600">◷</span>
                  <p className="mt-3 text-xs font-medium text-gray-400">
                    {submitted ? "Analysis completed" : "No activity yet"}
                  </p>
                  <p className="mt-1 text-[11px] text-gray-600">
                    {submitted
                      ? "Your latest diagnosis is available above."
                      : "Your first repair task will appear here."}
                  </p>
                </div>
              </div>
            </div>

            <footer className="flex flex-col justify-between gap-2 border-t border-white/[0.07] pt-5 text-[10px] text-gray-600 sm:flex-row">
              <p>ProofPatch AI · Autonomous Software Repair Engineer</p>
              <p>Evidence over assumptions. Human approval before changes.</p>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
