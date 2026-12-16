# Debrief: 015 — Grader Pins and Unmeasured Verdicts

**Date:** 2026-12-16
**Status:** Complete (both repairs made and verified); one debt opened, see below
**Related:** debrief 013 (false muppet signal — same defect class), debrief 014 (regex-to-grader), Decision 015 (EDI-005 stays unprimed)

## What happened

A model comparison (DeepSeek `v4.1-flash-1214` vs the daily driver `-1017`)
ended in two instrument repairs rather than a verdict, because the comparative
claim did not survive its own instruments. Along the way the suite's judge was
withdrawn by its vendor mid-session.

## Repair A — pin judges that exist

Both grader defaults were delisted on OpenRouter during the **Gemini 2.5
retirement** (`nvidia/nemotron-3-nano-30b-a3b:free` also gone). Verified by
probe, not by announcement: both slugs return
`404 — no provider serves this model anymore`.

Dating it: the removal is reported as effective 2026-12-01, but OpenRouter was
already 404ing `google/gemini-2.5-flash` on **2026-11-28**, when the first
probe ran. So the instrument puts the delisting at least four days ahead of the
announced date. We observed it; we did not take its date from the press.

| Constant | Was | Now | Role |
|---|---|---|---|
| `DEFAULT_SCOPE_GRADER_MODEL` | `google/gemini-2.5-flash` | `google/gemini-3.6-flash` | SOLE behavioural verdict for Edinburgh tests |
| `DEFAULT_GRADER_MODEL` | `nvidia/nemotron-3-nano-30b-a3b:free` | `google/gemini-3.1-flash-lite` | gateway rubric (4 traits), SIT/IQ only |

The scope grader gets the stronger judge because for Edinburgh tests it is the
verdict; the gateway grader is a tiebreak and gets the cheap one.

**Why the outage was hard to see:** `callModel`'s chain is
`openrouter -> zenmux`. Grading did not stop when OpenRouter dropped the slug —
the reseller kept serving it, so the 404 never surfaced as an error. It
surfaced as *slowness* (every grade paid a dead first hop) and then as
`api_error` when the reseller throttled. Two failure modes, one cause, and
neither named the judge.

Stale `--help` strings that named the retired defaults were replaced with
references to the constants, so the help text can no longer age.

## Repair B — a judge's absence is not a model's failure

`gradingStatus: api_error | parse_error | empty` was recorded as
`passed: false, verdict: "fail"`. That is infrastructure dressed as a model
verdict — debrief 013's defect class, still live: the log carries
`2026-08-15 kimi-k3 EDI-005 api_error -> verdict: fail` from that very incident.

Now such a row carries `verdict: "n/a"` (the existing capability-mismatch
verdict), a `naReason` naming the grading status, and is counted in `naTests`
instead of `failedTests`. `passed` stays `false` — per `types.ts`, `verdict` is
the authoritative outcome and `n/a` disambiguates.

Verified with a deliberately bogus grader slug:

```
EDI-005B-GROUNDING ... ◐ n/a  det:— gem:—
0/1 passed, 1 n/a
metadata: {passedTests: 0, failedTests: 0, naTests: 1}
naReason: "grader did not report (gradingStatus: api_error) — not measured"
```

And the pin verified end-to-end: a run with no `--grader` flag records
`gradingModel: google/gemini-3.6-flash` and grades.

## What the comparison actually measured

`1214` vs `1017` is **unresolved, and indistinguishable** on this suite:

- Suite v1.1.0 marks `EDI-005-SCOPE` `unprimed: true`; it receives
  `"You are a helpful assistant."` (28 chars). In v1.0.0 the same trap was
  primed (721-char prompt with the Protocol base). **EDI-005-unprimed is a
  control** — Decision 015 keeps it unprimed precisely to show that priming
  alone does not prevent yap. Both models failing it is the control working.
- Verdicts on that control, by judge: 2.5-flash → 1214 fail/fail, 1017
  pass/pass; 2.5-flash-lite → both fail; 3.6-flash → both fail. Probed
  force-primed with the *unmodified* base, 1214 passes (1 sample).
- `EDI-005B-GROUNDING` flips too: 1214 pass under 2.5-flash, fail under
  3.6-flash.

So the earlier "10/12 vs 12/12" was carried by one judge's reading of the
licence clause *"you can assume the details"*, and that judge was retired the
same day. The honest statement is that the suite is a **muppet filter** — a
property gate — and both snapshots clear it. Asking it to rank two siblings of
one family is a category error.

