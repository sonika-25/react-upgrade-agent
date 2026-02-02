// src/nodes.js
import { runCommand } from "./run.js";
import { patchEntryToCreateRoot } from "./patches.js";
import { editPackageJsonReactVersions } from "./edit.js";

export function makeNodes({ llm, io }) {
  // ---------- ROLE: Planner ----------
  async function plannerNode(state) {
    const system = [
      "You are the Planner role in a LangGraph agent.",
      "Task: inspect a CRA repo + its documents/ folder, then produce an upgrade + build plan.",
      "Return a short skeleton plan (8-12 bullets).",
    ].join("\n");

    const user = `App folder: ${state.appDir}`;

    const msg = await llm.invoke([
      { role: "system", content: system },
      { role: "user", content: user },
    ]);

    return { planSkeleton: msg.content };
  }

  // ---------- Inspect repo ----------
  async function inspectRepoNode() {
    const hasPackageJson = io.exists("package.json");
    const packageJson = hasPackageJson ? io.readJson("package.json") : null;

    const lockfiles = {
      packageLock: io.exists("package-lock.json"),
      yarnLock: io.exists("yarn.lock"),
      pnpmLock: io.exists("pnpm-lock.yaml"),
    };

    const hasSrc = io.exists("src") && io.isDirectory("src");
    const hasPublic = io.exists("public") && io.isDirectory("public");

    let react = null;
    let reactDom = null;
    let reactScripts = null;

    if (packageJson) {
      const deps = packageJson.dependencies || {};
      const devDeps = packageJson.devDependencies || {};
      react = deps.react || devDeps.react || null;
      reactDom = deps["react-dom"] || devDeps["react-dom"] || null;
      reactScripts = deps["react-scripts"] || devDeps["react-scripts"] || null;
    }

    const craSignals = {
      hasSrc,
      hasPublic,
      hasReactScripts: Boolean(reactScripts),
    };

    return {
      hasPackageJson,
      packageJson,
      lockfiles,
      craSignals,
      versions: { react, reactDom, reactScripts },
    };
  }

  // ---------- Load docs ----------
  async function loadDocumentsNode() {
    const documentsDirExists = io.exists("documents") && io.isDirectory("documents");
    if (!documentsDirExists) {
      return { documentsDirExists: false, documentsIndex: [], documentsRead: [] };
    }

    const all = io.listFilesRecursively("documents");
    const MAX_FILES_TO_READ = 20;
    const MAX_CHARS_PER_FILE = 12000;

    const read = [];
    for (const p of all.slice(0, MAX_FILES_TO_READ)) {
      const doc = io.tryReadDocument(p, MAX_CHARS_PER_FILE);
      if (doc) read.push(doc);
    }

    return {
      documentsDirExists: true,
      documentsIndex: all,
      documentsRead: read,
    };
  }

  // ---------- ROLE: Docs analyst ----------
  async function analyzeDocumentsNode(state) {
    const system = [
      "You are the Documentation Analyst role in a LangGraph agent.",
      "Summarize documents/ contents and extract constraints for upgrading/testing.",
      "If docs are missing, say so plainly.",
    ].join("\n");

    const payload = {
      documentsDirExists: state.documentsDirExists,
      documentsIndexCount: state.documentsIndex.length,
      documentsIndexPreview: state.documentsIndex.slice(0, 25),
      documentsRead: state.documentsRead.map((d) => ({
        path: d.path,
        ext: d.ext,
        chars: d.chars,
        sha1: d.sha1,
        truncated: d.truncated,
        content: d.content,
      })),
    };

    const msg = await llm.invoke([
      { role: "system", content: system },
      { role: "user", content: `Docs payload:\n${JSON.stringify(payload, null, 2)}` },
    ]);

    return { docSummary: msg.content };
  }

  // ---------- ROLE: Upgrade strategist ----------
  async function upgradePlannerNode(state) {
    const system = [
      "You are the Upgrade Strategist role in a LangGraph agent.",
      "Goal: plan a CRA React upgrade. For now, produce a plan only.",
      "Base the plan on repo facts: versions/scripts/docs summary.",
    ].join("\n");

    const pm = state.lockfiles.pnpmLock ? "pnpm" : state.lockfiles.yarnLock ? "yarn" : "npm";
    const pkg = state.packageJson || {};
    const scripts = pkg.scripts || {};

    const facts = {
      appDir: state.appDir,
      detectedVersions: state.versions,
      craSignals: state.craSignals,
      preferredPackageManager: pm,
      scripts,
      docSummary: state.docSummary,
      targetReactVersion: state.targetReactVersion,
    };

    const msg = await llm.invoke([
      { role: "system", content: system },
      { role: "user", content: `Repo facts:\n${JSON.stringify(facts, null, 2)}` },
    ]);

    return { upgradePlan: msg.content };
  }

  // ---------- ROLE: Reporter ----------
  async function reporterNode(state) {
    const system = [
      "You are the Final Reporter role.",
      "Output a clean developer report based ONLY on the state.",
    ].join("\n");

    const payload = {
      versions: state.versions,
      craSignals: state.craSignals,
      documentsDirExists: state.documentsDirExists,
      documentsIndexCount: state.documentsIndex.length,
      docSummary: state.docSummary,
      upgradePlan: state.upgradePlan,
      baselineOk: state.baselineOk,
      upgradeOk: state.upgradeOk,
      didEditPackageJson: state.didEditPackageJson,
      didPatchEntry: state.didPatchEntry,
      lastCommand: state.lastCommand,
    };

    const msg = await llm.invoke([
      { role: "system", content: system },
      { role: "user", content: `State payload:\n${JSON.stringify(payload, null, 2)}` },
    ]);

    return { finalReport: msg.content };
  }

  // ---------- EXECUTOR: Decide ----------
  async function decideNextActionNode(state) {
    const pm = state.lockfiles.pnpmLock ? "pnpm" : state.lockfiles.yarnLock ? "yarn" : "npm";
    const scripts = state.packageJson?.scripts || {};
    const hasBuild = Boolean(scripts.build);

    // Baseline actions
    if (!state.baselineOk) {
      // First: install, then build
      if (!state.lastCommand) {
        return {
          nextAction: { kind: "run_command", command: pm, args: ["install"], rationale: "Baseline: install deps." },
        };
      }
      if (state.lastCommand.command === pm && state.lastCommand.args.join(" ") === "install") {
        return {
          nextAction: hasBuild
            ? { kind: "run_command", command: pm, args: ["run", "build"], rationale: "Baseline: build gate." }
            : { kind: "finish", command: null, args: [], rationale: "No build script found; stopping." },
        };
      }
      // If build failed, just try install once more (keeps it simple)
      return { nextAction: { kind: "run_command", command: pm, args: ["install"], rationale: "Retry install after failure." } };
    }

    // Upgrade stage begins: edit package.json once
    if (state.baselineOk && state.targetReactVersion && !state.didEditPackageJson) {
      return {
        nextAction: {
          kind: "edit_package_json",
          command: null,
          args: [],
          rationale: "Upgrade: set react/react-dom versions in package.json.",
        },
      };
    }

    // Force entry patch exactly once (THIS is what you needed)
    if (state.baselineOk && state.targetReactVersion && state.didEditPackageJson && !state.didPatchEntry) {
      return {
        nextAction: {
          kind: "patch_entry_createRoot",
          command: null,
          args: [],
          rationale: "Upgrade: patch entrypoint from ReactDOM.render to createRoot once.",
        },
      };
    }

    // After edits: install then build
    if (state.baselineOk && state.targetReactVersion) {
      if (!state.lastCommand) {
        return { nextAction: { kind: "run_command", command: pm, args: ["install"], rationale: "Upgrade: install." } };
      }
      if (state.lastCommand.command === pm && state.lastCommand.args.join(" ") === "install") {
        return {
          nextAction: hasBuild
            ? { kind: "run_command", command: pm, args: ["run", "build"], rationale: "Upgrade: build gate." }
            : { kind: "finish", command: null, args: [], rationale: "No build script found; stopping." },
        };
      }
      // Default: build again
      return {
        nextAction: hasBuild
          ? { kind: "run_command", command: pm, args: ["run", "build"], rationale: "Upgrade: re-run build." }
          : { kind: "finish", command: null, args: [], rationale: "No build script found; stopping." },
      };
    }

    return { nextAction: { kind: "finish", command: null, args: [], rationale: "Nothing else to do." } };
  }

  // ---------- EXECUTOR: Run ----------
  async function runActionNode(state) {
    const action = state.nextAction;
    if (!action) return {};

    console.log("ACTION:", action);

    if (action.kind === "finish") {
      return { iterations: state.iterations + 1 };
    }

    if (action.kind === "edit_package_json") {
      const target = state.targetReactVersion;
      if (!target) {
        return {
          iterations: state.iterations + 1,
          lastCommand: {
            command: "(edit_package_json)",
            args: [],
            ok: false,
            code: 1,
            stdout: "",
            stderr: "No targetReactVersion provided.",
          },
        };
      }

      const result = editPackageJsonReactVersions(io, target);

      return {
        iterations: state.iterations + 1,
        didEditPackageJson: true,
        lastBackup: result.backup,
        versions: { ...state.versions, react: target, reactDom: target },
        lastCommand: {
          command: "(edit_package_json)",
          args: [`react=${target}`, `react-dom=${target}`],
          ok: true,
          code: 0,
          stdout: `Updated package.json react/react-dom to ${target}`,
          stderr: "",
        },
      };
    }

    if (action.kind === "patch_entry_createRoot") {
      const patched = patchEntryToCreateRoot(io);
      console.log("PATCH RESULT:", patched);

      if (!patched.ok) {
        return {
          iterations: state.iterations + 1,
          lastCommand: {
            command: "(patch_entry_createRoot)",
            args: [],
            ok: false,
            code: 1,
            stdout: "",
            stderr: patched.reason || "Patch failed.",
          },
        };
      }

      const lastBackup = state.lastBackup || patched.backup;

      return {
        iterations: state.iterations + 1,
        didPatchEntry: true,
        lastBackup,
        lastCommand: {
          command: "(patch_entry_createRoot)",
          args: [patched.entryRel],
          ok: true,
          code: 0,
          stdout: patched.changeSummary || "Patched entry to createRoot.",
          stderr: "",
        },
      };
    }

    // run_command
    const result = runCommand({
      cwd: state.appDir,
      cmd: action.command,
      args: action.args,
    });

    console.log("RESULT:", { ok: result.ok, code: result.code });

    return {
      iterations: state.iterations + 1,
      lastCommand: {
        command: action.command,
        args: action.args,
        ok: result.ok,
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr,
      },
    };
  }

  // ---------- EXECUTOR: Assess ----------
  async function assessActionNode(state) {
    const scripts = state.packageJson?.scripts || {};
    const hasBuild = Boolean(scripts.build);
    const last = state.lastCommand;
    if (!last) return {};

    const ranBuild = last.args.join(" ").includes("build");

    // Baseline ok when baseline build passes
    if (!state.baselineOk) {
      if (hasBuild && last.ok && ranBuild) return { baselineOk: true };
      return {};
    }

    // Upgrade ok ONLY after:
    // - package.json edited
    // - entry patched
    // - a build passes
    if (state.baselineOk && state.targetReactVersion && state.didEditPackageJson && state.didPatchEntry) {
      if (hasBuild && last.ok && ranBuild) return { upgradeOk: true };
    }

    return {};
  }

  return {
    plannerNode,
    inspectRepoNode,
    loadDocumentsNode,
    analyzeDocumentsNode,
    upgradePlannerNode,
    reporterNode,
    decideNextActionNode,
    runActionNode,
    assessActionNode,
  };
}
