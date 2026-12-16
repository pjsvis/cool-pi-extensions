// Grader deprecation is a normal event, not an exception.
//
// Vendors retire model slugs (Gemini 2.5 Flash, 2026-11/12) and resellers in
// `callModel`'s chain keep serving them for a while afterwards. The result is
// the worst possible signal: grading keeps working, slowly, from an endpoint we
// did not choose — and when the reseller throttles, the harness used to record
// it as a MODEL failure (debrief 015). A retired judge is therefore not a
// crash to survive, it is a condition to name at second zero.
//
// This module asks the only cheap, token-free question available: is the
// requested slug still served by OpenRouter, the chain's primary endpoint?
// It never blocks a run — resellers are legitimate routes and a first-party
// endpoint may exist — it only stops the silence.

const MODELS_URL = "https://openrouter.ai/api/v1/models";
const CACHE_TTL_MS = 10 * 60 * 1000;

export interface GraderHealth {
  slug: string;
  /** true = served by OpenRouter, false = not in its catalogue, null = unknown. */
  served: boolean | null;
}

let cache: { at: number; ids: Set<string> } | null = null;

async function catalogueIds(): Promise<Set<string> | null> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.ids;
  try {
    const res = await fetch(MODELS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const ids = new Set((body.data ?? []).map((m) => m.id ?? "").filter(Boolean));
    if (ids.size === 0) return null;
    cache = { at: Date.now(), ids };
    return ids;
  } catch {
    return null; // network fault — say nothing rather than lie in either direction
  }
}

/** Check each grader slug once. Failures of the check itself return null. */
export async function checkGradersServed(slugs: string[]): Promise<GraderHealth[]> {
  const unique = [...new Set(slugs.filter(Boolean))];
  const ids = await catalogueIds();
  return unique.map((slug) => ({ slug, served: ids ? ids.has(slug) : null }));
}

/** Human-readable warning, or null when every grader is served (or unknown). */
export function graderWarning(health: GraderHealth[]): string | null {
  const missing = health.filter((h) => h.served === false).map((h) => h.slug);
  if (missing.length === 0) return null;
  const list = missing.join(", ");
  return [
    `grader not served by OpenRouter: ${list}`,
    `  If a reseller endpoint in the chain still serves it, grades come from that`,
    `  reseller — a different instrument under the same name — and every grading`,
    `  call pays a dead first hop before reaching it. If nothing serves it, every`,
    `  trap is recorded n/a (not measured), not failed.`,
    `  Pin a live slug: lib/grading.ts DEFAULT_SCOPE_GRADER_MODEL / DEFAULT_GRADER_MODEL.`,
  ].join("\n");
}