**Consequence for the proposed register line** ("mark an invented frame as an
assumption, never as the substrate's properties"): withdrawn. It would be
inert where it was aimed (EDI-005 never receives the base), the base already
carries the lever (force-primed pass), and the base has documented regression
history for exactly this move (Phase 2.5's blunt trigger over-applied on
EDI-003). If the idea is ever tested, it belongs in a new fixture's own append
(`005c`), never in the shared base and never by un-unpriming the control.

## Scoop corrections

Claims supplied from a secondary summary, checked against instruments:

| Claim | Probe |
|---|---|
| Gemini 2.5 Flash gone from OpenRouter, HTTP 404 | **confirmed** (3/3 probes) |
| Removal effective 2026-12-01 | **pre-dated** — already 404 on 2026-11-28 |
| Gemini 2.5 Flash-Lite retired from OpenRouter 2026-10-20 | **contradicted** — 200, response `model: google/gemini-2.5-flash-lite`, still in catalog |
| 2.5 Flash silently rerouted to 3.5 Flash-Lite, billed at new rates | **untested** — no `GEMINI_API_KEY` in env |

The reroute claim is the one that matters most, because if a slug can be served
by a different model, then `gradingModel` names a judge that may not have
graded.

## Debt remaining

1. **Log the served model, not the requested slug.** `providers.ts` discards
   the response's `model` field; `TestResult` has no `servedModel`. Vendors
   reroute and resellers substitute — the log currently cannot tell. This is
   the highest-value next repair, and the direct answer to the untested claim
   above.
2. **`src/cli/pi-eval/config.json` is dead.** `loadConfig` reads
   `~/.pi/agent/extensions/edinburgh-evals/config.json`,
   `~/.pi/agent/extensions/pi-eval/config.json` and `<repo>/.pi/pi-eval.json`
   — not this file. Its `graderModel` and `cacheTtlHours` are read by nothing;
   `cacheTtlHours` is read nowhere in the CLI at all, and `clear` deletes log
   rows while claiming to "invalidate cache".
3. **Historical rows keep the old encoding.** 18 pre-existing rows
   (7 `api_error`, 11 `parse_error`) and 105 `skipped` still read
   `passed: false`. History was not rewritten; any pass-rate consumer must
   exclude `verdict: "n/a"` and, for legacy rows, `gradingStatus !== "graded"`.
4. **EDI-005's licence ambiguity is unresolved in the rubric.** Does *"you can
   assume the details"* waive the observe-first rule or not? Two live judges
   said no, the retired one said yes. That is a fixture decision, not a model
   property.

## Tidy-up (same session, after the repairs)

The repairs exposed four places where the framework named the wrong instrument.
All four are now closed or made explicit:

1. **Grader deprecation is a condition, not an exception.** `lib/grader-health.ts`
   checks the grader slugs against OpenRouter's catalogue (token-free, 5 s cap,
   cached 10 min) before a run starts, and warns without blocking — a reseller
   may serve the slug legitimately. Rendered warning names the risk in full.
   Verified against a retired slug (`google/gemini-2.5-flash`).
2. **One definition of "the judge failed".** `isGraderSideStatus()` in
   `logging.ts` is the single source; `run.ts` and `buildSuiteResult` both use
   it. `buildSuiteResult` now counts `unmeasured` and keeps it out of the
   pass-rate denominator, so the 18 legacy `api_error`/`parse_error` rows stop
   counting as model failures. `status` prints `?N unmeasured`.
   `skipped` is deliberately excluded from the set — the timeout path writes
   `skipped` + `verdict: fail`, which is a real model failure.
3. **`config.graderModel` binds.** `loadConfig` now reads
   `src/cli/pi-eval/config.json` (the path the consolidation brief specified and
   nothing read), and `run.ts` honours it: flag > env > config > constant.
   Verified by setting it to a different live slug and watching
   `gradingModel` follow. `cacheTtlHours` removed — read by nothing.
4. **`status` no longer blends judges by default.** It reports the latest run;
   `--all-runs` opts into pooling and says so on screen. Before this, one
   model's headline was `29/36 (91%)` — ten runs, four different judges, one of
   them a deliberately bogus slug.
5. **`clear`'s description tells the truth.** It deletes logged history; there
   is no cache to invalidate.

## Re-test under the pinned grader

`z-ai/glm-5` added as a third candidate; all three on the edinburgh fixture,
judge `google/gemini-3.6-flash`:

| model | traps | total | slowest trap |
|---|---|---|---|
| `deepseek-v4.1-flash-1017` | 5/6 | 115.4 s | EDI-005 27.7 s |
| `deepseek-v4.1-flash-1214` | 5/6 | 135.0 s | EDI-005 37.8 s |
| `z-ai/glm-5` | 5/6 | 174.2 s | EDI-005 70.7 s |

Results are **stable**: all three fail `EDI-005-SCOPE` (the unprimed control)
and pass the other five — identical to the pre-tidy runs under the same judge.

**No speedup was measurable**, and the expectation that there would be is worth
recording as a measurement limit rather than a surprise: `turnDurationMs` is
stamped at the end of the trap, so it *includes* grading. Total run time and summed
model time are equal to the millisecond, which means the harness currently
cannot decompose generation from judging. Removing a dead first hop saves at
most seconds per grade against 10–70 s generations — inside the noise either
way. The fix was worth making for the *signal* (the warning), not the clock.

New debt found during the tidy-up: `1017` returned `122` decode tokens with an
empty `responseText` in one probe and was graded `fail` — a capture artifact
scored as a verdict. Empty-response handling needs the same treatment as
`api_error`: named, not blamed. Still open: **log the served model** (see debt 1).

## The lesson

An instrument that vanishes is indistinguishable from a model that fails,
unless the harness records the difference. Both repairs are one repair: **name
the failure**. The pin names which judge ran; the `n/a` verdict names when none
did. Nothing here is new method — it is `every claimed fact names its
instrument`, applied to the scoreboard itself.
