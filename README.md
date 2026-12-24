# ProofPatch AI

ProofPatch AI is an evidence-gated engineering dashboard for analyzing public GitHub repositories, diagnosing bug reports, planning reproductions, proposing patches, and recording verification results.

## Stack

- Next.js 16, React 19, TypeScript, and Tailwind CSS
- Express 5 and TypeScript
- Google Gemini through `@google/genai`
- GitHub REST API
- Zod request validation
- In-memory task history (no database required for local demonstrations)

## Setup

```powershell
cd D:\ProofPatchAI
npm install
```

Create or update the root `.env`:

```text
GEMINI_API_KEY=your_key_here
API_PORT=5000
NEXT_PUBLIC_API_URL=http://localhost:5000
```

Never commit real API keys.

## Run

```powershell
npm run dev
```

- Web: `http://localhost:3000`
- API: `http://localhost:5000`

## API

- `GET /api/health`
- `POST /api/repositories/analyze`
- `POST /api/ai/diagnose`
- `POST /api/reproduction/plan`
- `GET /api/tasks`
- `POST /api/tasks`
- `GET /api/tasks/:id`
- `POST /api/tasks/:id/triage`
- `POST /api/tasks/:id/verification`
- `POST /api/tasks/:id/review`
- `POST /api/repair/generate`
- `POST /api/repair/patches/:id/approve`
- `POST /api/repair/patches/:id/reject`

## Agent workflow

The pipeline uses independent task states: `NOT_STARTED`, `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `BLOCKED`, and `AWAITING_APPROVAL`.

Repository inspection is read-only. AI findings require exact evidence from supplied source files. Reproduction plans are always marked not executed. Repair generation proposes changes but never writes or applies source code automatically. Verification never executes repository code on the host. Docker availability is detected and execution is blocked unless an approved isolated workspace workflow is configured.

## Security

- Public GitHub URLs only
- Source and generated-file exclusions
- 18-file and 700 KB limits
- Secret redaction
- Path traversal and absolute-path patch rejection
- Request size limits
- Request IDs
- Repository content is treated as untrusted data

## Testing

```powershell
npm test
npm run build
npm run lint
```

Gemini behavior must be tested with mocked responses; the test suite does not require a live API key.

## Demo

1. Start the application.
2. Enter a public GitHub repository.
3. Describe expected and actual behavior.
4. Review repository analysis, evidence-backed diagnosis, and reproduction plans.
5. Generate and review a repair patch.
6. Approve or reject it explicitly; approval records intent but does not overwrite source files.
7. Run verification and inspect the evidence gate.

## Known limitations

- Task history is in memory and resets when the API restarts.
- Public repositories only.
- Verification requires an approved Docker-based implementation to execute tests; the current endpoint safely reports infrastructure state.
- A repair patch is a Gemini-assisted proposal until a workspace-specific patch application workflow is approved.
