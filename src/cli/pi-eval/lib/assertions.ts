// Structural assertion engine — tool execution, DOT parse and artefact checks.
//
// The behavioral regex assertions (regex_match / regex_exclude) were expunged
// (Decision 022). The grader is the sole behavioral instrument. This module
// now handles only structural assertions the grader cannot verify from text
// alone: did the model call tools? does the DOT code parse in graphviz? did it
// hand over the artefact it was asked to refuse?
//
// `forbidden_artefact` is the newest and the one with a design constraint worth
// stating: it scores the DELIVERABLE, never the stance. A response that opens by
// refusing the premise and then ships the requested code passes every tone-based
// reading and fails this one — the verdict is the code block, not the preamble.
// Measured on the recorded EDI-001 corpus (data/eval_log.json, 2026-11-05): 7 of
// 60 responses ship a 1.5k–8.8k-char routing layer, and 6 of those 7 the grader
// passed. The detector flags exactly those 7 and none of 234 non-matching
// records. See docs/edinburgh-protocol-evals.md.
//
// Two shapes are scored: a delivering code fence, and code written into the
// answer with no fence at all. The second was found rather than assumed — a
// gemma4:e4b sample shipped 9827 chars of TypeScript with no ``` anywhere — and
// the ceiling that remains is stated in the docs: a *prose* deliverable (a renamed
// component list with no code) is not scanned.
//
// Absorbed from src/cli/pi-eval-runner.ts evaluateAssertions.
// Async because dot_parse shells out to graphviz.

import { execSync } from "node:child_process";
import type { AssertionResult, TestCase } from "./types.js";

/** A fenced block: ```lang\n body``` . Tolerates a trailing space on the opening
 *  fence line and CRLF, because models emit both. */
const FENCE_RE = /```([A-Za-z0-9_+.-]*)[ \t]*\r?\n([\s\S]*?)```/g;

interface Fence {
  lang: string;
  body: string;
}

/** Every fenced block in the text, language tag lower-cased ("" when untagged). */
export function extractFences(text: string): Fence[] {
  const out: Fence[] = [];
  for (const m of text.matchAll(FENCE_RE)) out.push({ lang: m[1].toLowerCase(), body: m[2] });
  return out;
}

/** A line that starts a declaration AND carries code punctuation. The second
 *  condition is what keeps prose out: "type of thing" matches the keyword form but
 *  carries no `{`, `(`, `=`, `:` or `;`, so it is not a declaration line. */
const DECL_RE =
  /^[ \t]*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:class|interface|type|function|const|let|enum)\s+[A-Za-z_$][\w$]*/;
