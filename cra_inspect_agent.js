// cra_inspect_agent.js
import "dotenv/config";
import path from "path";
import { ChatOpenAI } from "@langchain/openai";

import { makeIO } from "./src/io.js";
import { makeNodes } from "./src/nodes.js";
import { makeGraph } from "./src/graph.js";

/**
 * Usage:
 *   node cra_inspect_agent.js "C:\path\to\cra-app" 19.2.1
 */

const appDirArg = process.argv[2];
if (!appDirArg) {
  console.error('Usage: node cra_inspect_agent.js "<path-to-cra-folder>" [targetReactVersion]');
  process.exit(1);
}

const APP_DIR = path.resolve(appDirArg);
const io = makeIO(APP_DIR);

const targetReactVersion = process.argv[3] || "19.2.1";

const llm = new ChatOpenAI({
  model: "gpt-4.1-mini",
  temperature: 0,
});

const nodes = makeNodes({ llm, io });
const app = makeGraph({ nodes });

// ✅ IMPORTANT: pass targetReactVersion into the graph state
const finalState = await app.invoke({
  appDir: APP_DIR,
  targetReactVersion,
});

console.log(finalState.finalReport || "No report produced.");
