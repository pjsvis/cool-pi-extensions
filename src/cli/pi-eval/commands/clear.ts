// pi-eval clear — DELETE a model's logged eval results.
//
// Named "clear" and described as cache invalidation, but there is no cache to
// invalidate: nothing reads `cacheTtlHours` and `run` re-generates everything.
// This really does remove rows from the append-only log (and the model's
// history with them), so the description says so (debrief 015).

import { defineCommand } from "citty";
import { loadConfig, invalidateCache } from "../lib/index.js";

const GREEN = "\x1b[0;32m", YELLOW = "\x1b[1;33m", RESET = "\x1b[0m";

export const clearCommand = defineCommand({
  meta: {
    name: "clear",
    description: "DELETE a model's logged eval results from data/eval_log.json (no cache exists — this removes history)",
  },
  args: {
    model: {
      type: "positional",
      description: "Model ID whose logged results are deleted",
      required: true,
    },
  },
  async run({ args }) {
    const config = loadConfig();
    const removed = invalidateCache(args.model, config);
    if (removed > 0) {
      console.log(`${GREEN}✓${RESET} Cleared ${removed} cached result(s) for ${args.model}`);
    } else {
      console.log(`${YELLOW}No cached results for ${args.model}.${RESET}`);
    }
  },
});
