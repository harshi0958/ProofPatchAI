import { GoogleGenAI } from "@google/genai";

export type GeminiRequest = {
  prompt: string;
  models?: string[];
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
};

export class GeminiUnavailableError extends Error {
  status: number;

  constructor(message: string, status = 503) {
    super(message);
    this.name = "GeminiUnavailableError";
    this.status = status;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorStatus(error: unknown): number {
  if (!error || typeof error !== "object") return 0;
  const record = error as Record<string, unknown>;
  const candidates = [
    record.status,
    record.statusCode,
    (record.response as Record<string, unknown> | undefined)?.status,
  ];
  for (const candidate of candidates) {
    const status = Number(candidate);
    if (Number.isInteger(status) && status >= 100 && status <= 599) return status;
  }
  return 0;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown Gemini error";
  }
}

function retryable(error: unknown): boolean {
  const status = errorStatus(error);
  if ([429, 500, 502, 503, 504].includes(status)) return true;
  const message = errorMessage(error).toLowerCase();
  return [
    "fetch failed",
    "network",
    "timeout",
    "timed out",
    "empty response",
    "econnreset",
    "econnrefused",
    "socket",
  ].some((part) => message.includes(part));
}

export function parseJsonObject(text: string): Record<string, unknown> {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("Gemini response does not contain JSON.");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i++) {
    const char = cleaned[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(cleaned.slice(start, i + 1));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Gemini returned a JSON value instead of an object.");
          }
          return parsed as Record<string, unknown>;
        } catch (error) {
          throw new Error(
            `Gemini returned malformed JSON: ${error instanceof Error ? error.message : "parse failed"}`
          );
        }
      }
    }
  }
  throw new Error("Gemini returned incomplete JSON.");
}

export async function generateGeminiJson(request: GeminiRequest) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiUnavailableError("Gemini API key is not configured.", 503);

  const ai = new GoogleGenAI({ apiKey });
  const models = request.models ?? [
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ];
  let lastError: unknown;

  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const timeout = AbortSignal.timeout(request.timeoutMs ?? 45_000);
        const response = await ai.models.generateContent({
          model,
          contents: request.prompt,
          config: {
            temperature: request.temperature ?? 0.2,
            maxOutputTokens: request.maxOutputTokens ?? 4096,
            responseMimeType: "application/json",
            abortSignal: timeout,
          },
        });
        const text = response.text?.trim();
        if (!text) throw new Error("Gemini returned an empty response.");
        return { parsed: parseJsonObject(text), model, text };
      } catch (error) {
        lastError = error;
        if (!retryable(error)) {
          const status = errorStatus(error);
          throw new GeminiUnavailableError(errorMessage(error), status || 502);
        }
        if (attempt < 2) await sleep(500 * attempt + Math.floor(Math.random() * 250));
      }
    }
  }

  throw new GeminiUnavailableError(
    `Gemini is temporarily unavailable: ${errorMessage(lastError)}`,
    503
  );
}
