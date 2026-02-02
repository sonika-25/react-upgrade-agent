import { z } from "zod";
import { StateGraph } from "@langchain/langgraph";

export function makeGraph({ nodes }) {
  const GraphState = z.object({
    appDir: z.string(),

    hasPackageJson: z.boolean().default(false),
    packageJson: z.any().nullable().default(null),
    targetReactVersion: z.string().nullable().default(null),

    lockfiles: z
      .object({
        packageLock: z.boolean().default(false),
        yarnLock: z.boolean().default(false),
        pnpmLock: z.boolean().default(false),
      })
      .default({ packageLock: false, yarnLock: false, pnpmLock: false }),

    craSignals: z
      .object({
        hasSrc: z.boolean().default(false),
        hasPublic: z.boolean().default(false),
        hasReactScripts: z.boolean().default(false),
      })
      .default({ hasSrc: false, hasPublic: false, hasReactScripts: false }),

    versions: z
      .object({
        react: z.string().nullable().default(null),
        reactDom: z.string().nullable().default(null),
        reactScripts: z.string().nullable().default(null),
      })
      .default({ react: null, reactDom: null, reactScripts: null }),

    documentsDirExists: z.boolean().default(false),
    documentsIndex: z.array(z.string()).default([]),
    documentsRead: z.array(z.any()).default([]),

    planSkeleton: z.string().nullable().default(null),
    docSummary: z.string().nullable().default(null),
    upgradePlan: z.string().nullable().default(null),
    finalReport: z.string().nullable().default(null),

    iterations: z.number().default(0),
    maxIterations: z.number().default(20),

    nextAction: z
      .object({
        kind: z.enum([
          "run_command",
          "edit_package_json",
          "patch_entry_createRoot",
          "finish",
        ]),
        command: z.string().nullable(),
        args: z.array(z.string()).default([]),
        rationale: z.string().default(""),
      })
      .nullable()
      .default(null),

    lastCommand: z
      .object({
        command: z.string(),
        args: z.array(z.string()),
        ok: z.boolean(),
        code: z.number(),
        stdout: z.string(),
        stderr: z.string(),
      })
      .nullable()
      .default(null),

    baselineOk: z.boolean().default(false),
    upgradeOk: z.boolean().default(false),

    // 🔒 critical upgrade guards
    didEditPackageJson: z.boolean().default(false),
    didPatchEntry: z.boolean().default(false),

    lastBackup: z
      .object({
        relPath: z.string(),
        content: z.string(),
      })
      .nullable()
      .default(null),
  });

  function shouldContinue(state) {
    if (state.upgradeOk) return "done";
    if (state.iterations >= state.maxIterations) return "done";
    return "continue";
  }

  const graph = new StateGraph(GraphState)
    .addNode("planner", nodes.plannerNode)
    .addNode("inspect_repo", nodes.inspectRepoNode)
    .addNode("load_docs", nodes.loadDocumentsNode)
    .addNode("analyze_docs", nodes.analyzeDocumentsNode)
    .addNode("upgrade_plan", nodes.upgradePlannerNode)

    .addNode("decide_next_action", nodes.decideNextActionNode)
    .addNode("run_action", nodes.runActionNode)
    .addNode("assess_action", nodes.assessActionNode)
    .addNode("report", nodes.reporterNode)

    .addEdge("__start__", "planner")
    .addEdge("planner", "inspect_repo")
    .addEdge("inspect_repo", "load_docs")
    .addEdge("load_docs", "analyze_docs")
    .addEdge("analyze_docs", "upgrade_plan")

    .addEdge("upgrade_plan", "decide_next_action")
    .addEdge("decide_next_action", "run_action")
    .addEdge("run_action", "assess_action")
    .addConditionalEdges("assess_action", shouldContinue, {
      continue: "decide_next_action",
      done: "report",
    })
    .addEdge("report", "__end__");

  return graph.compile();
}
