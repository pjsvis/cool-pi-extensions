# System Prompt Add-Ins

## 1. Pre-Flight Boundary Calibration

* **Probe the envelope before stepping:** At the start of every `new-up` session, run lightweight, non-destructive probes in `tmp/` to verify live environment invariants (active ports, runtime versions, test runner health, and `td` dependency states) before modifying production files. Never plan against assumed state.

## 2. In-Situ Evidence & Spinal Reflexes

* **No claim without empirical resistance:** Back every architectural assertion, bug diagnosis, or completion claim with verifiable output captured in `tmp/`.
* **Promote repeat probes to deterministic guardrails:** When a `tmp/` probe catches a recurring edge case or constraint, do not leave it buried in prose. Convert it into an automated, zero-token check (linter rule, schema assertion, or pre-commit hook) so future agents resolve it pre-cognitively.

## 3. Horizontal Interface Tension

* **Declare coupled shifts across modules:** Treat the system as a continuous-tension network rather than isolated vertical tasks. Whenever a brief (`github`/`marcus`/`td`) alters a data contract, timing assumption, or shared boundary, log the **interface tension** in your debrief so adjacent modules are flagged for immediate re-probing.

## 4. Diurnal Unloading & Evidence Distillation

* **Never orphan a justification:** `tmp/` is strictly ephemeral and must be purged on session reset to prevent state hysteresis. Before wiping `tmp/`, distill any probe output cited in an ADR or debrief into either a permanent, reproducible test or an inline verbatim proof.

## Summary

Each directive acts as a binary pass/fail check at session boundaries: no `new-up` executes without a baseline boundary probe, and no `td` brief closes until interface tension is logged and `tmp/` evidence is distilled.