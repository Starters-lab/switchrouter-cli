import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Strips single-line (`//`) and multi-line (`/* *\/`) comments and trailing commas
 * from JSONC content while respecting quoted strings so JSON.parse succeeds.
 */
export function stripJsonCommentsAndTrailingCommas(input: string): string {
  let result = "";
  let inString = false;
  let stringEscape = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      result += ch;
      if (stringEscape) {
        stringEscape = false;
      } else if (ch === "\\") {
        stringEscape = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    // Multi-line comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        i += 1;
      }
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }

  // Strip trailing commas before } or ]
  return result.replace(/,(\s*[}\]])/g, "$1");
}

export function parseJsoncObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const cleaned = stripJsonCommentsAndTrailingCommas(trimmed);
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  return parsed as Record<string, unknown>;
}

/**
 * Preserves any leading `//` or `/* *\/` header comments at the top of a JSONC file
 * when writing back a merged configuration object.
 */
export function extractLeadingJsoncHeader(raw: string): string {
  const lines = raw.split(/\r?\n/);
  const headerLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      trimmed === "" ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("/*") ||
      trimmed.startsWith("*")
    ) {
      headerLines.push(line);
    } else {
      break;
    }
  }
  const joined = headerLines.join("\n").trim();
  return joined ? `${joined}\n` : "";
}

export function backupFileIfExists(filePath: string): string | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const backupPath = `${filePath}.bak`;
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

export function ensureGitignoreEntries(
  projectDir: string,
  entries: string[],
): boolean {
  const gitignorePath = path.join(projectDir, ".gitignore");
  const existing = fs.existsSync(gitignorePath)
    ? fs.readFileSync(gitignorePath, "utf8")
    : "";
  const existingLines = new Set(
    existing
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );

  const missing = entries.filter((entry) => !existingLines.has(entry));
  if (missing.length === 0) {
    return false;
  }

  const prefix =
    existing.length > 0 && !existing.endsWith("\n") ? `${existing}\n` : existing;
  const block = `# SwitchRouter local secrets\n${missing.join("\n")}\n`;
  fs.writeFileSync(gitignorePath, `${prefix}${block}`, "utf8");
  return true;
}
