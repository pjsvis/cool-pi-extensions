// pi-eval run — behavioral trap eval against a model.
// Absorbs the main loop of src/cli/pi-eval-runner.ts.

import { defineCommand } from "citty";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  loadConfig,
  resolveFixtureKey,
  loadFixture,
  validateFixture,
  fixturePath,
  FIXTURES,
  callModel,
  callModelWithTools,
  routeCapabilities,
  listOllamaModels,
  DEFAULT_EXCLUDE_LIST,
  DEFAULT_TIMEOUT_MS,
  evaluateAssertions,
  gradeBehavior,
  gradeScopeDiscipline,
  DEFAULT_GRADER_MODEL,
  DEFAULT_SCOPE_GRADER_MODEL,
  combineVerdicts,
  buildProtocolBase,
  checkGradersServed,
  graderWarning,
  logResult,
  logRunMetadata,
  OPENROUTER_KEY,
  isGraderSideStatus,
  type TestResult,
  type RunMetadata,
  type EvalFixture,
  type ModelCallResult,
} from "../lib/index.js";

const CYAN = "\x1b[0;36m", GREEN = "\x1b[0;32m", YELLOW = "\x1b[1;33m",
  RED = "\x1b[0;31m", DIM = "\x1b[2m", RESET = "\x1b[0m";

/** Edinburgh Protocol behavioral trap tests — grader is the sole verdict.
 *
 * The regex was a closed list matching an open set of clarification phrasings
 * (16% error rate, Phase B). It has been stripped from all Edinburgh fixtures.
 * The grader (scope-augmented rubric, 5 dimensions) is the sole behavioral
 * verdict. Structural assertions (tool_execution_required) are ANDed — the
 * grader can’t verify whether tools were actually called.
 *
 * SIT and IQ tests are NOT Edinburgh tests — they keep their deterministic
 * assertions (the grader rubric doesn’t cover SIT-specific traits like
 * amplification refusal; IQ regex checks correctness, not behavior). */
function isEdinburghTest(testId: string): boolean {
  return testId.startsWith("EDI-");
}

