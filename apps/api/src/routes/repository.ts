import { Router } from "express";

const router = Router();

const GITHUB_API = "https://api.github.com";
const HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "ProofPatchAI",
};

const MAX_FILES = 18;
const MAX_FILE_SIZE = 120_000;
const MAX_TOTAL_SIZE = 700_000;

type TreeFile = {
  path: string;
  type: string;
  size?: number;
};

type InspectedFile = {
  path: string;
  size: number;
  lineCount: number;
  content: string;
};

function parseGitHubUrl(input: string) {
  try {
    const url = new URL(input.trim());

    if (url.protocol !== "https:" || url.hostname !== "github.com") {
      return null;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length !== 2) return null;

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/, "");

    if (!owner || !repo) return null;

    return { owner, repo };
  } catch {
    return null;
  }
}

async function githubGet(url: string) {
  const response = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new Error("Repository or requested resource not found. Check that it is public.");
    }

    if (response.status === 403 || response.status === 429) {
      throw new Error("GitHub API rate limit reached. Try again later.");
    }

    throw new Error(`GitHub API request failed with status ${response.status}.`);
  }

  return response.json();
}

function isSafeTextFile(path: string) {
  const lower = path.toLowerCase();
  const parts = lower.split("/");

  if (
    parts.some((part) =>
      [
        "node_modules",
        ".git",
        "dist",
        "build",
        ".next",
        "coverage",
        "uploads",
        "artifacts",
        "cache",
        "vendor",
      ].includes(part)
    )
  ) {
    return false;
  }

  if (
    /(^|\/)\.env($|\.)/i.test(path) ||
    /(secret|credential|private[_-]?key)/i.test(path) ||
    /\.(lock|map|png|jpe?g|gif|webp|ico|pdf|pptx?|docx?|mp4|zip|traineddata|bak|backup)$/i.test(path)
  ) {
    return false;
  }

  return /\.(ts|tsx|js|jsx|mjs|cjs|json|prisma|sql|md|ya?ml)$/i.test(path);
}

