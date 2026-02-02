// src/patches.js

const ENTRY_CANDIDATES = [
  "src/index.js",
  "src/index.jsx",
  "src/index.tsx",
  "src/index.ts",
  "src/main.jsx",
  "src/main.js",
  "src/main.tsx",
  "src/main.ts",
];

export function findEntryFile(io) {
  for (const rel of ENTRY_CANDIDATES) {
    if (io.exists(rel)) return rel;
  }
  return null;
}

export function backupTextFile(io, relPath) {
  return { relPath, content: io.readText(relPath) };
}

export function restoreTextFile(io, backup) {
  io.writeText(backup.relPath, backup.content);
}

function hasCreateRootAlready(text) {
  return (
    /from\s+["']react-dom\/client["']/.test(text) &&
    /\bcreateRoot\s*\(/.test(text)
  );
}

function ensureCreateRootImport(text) {
  if (/from\s+["']react-dom\/client["']/.test(text)) return text;

  const importLine = `import { createRoot } from "react-dom/client";`;

  // Insert after last import statement
  const lines = text.split(/\r?\n/);
  let lastImportIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    if (/^\s*import\s/.test(lines[i])) lastImportIdx = i;
  }

  if (lastImportIdx === -1) {
    // No imports? Put it at top
    return [importLine, "", text].join("\n");
  }

  lines.splice(lastImportIdx + 1, 0, importLine);
  return lines.join("\n");
}

function removeReactDomDefaultImport(text) {
  // Remove ONLY the classic default import line(s) for ReactDOM:
  // import ReactDOM from "react-dom";
  // import * as ReactDOM from "react-dom";
  // (leave other react-dom imports alone)
  const lines = text.split(/\r?\n/);
  const filtered = lines.filter(
    (l) =>
      !/^\s*import\s+ReactDOM\s+from\s+["']react-dom["']\s*;?\s*$/.test(l) &&
      !/^\s*import\s+\*\s+as\s+ReactDOM\s+from\s+["']react-dom["']\s*;?\s*$/.test(l)
  );
  return filtered.join("\n");
}

function replaceReactDomRender(text) {
  // Match ReactDOM.render(<JSX>, document.getElementById('root'));
  // Works across newlines.
  const re =
    /ReactDOM\.render\(\s*([\s\S]*?)\s*,\s*document\.getElementById\(\s*(['"])root\2\s*\)\s*\)\s*;?/m;

  const m = text.match(re);
  if (!m) return { ok: false, reason: "Could not find ReactDOM.render(..., document.getElementById('root'))" };

  const jsx = m[1].trim();
  const replacement =
    `const root = createRoot(document.getElementById("root"));\n` +
    `root.render(${jsx});`;

  return { ok: true, text: text.replace(re, replacement) };
}

function verifyPatched(text) {
  const hasImport = /from\s+["']react-dom\/client["']/.test(text);
  const hasCreateRoot = /\bcreateRoot\s*\(/.test(text);
  const hasOldRender = /\bReactDOM\.render\s*\(/.test(text);

  const problems = [];
  if (!hasImport) problems.push("Missing import from react-dom/client");
  if (!hasCreateRoot) problems.push("Missing createRoot(...) call");
  if (hasOldRender) problems.push("ReactDOM.render(...) still present");

  return { ok: problems.length === 0, problems };
}

export function patchEntryToCreateRoot(io) {
  const entryRel = findEntryFile(io);
  if (!entryRel) {
    return { ok: false, reason: "No entry file found (tried src/index.* and src/main.*)" };
  }

  const backup = backupTextFile(io, entryRel);
  const original = backup.content;

  // If it already uses createRoot, no-op (but still confirm no ReactDOM.render)
  if (hasCreateRootAlready(original)) {
    const v = verifyPatched(original);
    if (v.ok) {
      return {
        ok: true,
        entryRel,
        backup,
        changeSummary: `No-op: ${entryRel} already uses createRoot.`,
      };
    }
    return { ok: false, entryRel, backup, reason: `Entry already references createRoot but verification failed: ${v.problems.join("; ")}` };
  }

  // 1) Ensure createRoot import exists
  let next = ensureCreateRootImport(original);

  // 2) Remove ReactDOM default import (only)
  next = removeReactDomDefaultImport(next);

  // 3) Replace ReactDOM.render(...) -> createRoot + root.render(...)
  const rr = replaceReactDomRender(next);
  if (!rr.ok) {
    return { ok: false, entryRel, backup, reason: rr.reason };
  }
  next = rr.text;

  // 4) Write and verify
  io.writeText(entryRel, next.endsWith("\n") ? next : next + "\n");
  const after = io.readText(entryRel);

  const v = verifyPatched(after);
  if (!v.ok) {
    // revert
    restoreTextFile(io, backup);
    return {
      ok: false,
      entryRel,
      backup,
      reason: `Patch verification failed; reverted. Problems: ${v.problems.join("; ")}`,
    };
  }

  return {
    ok: true,
    entryRel,
    backup,
    changeSummary: `Patched ${entryRel}: ReactDOM.render -> createRoot().render`,
  };
}