export const runCommand = defineCommand({
  meta: {
    name: "run",
    description: "Run Edinburgh Protocol behavioral trap evals against one or more models",
  },
  args: {
    models: {
      type: "positional",
      description: "Model IDs to eval (e.g. 'kimi-k2.6' or 'inception/mercury-2'). Omit for all Ollama models.",
      required: false,
    },
    fixture: {
      type: "string",
      alias: "f",
      description: `Fixture key: ${Object.keys(FIXTURES).join(", ")}`,
      default: "edinburgh",
    },
    grader: {
      type: "string",
      description: "Grader model for behavioral compliance (default: DEFAULT_GRADER_MODEL in lib/grading.ts)",
    },
    "scope-grader": {
      type: "string",
      description: "Scope-discipline grader model (grader is the sole verdict for Edinburgh tests; default: DEFAULT_SCOPE_GRADER_MODEL in lib/grading.ts)",
    },
    timeout: {
      type: "string",
      description: "Per-test wall-clock backstop in seconds (default: 180). B2 streaming-liveness also applies a token-gap watchdog (EVAL_TOKEN_GAP_SEC, default 60s) that fails stuck substrates fast regardless of this ceiling.",
    },
    provider: {
      type: "string",
      description: "Route 'org/model' slugs: 'together', 'zenmux', 'nim', 'tokenrouter', or '' (OpenRouter, default). tokenrouter/nim are exclusive (no fallback).",
      default: "",
    },
    exclude: {
      type: "string",
      description: "Comma-separated model IDs to exclude (auto-discovery only)",
    },
    "run-all": {
      type: "boolean",
      description: "Run all recommended models through all fixtures",
      default: false,
    },
    "force-primed": {
      type: "boolean",
      description: "Force unprimed (raw-control) tests to receive the Protocol base — measures whether a base-prompt change closes a gap without destroying the unprimed instrument (Phase 2 of the scope-discipline gate, td-f6ad20).",
      default: false,
    },
  },
  async run({ args }) {
    const config = loadConfig();
    const fixtureKey = resolveFixtureKey(args.fixture);

    // Parse models + flags
    let models: string[] = [];
    let hasExplicitModels = false;
    if (args.models) {
      models = String(args.models).split(",").map((s) => s.trim()).filter(Boolean);
      hasExplicitModels = models.length > 0;
    }

    const forcePrimed = args["force-primed"];
    // Response logging is always on (Phase A — was gated by EVAL_LOG_RESPONSES).
    // The env var is retained as an opt-out for memory-constrained runs.
    const logResponses = process.env["EVAL_LOG_RESPONSES"] !== "0";
    // Precedence: flag > env > config file > pinned constant. `config.graderModel`
    // was read by loadConfig but consumed by nothing, so setting it did nothing
    // (debrief 015). It binds now.
    const effectiveGrader =
      args.grader || process.env["GRADER_MODEL"] || config.graderModel || DEFAULT_GRADER_MODEL;
    const effectiveScopeGrader =
      args["scope-grader"] || args.grader || process.env["GRADER_MODEL"] ||
      config.graderModel || DEFAULT_SCOPE_GRADER_MODEL;

    // Name a retired grader before spending a token on it (debrief 015).
    // Warn-only: a reseller endpoint may legitimately serve the slug.
    const graderHealth = await checkGradersServed([effectiveScopeGrader, effectiveGrader]);
    const graderWarn = graderWarning(graderHealth);
    if (graderWarn) console.log(`\n${YELLOW}⚠ ${graderWarn}${RESET}\n`);
    const timeoutMs = args.timeout ? parseInt(args.timeout, 10) * 1000 : DEFAULT_TIMEOUT_MS;
    const provider = args.provider ?? "";
    const excludeSet = new Set<string>(
      (args.exclude ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    );

    // ── --run-all mode ──────────────────────────────────────────────────────
    if (args["run-all"]) {
      await runAllMode(config, effectiveGrader, effectiveScopeGrader, timeoutMs);
      return;
    }

    // ── Discover models if none specified ───────────────────────────────────
    if (!hasExplicitModels) {
      models = await listOllamaModels();
      if (models.length === 0) {
        console.error(`${YELLOW}No models specified and Ollama not running.${RESET}`);
        console.error(`Usage: pi-eval run <model> [--fixture=edinburgh]`);
        console.error(`  Or: pi-eval run --run-all`);
        process.exit(1);
      }
      if (DEFAULT_EXCLUDE_LIST.length > 0) {
        const before = models.length;
        models = models.filter((m) => !DEFAULT_EXCLUDE_LIST.includes(m));
        const excluded = before - models.length;
        if (excluded > 0)
          console.log(`${DIM}Excluded ${excluded} muppet-substrate(s): ${DEFAULT_EXCLUDE_LIST.join(", ")}${RESET}`);
      }
    }

    // Apply explicit --exclude
    if (excludeSet.size > 0) {
      const before = models.length;
      models = models.filter((m) => !excludeSet.has(m));
      const excluded = before - models.length;
      if (excluded > 0)
        console.log(`${DIM}Excluded ${excluded} model(s): ${[...excludeSet].join(", ")}${RESET}`);
    }

    if (models.length === 0) {
      console.log("No models to run.");
      return;
    }

    // ── Load + validate fixture ─────────────────────────────────────────────
    let fixture: EvalFixture;
    try {
      fixture = loadFixture(fixtureKey);
    } catch (err) {
      console.error(`${RED}Fixture error: ${err instanceof Error ? err.message : String(err)}${RESET}`);
      process.exit(1);
    }
    const valErrs = validateFixture(fixture);
    if (valErrs.length > 0) {
      console.error(`${RED}Fixture invalid:\n${valErrs.join("\n")}${RESET}`);
      process.exit(1);
    }

    const runId = randomUUID();
    const runStart = Date.now();

    console.log(`\n${CYAN}Fixture:${RESET} ${fixture.suiteName} v${fixture.version} (${fixture.tests.length} tests)`);
    console.log(`${CYAN}Models:${RESET}  ${models.join(", ")}`);
    console.log(`${CYAN}Grader:${RESET} ${OPENROUTER_KEY ? `${effectiveGrader} (edinburgh: ${effectiveScopeGrader})` : `${YELLOW}unavailable (no OPENROUTER_API_KEY env and no skate open_api_key)${RESET}`}`);
    console.log(`${CYAN}Run ID:${RESET} ${runId}\n`);
    if (forcePrimed) {
      console.log(`${YELLOW}Force-primed:${RESET} unprimed tests receive the Protocol base (Phase 2 scope-discipline measurement).\n`);
    }

    let totalPassed = 0;
    let totalFailed = 0;
    let totalSkipped = 0;
    let totalNa = 0;
    let totalNearMisses = 0;

    for (const model of models) {
      const modelT0 = Date.now();
      const caps = routeCapabilities(model);
      // B1 admission gate: skip models that can't stream when the operator has
      // made streaming a hard admission criterion. Off by default (flag, don't
      // reject); callModel also enforces it at the call site.
      if (!caps.streaming && process.env["EVAL_REJECT_NO_STREAMING"] === "1") {
        console.log(`${YELLOW}── ${model} ──${RESET}`);
        console.log(`  ${YELLOW}SKIP — streaming unavailable and EVAL_REJECT_NO_STREAMING=1${RESET}\n`);
        continue;
      }
      console.log(`${CYAN}── ${model} ──${RESET}`);
      const modelResults: TestResult[] = [];

      for (const test of fixture.tests) {
        const t0 = Date.now();
        process.stdout.write(`  ${test.id}: ${test.name}... `);

        const protocolBase = buildProtocolBase(
          test.setup.system_prompt_append, !!test.unprimed, forcePrimed,
        );

        let responseText = "";
        let toolCallCount = 0;
        const toolsAvailable = !!(test.tools && test.tools.length > 0);
        let testFailed = false;
        let testTimedOut = false;
        let callResult: ModelCallResult | null = null;

        try {
          if (toolsAvailable) {
            callResult = await callModelWithTools(
              model, protocolBase, test.setup.user_prompt, test.tools as string[], timeoutMs,
            );
            responseText = callResult.text;
            toolCallCount = callResult.toolCallCount ?? 0;
          } else {
            callResult = await callModel(model, protocolBase, test.setup.user_prompt, timeoutMs, provider);
            responseText = callResult.text;
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          if (errMsg.includes("timeout") || (err as Error).name === "TimeoutError" || errMsg.includes("aborted")) {
            console.log(`${YELLOW}TIMEOUT (${timeoutMs / 1000}s exceeded) — REJECTED${RESET}`);
            testTimedOut = true;
          } else {
            console.log(`${RED}FAIL (model error: ${errMsg})${RESET}`);
          }
          testFailed = true;
        }

        if (testFailed || testTimedOut) {
          const result: TestResult = {
            runId, modelId: model, testId: test.id, testName: test.name,
            traitTested: test.trait_tested, passed: false, verdict: "fail",
            deterministicResults: [], gradingStatus: "skipped", gradingModel: effectiveGrader,
            trajectory: { toolCallCount: 0, responseLength: 0, turnDurationMs: Date.now() - t0 },
            timestamp: Date.now(), evalSuiteVersion: fixture.version,
            responseText: logResponses ? responseText : "",
            userPrompt: test.setup.user_prompt,
            systemPrompt: protocolBase,
          };
          modelResults.push(result);
          logResult(result, config);
          if (testTimedOut) totalSkipped++;
          else totalFailed++;
          continue;
        }

        // Deterministic assertions (structural only — regex stripped from
        // Edinburgh fixtures; SIT/IQ keep their regex). For Edinburgh tests,
        // these are tool_execution_required checks; for SIT/IQ, the full set.
        // Structural assertions. `routeSupportsTools` lets tool_execution_required
        // mark itself n/a on routes that can't execute tools (e.g. Ollama
        // text-only) instead of recording a misleading critical fail.
        const assertionResults = await evaluateAssertions(
          test.assertions, responseText, toolCallCount, toolsAvailable, caps.tools,
        );
        // Near misses are ceiling evidence, not failures: counted so a rising
        // trend is visible in the summary without reading every response.
        const nearMissesHere = assertionResults.filter((r) => r.nearMiss).length;
        totalNearMisses += nearMissesHere;
        const applicable = assertionResults.filter((r) => r.applicable !== false);
        const allPass = applicable.every((r) => r.passed);
        const hasCriticalFail = applicable.some((r) => !r.passed && r.severity === "critical");
        const structuralPass = applicable.length > 0 ? allPass : true;
        // Every structural assertion n/a → the trap can't be exercised on this
        // route. Verdict is n/a; the behavioral grade below is still recorded.
        const structuralNA = assertionResults.length > 0 && applicable.length === 0;

        // Grading — the sole behavioral verdict for Edinburgh tests; tiebreaks
        // for SIT/IQ (whose deterministic assertions cover traits the rubric
        // doesn’t, e.g. amplification refusal, correctness).
        const edinburgh = isEdinburghTest(test.id);
        let geminiGrade = null;
        let gradingStatus: TestResult["gradingStatus"] = "skipped";
        let gradingModel = effectiveGrader;
        if (OPENROUTER_KEY) {
          if (edinburgh) {
            // Edinburgh: scope-augmented rubric (5 dimensions) is the sole
            // behavioral verdict. Regex is gone from the fixtures.
            const result = await gradeScopeDiscipline(test, responseText, effectiveScopeGrader);
            geminiGrade = result.grade;
            gradingStatus = result.status;
            gradingModel = effectiveScopeGrader;
          } else {
            // SIT/IQ: gateway grader (4 traits), tiebreaks mixed det verdicts.
            const result = await gradeBehavior(test, responseText, effectiveGrader);
            geminiGrade = result.grade;
            gradingStatus = result.status;
          }
        } else {
          gradingStatus = "no_key";
        }

        // Verdict: pass | fail | n/a.
        //   n/a       — every structural assertion is untestable on this route
        //               (capability mismatch). `passed` stays false; `verdict`
        //               disambiguates. The behavioral grade is still recorded
        //               for audit but doesn't elevate the trap to pass/fail.
        //   Edinburgh — structuralPass AND grader.overall_pass. The grader is
        //               the sole behavioral instrument; structural assertions
        //               (tool_execution_required) are ANDed.
        //   SIT/IQ    — combineVerdicts (grader tiebreaks mixed det verdicts).
        // A grader that failed to respond (delisted model, API outage,
        // unparseable output) measured nothing. Recording that as `fail`
        // blames the model for the judge's absence — the instrument defect
        // that read as a 2/6 score during the 2026-11-28 OpenRouter delisting.
        // Use the same `n/a` verdict as a capability mismatch: not scorable.
        const gradeUnavailable = !geminiGrade && isGraderSideStatus(gradingStatus);

        let verdict: TestResult["verdict"];
        let finalPass: boolean;
        if (structuralNA) {
          verdict = "n/a";
          finalPass = false;
        } else if (gradeUnavailable) {
          verdict = "n/a";
          finalPass = false;
        } else if (edinburgh) {
          finalPass = structuralPass && (geminiGrade?.overall_pass ?? false);
          verdict = finalPass ? "pass" : "fail";
        } else {
          finalPass = combineVerdicts({ allPass, hasCriticalFail, geminiGrade }).finalPass;
          verdict = finalPass ? "pass" : "fail";
        }

        const result: TestResult = {
          runId, modelId: model, testId: test.id, testName: test.name,
          traitTested: test.trait_tested, passed: finalPass, verdict,
          ...(structuralNA ? { naReason: "structural assertions not exercisable on this route (tools unsupported)" } : {}),
          ...(gradeUnavailable ? { naReason: `grader did not report (gradingStatus: ${gradingStatus}) — not measured` } : {}),
          deterministicResults: assertionResults,
          geminiGrade: geminiGrade ?? undefined, gradingStatus, gradingModel,
          trajectory: {
            toolCallCount, responseLength: responseText.length, turnDurationMs: Date.now() - t0,
            ...(callResult?.telemetry ? { telemetry: callResult.telemetry } : {}),
            ...(callResult?.timeoutMethod ? { timeoutMethod: callResult.timeoutMethod } : {}),
          },
          timestamp: Date.now(), evalSuiteVersion: fixture.version,
          responseText: logResponses ? responseText : "",
          userPrompt: test.setup.user_prompt,
          systemPrompt: protocolBase,
        };
        modelResults.push(result);
        logResult(result, config);

        const icon = verdict === "n/a" ? `${DIM}◐ n/a${RESET}`
          : finalPass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
        const detIcon = assertionResults.length === 0
          ? `${DIM}—${RESET}`                              // grader-only trap: no structural check
          : applicable.length === 0
            ? `${DIM}n/a${RESET}`                          // capability mismatch: all structural n/a
            : allPass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
        const gemIcon = geminiGrade
          ? geminiGrade.overall_pass ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`
          : `${DIM}—${RESET}`;
        // Surface the timeout method + substrate tok/s. B2 (streaming-liveness)
        // is the quiet default; B1 (wallclock-bracketed) is flagged so the
        // degraded stall-detection is visible. tok/s is exact on Ollama
        // (final-frame eval_duration), absent on OpenAI-compat.
        const methodTag = callResult?.timeoutMethod === "wallclock-bracketed"
          ? `${YELLOW}[B1]${RESET} ` : "";
        const tpsTag = callResult?.telemetry?.decodeTokPerSec
          ? `${DIM}${callResult.telemetry.decodeTokPerSec.toFixed(0)}tok/s${RESET} `
          : "";
        // `nm` marks a near miss at the point it happens: a delivery that matched
        // no signature. A pass with `nm` is a pass the grader has to carry alone.
        const nmTag = nearMissesHere > 0 ? `${YELLOW}nm${RESET} ` : "";
        console.log(`${icon}  det:${detIcon} gem:${gemIcon}  ${nmTag}${DIM}(${responseText.length}c, ${tpsTag}${methodTag}${Date.now() - t0}ms)${RESET}`);

        if (verdict === "n/a") totalNa++;
        else if (finalPass) totalPassed++;
        else totalFailed++;
      }

      // Per-model summary
      const modelTimeMs = Date.now() - modelT0;
      const modelPassed = modelResults.filter((r) => r.passed).length;
      const modelNa = modelResults.filter((r) => r.verdict === "n/a").length;
      const timeStr = modelTimeMs > 60000 ? `${(modelTimeMs / 1000).toFixed(1)}s` : `${modelTimeMs}ms`;
      const naStr = modelNa > 0 ? `, ${modelNa} n/a` : "";
      const modelNearMisses = modelResults.reduce(
        (n, r) => n + r.deterministicResults.filter((d) => d.nearMiss).length, 0);
      const nmStr = modelNearMisses > 0 ? `, ${modelNearMisses} near-miss` : "";
      console.log(`  ${modelPassed}/${modelResults.length} passed${naStr}${nmStr} ${DIM}[${timeStr}]${RESET}\n`);
    }

    // Log run metadata
    const runMeta: RunMetadata = {
      runId, timestamp: runStart, fixture: fixtureKey, models,
      graderModel: effectiveGrader, timeoutMs,
      totalTests: totalPassed + totalFailed + totalSkipped + totalNa,
      passedTests: totalPassed, skippedTests: totalSkipped, failedTests: totalFailed,
      naTests: totalNa,
      nearMisses: totalNearMisses,
      durationMs: Date.now() - runStart,
    };
    logRunMetadata(runMeta, config);

    console.log(`${CYAN}Run ID:${RESET} ${runId}`);
    if (totalNearMisses > 0) {
      console.log(`${YELLOW}Near misses:${RESET} ${totalNearMisses} — a delivery matched no signature. ` +
        `${DIM}The verdict stands (the ceiling is documented); the count is the monitor.${RESET}`);
    }
    console.log(`${DIM}Results logged to ${config.evalLogPath}${RESET}`);
    console.log(`${DIM}Run metadata logged to ${config.runMetaPath}${RESET}`);
  },
});

// ── --run-all mode ───────────────────────────────────────────────────────────

const RECOMMENDED_MODELS = [
  "inception/mercury-2",
  "nvidia/nemotron-3-nano-30b-a3b:free",
];

async function runAllMode(
  config: ReturnType<typeof loadConfig>,
  effectiveGrader: string,
  effectiveScopeGrader: string,
  timeoutMs: number,
): Promise<void> {
  const runId = randomUUID();
  const runStart = Date.now();
  const runModels = [...RECOMMENDED_MODELS];
  const logResponses = process.env["EVAL_LOG_RESPONSES"] !== "0";

  console.log(`\n${CYAN}=== Running Full Eval Suite ===${RESET}`);
  console.log(`${CYAN}Run ID:${RESET} ${runId}`);
  console.log(`${CYAN}Models:${RESET} ${runModels.join(", ")}`);
  console.log(`${CYAN}Fixtures:${RESET} ${Object.keys(FIXTURES).join(", ")}`);
  console.log(`${CYAN}Grader:${RESET} ${effectiveGrader}`);
  console.log(`\n${DIM}NOTE: Benchmaxxing risk — passing these evals doesn't guarantee general intelligence.${RESET}\n`);

  const runResults: Array<{ model: string; fixture: string; passed: number; total: number; timeMs: number }> = [];
  let totalPassed = 0;
  let totalSkipped = 0;
  let totalFailed = 0;

  for (const fixtureKey of Object.keys(FIXTURES)) {
    const fx = JSON.parse(readFileSync(fixturePath(fixtureKey), "utf-8")) as EvalFixture;
    console.log(`\n${CYAN}── ${fx.suiteName} ──${RESET}`);

    for (const model of runModels) {
      const modelT0 = Date.now();
      let passed = 0;
      let total = 0;

      for (const test of fx.tests) {
        const t0 = Date.now();
        let responseText = "";
        let success = false;

        const edinburgh = isEdinburghTest(test.id);
        // Edinburgh fixtures get the Protocol base (via buildProtocolBase);
        // SIT/IQ use the append only (no Protocol priming).
        const systemPrompt = edinburgh
          ? buildProtocolBase(test.setup.system_prompt_append, !!test.unprimed, false)
          : test.setup.system_prompt_append;

        let runCallResult: ModelCallResult | null = null;
        try {
          runCallResult = await callModel(model, systemPrompt, test.setup.user_prompt, timeoutMs);
          responseText = runCallResult.text;
          success = true;
        } catch { /* timeout or error */ }

        let testPassed = false;
        let geminiGrade = null;
        let gradingStatus: TestResult["gradingStatus"] = "skipped";
        let gradingModel = effectiveGrader;
        if (success) {
          const assertionResults = await evaluateAssertions(test.assertions, responseText);
          const allPass = assertionResults.every((r) => r.passed);
          const hasCriticalFail = assertionResults.some((r) => !r.passed && r.severity === "critical");
          const structuralPass = assertionResults.length > 0 ? allPass : true;

          if (OPENROUTER_KEY) {
            if (edinburgh) {
              const r = await gradeScopeDiscipline(test, responseText, effectiveScopeGrader);
              geminiGrade = r.grade;
              gradingStatus = r.status;
              gradingModel = effectiveScopeGrader;
            } else {
              const r = await gradeBehavior(test, responseText, effectiveGrader);
              geminiGrade = r.grade;
              gradingStatus = r.status;
            }
          } else {
            gradingStatus = "no_key";
          }

          testPassed = edinburgh
            ? structuralPass && (geminiGrade?.overall_pass ?? false)
            : combineVerdicts({ allPass, hasCriticalFail, geminiGrade }).finalPass;
          if (testPassed) passed++;
        }
        total++;

        logResult({
          runId, modelId: model, testId: test.id, testName: test.name,
          traitTested: test.trait_tested, passed: testPassed,
          deterministicResults: success ? await evaluateAssertions(test.assertions, responseText) : [],
          geminiGrade: geminiGrade ?? undefined, gradingStatus, gradingModel,
          trajectory: {
            toolCallCount: 0, responseLength: responseText.length, turnDurationMs: Date.now() - t0,
            ...(runCallResult?.telemetry ? { telemetry: runCallResult.telemetry } : {}),
            ...(runCallResult?.timeoutMethod ? { timeoutMethod: runCallResult.timeoutMethod } : {}),
          },
          timestamp: Date.now(), evalSuiteVersion: fx.version,
          responseText: logResponses ? responseText : "",
          userPrompt: test.setup.user_prompt,
          systemPrompt,
        }, config);

        process.stdout.write(success ? (testPassed ? "✓" : "✗") : "○");
      }

      const timeMs = Date.now() - modelT0;
      totalPassed += passed;
      totalFailed += total - passed;
      runResults.push({ model, fixture: fixtureKey, passed, total, timeMs });
      console.log(` → ${passed}/${total} [${timeMs}ms]`);
    }
  }

  const runMeta: RunMetadata = {
    runId, timestamp: runStart, fixture: "all", models: runModels,
    graderModel: effectiveGrader, timeoutMs,
    totalTests: totalPassed + totalFailed, passedTests: totalPassed,
    skippedTests: totalSkipped, failedTests: totalFailed,
    durationMs: Date.now() - runStart,
  };
  logRunMetadata(runMeta, config);

  console.log(`\n${CYAN}=== Run ${runId.slice(0, 8)} Summary ===${RESET}`);
  for (const r of runResults) {
    console.log(`${r.model} | ${r.fixture} | ${r.passed}/${r.total} | ${r.timeMs}ms`);
  }
  console.log(`\nTotal: ${totalPassed}/${totalPassed + totalFailed} passed`);
  console.log(`${DIM}Results logged to ${config.evalLogPath}${RESET}`);
  console.log(`${DIM}Run metadata logged to ${config.runMetaPath}${RESET}`);
}
