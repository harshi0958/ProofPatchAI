
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";

import repositoryRouter from "./routes/repository.js";
import aiRouter from "./routes/ai.js";
import reproductionRouter from "./routes/reproduction.js";
import pipelineRouter from "./routes/pipeline.js";

const currentFile = fileURLToPath(import.meta.url);
const currentDirectory = path.dirname(currentFile);

dotenv.config({
  path: path.resolve(currentDirectory, "../../../.env")
});

const app = express();
const PORT = Number(process.env.API_PORT) || 5000;

app.use(helmet());
app.use(cors({ origin: "http://localhost:3000" }));
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  const requestId = req.headers["x-request-id"]?.toString() ?? cryptoRandomRequestId();
  res.setHeader("x-request-id", requestId);
  next();
});

function cryptoRandomRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

app.get("/api/health", (_req, res) => {
  res.json({
    success: true,
    service: "ProofPatch AI API",
    status: "running",
    timestamp: new Date().toISOString()
  });
});

app.use("/api/repositories", repositoryRouter);
app.use("/api/ai", aiRouter);
app.use("/api/reproduction", reproductionRouter);
app.use("/api", pipelineRouter);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: "API route not found.",
  });
});

app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : "Request failed.";
  if (error && typeof error === "object" && "type" in error && error.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      error: "Malformed JSON request.",
      requestId: res.getHeader("x-request-id"),
    });
  }
  console.error("Unhandled API error", {
    requestId: res.getHeader("x-request-id"),
    method: req.method,
    path: req.path,
    message,
  });
  return res.status(500).json({
    success: false,
    error: "An unexpected server error occurred.",
    requestId: res.getHeader("x-request-id"),
  });
});

app.listen(PORT, () => {
  console.log(`ProofPatch API running at http://localhost:${PORT}`);
});
