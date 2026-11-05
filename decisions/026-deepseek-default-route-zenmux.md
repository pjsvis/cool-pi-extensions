# Decision 026: DeepSeek default route → ZenMux, direct demoted to failover

**Date:** 2026-11-05
**Status:** Accepted
**Amends:** the 2026-10-05 route note on the `deepseek` provider (`models.json`), which made DeepSeek-direct the default on an off-peak cost argument.
**Evidence:** `/models` catalog snapshot + one billed call per model, both 2026-11-05.

## Context

The ZenMux API key lapsed for non-use and was renewed against an offer model the
supplier names **"DeepSeek-4.1-flash-10-17"**. That name is a display name, not an
id: the catalog entry is `deepseek/deepseek-v4.1-flash`, `display_name` "DeepSeek:
DeepSeek V4.1 Flash 1017", `publish_time` 2026-10-17. The referent exists; the
hyphenated form in the offer does not resolve to anything.

The default partner agent was routed through DeepSeek-direct on 2026-10-05 for a
50% off-peak saving. That argument was never tested against a measurement — it was
a price-sheet claim. It is now testable, because ZenMux returns the billed cost of
each call inline in `usage.cost`, which is stronger evidence than any price list.

## Evidence

Measured, per call, `usage.cost_details`, 2026-11-05 08:53 UTC (Thursday — inside
DeepSeek-direct's peak window, 06–10 UTC):

| Route | per Mtok in/out | catalog says | billed = catalog? |
|---|---|---|---|
| `zenmux/deepseek/deepseek-v4.1-flash` | **$0.30 / $1.20** | `[0.075 0.15]` / `[0.30 0.60]` | no — 2× the catalog's upper entry |
| `zenmux/deepseek/deepseek-v4-pro` | **$1.32 / $3.96** | `[0.66 1.32]` / `[1.98 3.96]` | yes — exactly the upper entry |

Two findings follow, and the first one matters more than the route.

1. **The catalog is not a cost oracle.** The `/models` `pricings` arrays carry no
   provider or time labels, and their coverage is inconsistent between models: for
   v4-pro the billed rate sits exactly at the upper entry, for v4.1-flash the billed
   rate is not *in* the array at all. A price list that cannot be matched to a bill
   is a claim, not a measurement. Cost metadata is now taken from billed calls.
2. **The offer is not cheaper than direct at peak.** $0.30/$1.20 is exactly the
   DeepSeek-direct *peak* rate recorded in the 2026-10-05 note. Either ZenMux is
   passing DeepSeek's time-of-day pricing through, or the offer tier is not applied
   to this key. Unresolved — see below.

## Decision

- `defaultProvider: zenmux`, `defaultModel: deepseek/deepseek-v4.1-flash`.
- `deepseek/deepseek-flash` (direct) and `openrouter/deepseek/deepseek-v4.1-flash`
  stay in `enabledModels` as failover — Decision 016 (portfolio redundancy) is
  untouched.
- `models.json` costs for both ZenMux DeepSeek entries carry the **measured** rate;
  the notes record the measurement, the catalog's divergence, and the untested peak
  hypothesis, so the next reader inherits the caveat rather than the claim.
- `scripts/sync-config.ts` now accepts `${NAME}` env templates as well as
  `!skate …` command refs, and exempts loopback `baseUrl`s from the literal check.
  The mirror guard had been rejecting the post-migration form for 11 providers since
  2026-11-04, so `models/live-config.json` had silently stopped tracking the live
  config — fail-closed and stale, which is the safer of the two failures but still
  a stale ledger.

## Unverified — and how to settle each

- **Free credits.** Calls bill non-zero and the response carries no discount field,
  so no credit is being applied at the API level. The balance lives in the ZenMux
  console; the agent cannot read it (the store is gated by `secret-guard`).
- **The peak hypothesis.** Test: repeat the same probe after 10:00 UTC on a weekday.
  If the rate halves to $0.15/$0.60, the low catalog entry is the off-peak tier and
  ZenMux is passing time-of-day pricing through. If it does not, the catalog's low
  entry is a promotion this key does not receive.
- **The rest of the ZenMux catalog.** `qwen/qwen3.7-max` is configured at
  $0.43/$1.29 while the catalog's only entry is $1.25/$3.75; `openai/gpt-5.6-luna`
  is configured above its catalog entry ($1/$6 vs $0.2/$1.2);
  `google/gemini-2.5-pro` and `x-ai/grok-4.5-free` are no longer in the catalog at
  all. All are unmeasured and unamended here — the same measurement is the fix.
