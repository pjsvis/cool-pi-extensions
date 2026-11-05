#!/usr/bin/env bun
/**
 * Mirror the live pi config (~/.pi/agent/models.json) into the repo so the
 * provider/model config is captured in git — without committing secrets.
 *
 * GUARD: refuses to mirror if any provider apiKey is an inline secret.
 * Keys must be `!skate get <name>` refs (or local dummies like "ollama").
 * This is the safety net for the git-captured mirror (Decision 013: secrets
 * stay in skate, never in the repo).
 *
 * Usage: bun run scripts/sync-config.ts   (or: just sync-config)
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SRC = join(homedir(), ".pi", "agent", "models.json");
const DST = "models/live-config.json";

if (!existsSync(SRC)) {
  console.error(`source not found: ${SRC}`);
  process.exit(1);
}

const raw = readFileSync(SRC, "utf-8");
const cfg = JSON.parse(raw);
const providers = Object.entries(cfg.providers ?? {});

// Guard 1 — semantic: every provider.apiKey must be a secret-free reference,
// or a local dummy. Two reference forms carry no secret:
//   `!skate …`        — a command ref, resolved at request time
//   `${NAME}`/`$NAME` — an environment template (pi's `parseConfigValueTemplate`)
// The template names the variable, not its value, so it is as safe to commit as
// the command ref. It arrived with the store-into-the-environment migration: the
// store's exclusive lock made per-request reads race, so credentials are now
// materialised once at launch (bin/pi-env) and referenced by name. This guard
// rejected the new form for 11 providers, so the mirror stopped updating rather
// than mirroring a secret — fail-closed, but stale. Both forms are accepted now;
// an inline literal is still refused. (Repro before the fix: `just sync-config`
// named omlx, zenmux, qwen, openrouter, moonshotai, minimax, zai, nvidia,
// together, xai, deepseek.)
const LOCAL_OK = new Set(["ollama", "llama", "apfel", "local", ""]);
const ENV_TEMPLATE = /^\$(\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)$/;
// A key sent to your own machine cannot leak: a loopback baseUrl exempts the
// provider from the literal check, by property rather than by dummies list.
const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/;
const flagged: string[] = [];
for (const [name, p] of providers) {
  const k = (p as { apiKey?: unknown }).apiKey;
  if (k == null || k === "") continue;
  if (typeof k === "string" && k.startsWith("!skate ")) continue;
  if (typeof k === "string" && ENV_TEMPLATE.test(k)) continue;
  if (LOCAL_OK.has(k as string)) continue;
  const url = (p as { baseUrl?: unknown }).baseUrl;
  if (typeof url === "string" && LOOPBACK.test(url)) continue;
  flagged.push(`${name}.apiKey`);
}
if (flagged.length) {
  console.error(`REFUSING to mirror — potential inline secret(s) in: ${flagged.join(", ")}`);
  console.error(`Relocate to "!skate get <name>" before syncing (Decision 013).`);
  process.exit(1);
}

// Guard 2 — raw regex: catch secrets anywhere unexpected.
const SECRET_RE = /sk-[A-Za-z0-9_-]{15,}|sk_or-[A-Za-z0-9_-]{15,}|sk-ant-[A-Za-z0-9_-]{15,}/;
if (SECRET_RE.test(raw)) {
  console.error("REFUSING to mirror — inline secret pattern (sk-…) found in the config text.");
  console.error("Find and relocate it to a `!skate get` ref before syncing.");
  process.exit(1);
}

writeFileSync(DST, raw);
console.log(`Mirrored ${SRC} → ${DST} (${providers.length} providers, secret-scan clean).`);
console.log("Run `just registry` too if the rendered provider-registry doc should track this snapshot.");
