import fs from "fs";
import path from "path";
import crypto from "crypto";

const TEXT_EXTS = new Set([
  ".md",
  ".txt",
  ".rst",
  ".adoc",
  ".json",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".env",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".css",
  ".scss",
  ".html",
]);

function sha1(s) {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
}

export function makeIO(appDir) {
  const BASE = path.resolve(appDir);

  function safeResolve(relOrAbs) {
    const abs = path.resolve(BASE, relOrAbs);
    if (!(abs === BASE || abs.startsWith(BASE + path.sep))) {
      throw new Error(`Refusing to access outside the provided folder:\n${abs}`);
    }
    return abs;
  }

  function exists(rel) {
    try {
      return fs.existsSync(safeResolve(rel));
    } catch {
      return false;
    }
  }

  function isDirectory(rel) {
    try {
      return fs.statSync(safeResolve(rel)).isDirectory();
    } catch {
      return false;
    }
  }

  function readText(rel) {
    return fs.readFileSync(safeResolve(rel), "utf8");
  }

  function readJson(rel) {
    return JSON.parse(readText(rel));
  }
  function writeText(rel, content) {
    fs.writeFileSync(safeResolve(rel), content, "utf8");
  }

  function listFilesRecursively(relDir) {
    const out = [];
    const stack = [relDir];

    while (stack.length) {
      const curRel = stack.pop();
      const curAbs = safeResolve(curRel);
      const entries = fs.readdirSync(curAbs, { withFileTypes: true });

      for (const e of entries) {
        const childRel = path.join(curRel, e.name);
        if (e.isDirectory()) stack.push(childRel);
        else if (e.isFile()) out.push(childRel);
      }
    }

    return out
      .map((p) => p.split(path.sep).join("/"))
      .sort((a, b) => a.localeCompare(b));
  }

  function tryReadDocument(relPathPosix, maxChars = 12000) {
    const relOs = relPathPosix.split("/").join(path.sep);
    const ext = path.extname(relOs).toLowerCase();
    if (ext && !TEXT_EXTS.has(ext)) return null;

    try {
      const txt = readText(relOs);
      const clipped = txt.length > maxChars ? txt.slice(0, maxChars) : txt;

      return {
        path: relPathPosix,
        ext: ext || "(none)",
        chars: txt.length,
        sha1: sha1(txt),
        content: clipped,
        truncated: txt.length > maxChars,
      };
    } catch {
      return null;
    }
  }

  return {
    BASE,
    safeResolve,
    exists,
    isDirectory,
    readText,
    readJson,
    writeText,
    listFilesRecursively,
    tryReadDocument,
  };
}