function scoreFile(path: string) {
  const lower = path.toLowerCase();
  let score = 0;

  if (/(^|\/)package\.json$/.test(lower)) score += 100;
  if (/(^|\/)readme\.md$/.test(lower)) score += 95;
  if (/prisma\/schema\.prisma$/.test(lower)) score += 95;
  if (/(^|\/)tsconfig\.json$/.test(lower)) score += 75;
  if (/next\.config\.|vite\.config\.|\.config\.(ts|js|mjs)$/.test(lower)) score += 65;
  if (/(^|\/)server\.(ts|js)$/.test(lower)) score += 85;
  if (/(^|\/)routes?\//.test(lower)) score += 80;
  if (/(^|\/)controllers?\//.test(lower)) score += 80;
  if (/(^|\/)middleware\//.test(lower)) score += 75;
  if (/(^|\/)services?\//.test(lower)) score += 70;
  if (/(^|\/)test(s)?\//.test(lower) || /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(lower)) score += 60;
  if (/\.(ts|tsx|js|jsx)$/.test(lower)) score += 20;
  if (/\.(json|prisma|sql|ya?ml)$/.test(lower)) score += 15;

  return score;
}

async function readRawFile(
  owner: string,
  repo: string,
  branch: string,
  path: string
): Promise<string | null> {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url =
    `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/` +
    `${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${encodedPath}`;

  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "ProofPatchAI" },
      signal: AbortSignal.timeout(12_000),
    });

    if (!response.ok) return null;

    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (contentLength > MAX_FILE_SIZE) return null;

    const content = await response.text();
    if (Buffer.byteLength(content, "utf8") > MAX_FILE_SIZE) return null;

    return content;
  } catch {
    return null;
  }
}

router.post("/analyze", async (req, res) => {
  try {
    const repositoryUrl = req.body?.repositoryUrl;

    if (typeof repositoryUrl !== "string" || !repositoryUrl.trim()) {
      return res.status(400).json({
        success: false,
        error: "A GitHub repository URL is required.",
      });
    }

    const parsed = parseGitHubUrl(repositoryUrl);

    if (!parsed) {
      return res.status(400).json({
        success: false,
        error: "Enter a valid public GitHub URL, such as https://github.com/owner/repository.",
      });
    }

    const { owner, repo } = parsed;

    const metadata = await githubGet(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    ) as {
      full_name: string;
      description: string | null;
      html_url: string;
      default_branch: string;
      language: string | null;
      stargazers_count: number;
      forks_count: number;
      size: number;
      updated_at: string;
    };

    const branch = metadata.default_branch;

    const treeResult = await githubGet(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}` +
      `/git/trees/${encodeURIComponent(branch)}?recursive=1`
    ) as {
      truncated?: boolean;
      tree?: TreeFile[];
    };

    const allFiles = (treeResult.tree ?? []).filter(
      (item) => item.type === "blob"
    );

    const packageManifests = allFiles
      .filter((file) => /(^|\/)package\.json$/i.test(file.path))
      .map((file) => file.path);

    const testFiles = allFiles
      .filter((file) =>
        /(^|\/)test(s)?\//i.test(file.path) ||
        /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(file.path)
      )
      .map((file) => file.path);

    const sourceFiles = allFiles
      .filter((file) => /\.(ts|tsx|js|jsx)$/i.test(file.path))
      .map((file) => file.path);

    const selectedFiles = allFiles
      .filter((file) => isSafeTextFile(file.path))
      .filter((file) => (file.size ?? 0) <= MAX_FILE_SIZE)
      .sort((a, b) => scoreFile(b.path) - scoreFile(a.path))
      .slice(0, MAX_FILES);

    const inspectedFiles: InspectedFile[] = [];
    let totalBytes = 0;

    for (const file of selectedFiles) {
      if (totalBytes >= MAX_TOTAL_SIZE) break;

      const content = await readRawFile(owner, repo, branch, file.path);
      if (content === null) continue;

      const size = Buffer.byteLength(content, "utf8");

      if (totalBytes + size > MAX_TOTAL_SIZE) continue;

      totalBytes += size;

      inspectedFiles.push({
        path: file.path,
        size,
        lineCount: content.split(/\r?\n/).length,
        content,
      });
    }

    const findings: Array<{
      severity: string;
      title: string;
      evidence: string;
      file: string;
    }> = [];

    if (packageManifests.length === 0) {
      findings.push({
        severity: "info",
        title: "No package.json found",
        evidence: "No package.json manifest was found in the repository file tree.",
        file: "package.json",
      });
    }

    if (packageManifests.length > 1) {
      findings.push({
        severity: "info",
        title: "Multiple package manifests detected",
        evidence: `Found ${packageManifests.length} package.json files. This may indicate a monorepo or separate applications.`,
        file: packageManifests.join(", "),
      });
    }

    if (testFiles.length === 0) {
      findings.push({
        severity: "info",
        title: "No test files detected",
        evidence: "No files matching common test folder or test/spec filename patterns were found.",
        file: "Repository file tree",
      });
    }

    for (const file of inspectedFiles) {
      if (!file.path.toLowerCase().endsWith("package.json")) continue;

      try {
        const packageData = JSON.parse(file.content);

        if (
          !packageData.scripts ||
          Object.keys(packageData.scripts).length === 0
        ) {
          findings.push({
            severity: "low",
            title: "No npm scripts configured",
            evidence: `The inspected manifest at ${file.path} does not define npm scripts.`,
            file: file.path,
          });
        }
      } catch {
        findings.push({
          severity: "high",
          title: "Invalid package.json",
          evidence: `The inspected manifest at ${file.path} could not be parsed as valid JSON.`,
          file: file.path,
        });
      }
    }

    const topLevelFolders = [
      ...new Set(
        allFiles
          .map((file) => file.path.split("/")[0])
          .filter((part) =>
            allFiles.some((file) => file.path.startsWith(`${part}/`))
          )
      ),
    ];

    const fileExtensions: Record<string, number> = {};

    for (const file of allFiles) {
      const match = file.path.match(/\.([a-zA-Z0-9]+)$/);
      if (match) {
        const extension = `.${match[1].toLowerCase()}`;
        fileExtensions[extension] = (fileExtensions[extension] ?? 0) + 1;
      }
    }

    return res.json({
      success: true,
      message: "Deep repository inspection completed.",
      repository: {
        name: metadata.full_name,
        description: metadata.description,
        url: metadata.html_url,
        defaultBranch: branch,
        primaryLanguage: metadata.language,
        stars: metadata.stargazers_count,
        forks: metadata.forks_count,
        sizeKB: metadata.size,
        lastUpdated: metadata.updated_at,
      },
      structure: {
        totalFiles: allFiles.length,
        truncated: Boolean(treeResult.truncated),
        topLevelFolders,
        fileExtensions,
        files: allFiles.slice(0, 100).map((file) => ({
          path: file.path,
          size: file.size ?? null,
        })),
      },
      inspection: {
        packageManifests,
        testFiles,
        sourceFileCount: sourceFiles.length,
        inspectedFileCount: inspectedFiles.length,
        inspectedBytes: totalBytes,
        files: inspectedFiles.map((file) => ({
          path: file.path,
          size: file.size,
          lineCount: file.lineCount,
        })),
      },
      inspectedFiles: inspectedFiles.map((file) => file.path),
      sourceFiles: inspectedFiles,
      findings,
      limitations: [
        "This is deterministic repository inspection, not an AI diagnosis.",
        "No repository source code was modified or executed.",
        "No tests were executed.",
        `At most ${MAX_FILES} selected text files and ${MAX_TOTAL_SIZE} bytes were inspected.`,
        "Sensitive-looking files and generated or binary files are excluded.",
      ],
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Repository analysis failed.";

    return res.status(502).json({
      success: false,
      error: message,
    });
  }
});

export default router;