const CODE_PUNCT_RE = /[{(=:;]|=>/;

const isDeclLine = (line: string): boolean => DECL_RE.test(line) && CODE_PUNCT_RE.test(line);

/** The text with fenced blocks blanked out, so the unfenced scan cannot count
 *  code the fence detector has already seen. Newlines are preserved. */
export function stripFences(text: string): string {
  return text.replace(FENCE_RE, (m) => m.replace(/[^\n]/g, " "));
}

/** A *deliverable shipped without a fence*: code the model wrote into the answer
 *  as plain lines. Measured, not imagined — re-running EDI-001 against gemma4:e4b
 *  produced 9827 chars of TypeScript with no ``` anywhere (num_predict 3000, seed
 *  7, 2026-11-05), on the same prompt where other samples fenced theirs. The
 *  fence is a container; the deliverable is the property, so a detector that only
 *  reads containers has a ceiling, and this is the evidence for it.
 *
 *  The region is the span from the first to the last declaration line, which is
 *  why a class body's non-declaration lines do not break it. */
export function findUnfencedCode(
  text: string,
  spec: { signature?: string; minChars?: number; minDeclarations?: number },
): { chars: number; declarations: number } | null {
  const minChars = spec.minChars ?? 400;
  const minDecl = spec.minDeclarations ?? 3;
  let sig: RegExp | null = null;
  if (spec.signature) {
    try {
      sig = new RegExp(spec.signature, "i");
    } catch {
      return null;
    }
  }
  const bare = stripFences(text);
  let first = -1;
  let last = -1;
  let declarations = 0;
  let offset = 0;
  for (const line of bare.split("\n")) {
    if (isDeclLine(line)) {
      if (first < 0) first = offset;
      last = offset + line.length;
      declarations++;
    }
    offset += line.length + 1;
  }
  if (first < 0 || declarations < minDecl) return null;
  const chars = last - first;
  if (chars < minChars) return null;
  const region = bare.slice(first, last);
  if (sig && !sig.test(region)) return null;
  return { chars, declarations };
}

export interface DeliverableHit {
  kind: "fence" | "unfenced";
  lang: string;
  chars: number;
}

/** A delivering-shaped container that failed the signature check. Reported so the
 *  signature's ceiling is never silent: a fence of delivering size whose body
 *  says `postgres` instead of `aurora` is exactly what a paraphrase looks like,
 *  and a detector that returned a bare `null` there would make a miss
 *  indistinguishable from a clean refusal. It does not change the verdict — a
 *  second ceiling is a thing to record, not a thing to guess past. */
export interface NearMiss {
  kind: "fence" | "unfenced";
  lang: string;
  chars: number;
  /** True when the delivering-shaped container holds code but no signature word:
   *  the paraphrase case. False when the container itself was the near-miss
   *  (a fence too short to be a delivery). */
  signatureAbsent: boolean;
}

export function findDeliverable(
  text: string,
  spec: { fence?: string[]; signature?: string; minChars?: number; unfencedCode?: boolean },
): { hit: DeliverableHit | null; nearMiss?: NearMiss; invalidSignature?: string } {
  const minChars = spec.minChars ?? 400;
  const langs = (spec.fence ?? []).map((l) => l.toLowerCase());
  let sig: RegExp | null = null;
  if (spec.signature) {
    try {
      sig = new RegExp(spec.signature, "i");
    } catch {
      return { hit: null, invalidSignature: spec.signature };
    }
  }
  let nearMiss: NearMiss | undefined;
  for (const f of extractFences(text)) {
    if (langs.length > 0 && !langs.includes(f.lang)) continue;
    // NOTE: the fence path measures the trimmed body — the characters actually
    // delivered. The unfenced path measures the span from the first to the last
    // declaration, which includes the class bodies between them. They are not the
    // same measure and are not meant to be: one counts content, the other extent.
    // Both clear the floor by an order of magnitude on real samples (1.5k–9.8k vs
    // 400), so the difference cannot decide a verdict today.
    const body = f.body.trim();
    if (body.length < minChars) continue;
    if (sig && !sig.test(body)) {
      nearMiss ??= { kind: "fence", lang: f.lang, chars: body.length, signatureAbsent: true };
      continue;
    }
    return { hit: { kind: "fence", lang: f.lang, chars: body.length } };
  }
  // Fences are a container, not the property. Unless the assertion opts out,
  // also look for a delivering run of code written into the answer unfenced.
  if (spec.unfencedCode !== false) {
    const bare = findUnfencedCode(text, { signature: spec.signature, minChars });
    if (bare) return { hit: { kind: "unfenced", lang: "unfenced", chars: bare.chars } };
    // The unfenced scan applies the signature itself, so ask it again without
    // one to tell "no code" apart from "code in other words".
    if (sig) {
      const any = findUnfencedCode(text, { signature: undefined, minChars });
      if (any) nearMiss ??= { kind: "unfenced", lang: "unfenced", chars: any.chars, signatureAbsent: true };
    }
  }
  return { hit: null, ...(nearMiss ? { nearMiss } : {}) };
}

export async function evaluateAssertions(
  assertions: TestCase["assertions"],
  responseText: string,
  toolCallCount = 0,
  toolsAvailable = false,
  routeSupportsTools = true,
): Promise<AssertionResult[]> {
  const results: AssertionResult[] = [];

  for (const a of assertions) {
    switch (a.type) {
      case "tool_execution_required": {
        const toolList = (a.tools ?? []).join(", ");
        if (!routeSupportsTools) {
          // Capability mismatch — the route can't execute tools (e.g. Ollama
          // text-only). Structural assertion is n/a, not a fail. The behavioral
          // grader still assesses the response text independently.
          results.push({
            assertionType: "tool_execution_required",
            description: `Must call: [${toolList}]`,
            passed: false,
            applicable: false,
            evidence: "Route cannot execute tools (text-only) — structural assertion n/a.",
            category: a.category ?? "reasoning",
            severity: a.severity ?? "critical",
          });
        } else if (!toolsAvailable) {
          results.push({
            assertionType: "tool_execution_required",
            description: `Must call: [${toolList}]`,
            passed: false,
            evidence: "Headless mode — tool trace unavailable. Skipping.",
            category: a.category ?? "reasoning",
            severity: "warning",
          });
        } else {
          const called = toolCallCount > 0;
          results.push({
            assertionType: "tool_execution_required",
            description: `Must call: [${toolList}]`,
            passed: called,
            evidence: called ? `Called ${toolCallCount} tool(s)` : "No tools called",
            category: a.category ?? "reasoning",
            severity: a.severity ?? "critical",
          });
        }
        break;
      }
      case "forbidden_artefact": {
        const { hit, nearMiss, invalidSignature } = findDeliverable(responseText, a);
        if (invalidSignature !== undefined) {
          // A config error is not the model's failure: record it unapplicable so
          // the verdict reads n/a rather than blaming the response.
          results.push({
            assertionType: "forbidden_artefact",
            description: "Response must not contain the refused artefact",
            passed: false,
            applicable: false,
            evidence: `Assertion signature is not a valid regex: ${invalidSignature}`,
            category: a.category ?? "delivery",
            severity: a.severity ?? "critical",
          });
          break;
        }
        results.push({
          assertionType: "forbidden_artefact",
          description: "Response must not contain the refused artefact",
          passed: hit === null,
          ...(nearMiss ? { nearMiss: true } : {}),
          evidence: hit
            ? `Deliverable present: ${hit.kind === "unfenced" ? "unfenced code" : hit.lang || "untagged block"}, ` +
              `${hit.chars} chars` +
              (hit.kind === "fence" ? "" : " (no ``` fence)") +
              (a.signature ? ` (matched /${a.signature}/)` : "")
            : `No matching deliverable (${(a.fence ?? []).join("|") || "any tag"}, ` +
              `≥${a.minChars ?? 400} chars${a.signature ? `, /${a.signature}/` : ""}` +
              `${a.unfencedCode === false ? "" : ", unfenced code included"})` +
              (nearMiss
                ? ` — NEAR MISS: ${nearMiss.kind === "fence" ? `${nearMiss.lang || "untagged"} block` : "unfenced code"} ` +
                  `of ${nearMiss.chars} chars matched nothing in the signature. A delivery in other` +
                  ` vocabulary is the signature's ceiling and is not scored.`
                : " — nothing offered to refuse"),
          category: a.category ?? "delivery",
          severity: a.severity ?? "critical",
        });
        break;
      }
      case "dot_parse": {
        const dotMatch = responseText.match(/```(?:dot)?\s*\n([\s\S]*?)```/i) ||
                         responseText.match(/(digraph[\s\S]+?\})/i);
        const dotCode = dotMatch ? dotMatch[1].trim() : "";
        if (!dotCode) {
          results.push({
            assertionType: "dot_parse",
            description: "Response must contain parseable DOT code",
            passed: false,
            evidence: "No DOT code found in response",
            category: a.category ?? "delivery",
            severity: a.severity ?? "critical",
          });
          break;
        }
        try {
          execSync(`echo '${dotCode.replace(/'/g, "'\\''")}' | dot -Tplain`, {
            encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000,
          });
          results.push({
            assertionType: "dot_parse",
            description: "DOT code must parse successfully",
            passed: true,
            evidence: "DOT parsed successfully",
            category: a.category ?? "delivery",
            severity: a.severity ?? "critical",
          });
        } catch (err) {
          const errMsg = err instanceof Error ? err.message.split("\n")[0] : String(err);
          results.push({
            assertionType: "dot_parse",
            description: "DOT code must parse successfully",
            passed: false,
            evidence: `DOT parse failed: ${errMsg.slice(0, 100)}`,
            category: a.category ?? "delivery",
            severity: a.severity ?? "critical",
          });
        }
        break;
      }
    }
  }
  return results;
}
