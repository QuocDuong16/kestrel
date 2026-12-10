import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO_ROOT = resolve(import.meta.dirname, "..");

/**
 * Extracts the section matching `## [x.y.z]` or `## [vx.y.z]` from CHANGELOG.md markdown.
 * Returns trimmed section contents (without the `## [...]` heading itself), or `null` if absent.
 */
export function extractChangelogSection(markdown, rawVersion) {
  const bare = String(rawVersion).trim().replace(/^v/i, "");
  if (!bare) return null;

  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headingPattern = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$)`, "i");

  const lines = markdown.split(/\r?\n/);
  let collecting = false;
  const collected = [];

  for (const line of lines) {
    if (!collecting) {
      if (headingPattern.test(line.trim())) {
        collecting = true;
      }
      continue;
    }

    if (/^##\s+/.test(line.trim())) {
      break;
    }
    collected.push(line);
  }

  const body = collected.join("\n").trim();
  return body.length > 0 ? body : null;
}

/**
 * Generates concise markdown release notes from commits between the previous tag and HEAD.
 */
export function generateGitCommitNotes(currentTag, root = REPO_ROOT) {
  const prevTagRes = spawnSync(
    "git",
    ["describe", "--tags", "--abbrev=0", `${currentTag}^`],
    { cwd: root, encoding: "utf8" },
  );
  const prevTag = prevTagRes.status === 0 ? prevTagRes.stdout.trim() : "";
  const range = prevTag ? `${prevTag}..HEAD` : "HEAD";

  const logRes = spawnSync(
    "git",
    ["log", range, "--no-merges", "--pretty=format:- %s (%h)", "-n", "30"],
    { cwd: root, encoding: "utf8" },
  );

  const commits = logRes.status === 0 ? logRes.stdout.trim() : "";
  if (commits) {
    return `### Changes\n${commits}`;
  }
  return "### Changes\n- Maintenance and stability improvements.";
}

/**
 * Resolves release notes for `rawVersion`: prefers `CHANGELOG.md`, falling back to git commit log.
 */
export function resolveReleaseNotes(rawVersion, root = REPO_ROOT) {
  const changelogPath = resolve(root, "CHANGELOG.md");
  if (existsSync(changelogPath)) {
    const markdown = readFileSync(changelogPath, "utf8");
    const section = extractChangelogSection(markdown, rawVersion);
    if (section) {
      return section;
    }
  }
  return generateGitCommitNotes(rawVersion, root);
}

function main() {
  const args = process.argv.slice(2);
  const rawVersion = args.find((arg) => !arg.startsWith("--"));
  if (!rawVersion) {
    console.error(
      "Usage: node scripts/extract-release-notes.mjs <vX.Y.Z> [--github-output] [--output <file>]",
    );
    process.exit(1);
  }

  const notes = resolveReleaseNotes(rawVersion);
  const outIdx = args.indexOf("--output");
  if (outIdx >= 0 && args[outIdx + 1]) {
    writeFileSync(args[outIdx + 1], `${notes}\n`, "utf8");
  }

  if (args.includes("--github-output")) {
    const ghOutput = process.env.GITHUB_OUTPUT;
    if (!ghOutput) {
      throw new Error("GITHUB_OUTPUT environment variable is not set.");
    }
    const delimiter = "KESTREL_RELEASE_NOTES_EOF";
    appendFileSync(ghOutput, `body<<${delimiter}\n${notes}\n${delimiter}\n`, "utf8");
    return;
  }

  process.stdout.write(`${notes}\n`);
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main();
}
