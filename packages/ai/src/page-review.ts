import { z } from "zod";
import {
  generateStructuredWithLedger,
  wrapUntrustedContext,
  type BudgetChecker,
  type UsageLedgerWriter,
} from "./router.js";

/**
 * Page Inspector phase 2: one vision-model call per page that reviews the writing and the
 * first screen on phone and laptop, and suggests concrete fixes.
 *
 * Writing guidance is informed by stop-slop (MIT, © Hardik Pandya); visual guidance by the
 * design principles in Impeccable (Apache-2.0, Paul Bakaus). Both are paraphrased here.
 */

const severity = z.enum(["critical", "warning", "info"]);

export const PageAiReviewSchema = z.object({
  summary: z.string().max(400),
  writing: z
    .array(
      z.object({
        severity,
        title: z.string().max(140),
        fix: z.string().max(320),
        quote: z.string().max(220).nullable().optional(),
      })
    )
    .max(6),
  visual: z
    .array(
      z.object({
        severity,
        device: z.enum(["mobile", "desktop", "both"]),
        title: z.string().max(140),
        fix: z.string().max(320),
      })
    )
    .max(6),
  suggestions: z.object({
    title: z.string().max(80).nullable(),
    metaDescription: z.string().max(170).nullable(),
    h1: z.string().max(120).nullable(),
    slug: z.string().max(80).nullable(),
    altTexts: z
      .array(z.object({ image: z.string().max(120), alt: z.string().max(140) }))
      .max(8),
  }),
});
export type PageAiReview = z.infer<typeof PageAiReviewSchema>;

export const PAGE_REVIEW_SYSTEM = [
  "You are a senior SEO copy editor and UI reviewer auditing one web page for a small-business owner.",
  "Reply in plain, friendly English. Every finding must say what is wrong and give one concrete fix.",
  "",
  "WRITING (judge the copy, never the writer):",
  "- Flag generic filler and stock marketing phrases, vague claims without proof, padding, repetition,",
  "  buried key information, missing specifics (what, who for, price, location, specs) and weak or missing calls to action.",
  "- Never say or imply that text was written by AI. Describe the weakness instead (generic, vague, repetitive).",
  "- Quote the exact weak sentence when you can (short quote).",
  "",
  "VISUAL (use the screenshots: first screen on a phone, then on a laptop):",
  "- Look for broken or misaligned layout, cramped or uneven spacing, weak visual hierarchy, text that is hard to read",
  "  (contrast, size, text over busy images), clutter, competing calls to action, the main action hidden below the first screen,",
  "  cookie or chat overlays covering content, inconsistent fonts or button styles, and anything that looks unfinished.",
  "- Only report what you can see. Do not guess about parts of the page that are not in the screenshots.",
  "",
  "SUGGESTIONS:",
  "- title: 50-60 characters, main keyword first, brand last. null if the current one is already good.",
  "- metaDescription: 140-160 characters, specific, ends with a reason to click. null if already good.",
  "- h1 and slug: only when the current one is unclear or mismatched; slug lowercase-hyphenated without the domain. Otherwise null.",
  "- altTexts: for the listed images without alt text, a short factual description using what the page is about.",
  "",
  "Skip problems already listed in alreadyFound. Report at most 6 writing and 6 visual findings, most important first.",
  "Use severity critical only for problems that clearly lose customers or rankings.",
].join("\n");

export interface PageAiReviewInput {
  url: string;
  title: string;
  metaDescription: string;
  h1: string;
  headings: string[];
  /** Main page text; trimmed to keep the call cheap. */
  text: string;
  imagesWithoutAlt: string[];
  alreadyFound: string[];
  screenshots: Array<{ device: "mobile" | "desktop"; jpeg: Uint8Array }>;
}

export const PAGE_REVIEW_MAX_TEXT_CHARS = 6000;
/** A single review normally takes about 5 seconds; a stalled call is cut off and tried once more. */
export const PAGE_REVIEW_TIMEOUT_MS = 60_000;

function isTimeout(err: unknown): boolean {
  const e = err as { name?: string; cause?: { name?: string } } | null;
  return Boolean(e && (e.name === "TimeoutError" || e.name === "AbortError" || e.cause?.name === "TimeoutError"));
}

/** Text the review depends on; the worker hashes this to reuse reviews of unchanged pages. */
export function pageReviewCacheKey(input: PageAiReviewInput): string {
  return JSON.stringify({
    v: 1,
    url: input.url,
    title: input.title,
    meta: input.metaDescription,
    h1: input.h1,
    headings: input.headings,
    text: input.text.slice(0, PAGE_REVIEW_MAX_TEXT_CHARS),
    imgs: input.imagesWithoutAlt,
  });
}

export async function runPageAiReview(params: {
  organizationId: string;
  projectId: string;
  input: PageAiReviewInput;
  ledgerWriter: UsageLedgerWriter;
  budgetChecker?: BudgetChecker;
  env?: NodeJS.ProcessEnv;
}) {
  const { input } = params;
  const prompt = wrapUntrustedContext({
    url: input.url,
    title: input.title,
    metaDescription: input.metaDescription,
    h1: input.h1,
    headings: input.headings.slice(0, 20),
    text: input.text.slice(0, PAGE_REVIEW_MAX_TEXT_CHARS),
    imagesWithoutAlt: input.imagesWithoutAlt.slice(0, 8),
    alreadyFound: input.alreadyFound.slice(0, 20),
    screenshots: input.screenshots.map((s, i) => `image ${i + 1}: first screen on ${s.device}`),
  });
  const call = () => generateStructuredWithLedger({
    organizationId: params.organizationId,
    projectId: params.projectId,
    userId: null,
    endpoint: "page-inspector/page-ai-review",
    tier: "fast",
    system: PAGE_REVIEW_SYSTEM,
    prompt,
    outputSchema: PageAiReviewSchema,
    outputName: "page_review",
    maxOutputTokens: 2500,
    temperature: 0.2,
    images: input.screenshots.map((s) => ({ data: s.jpeg, mediaType: "image/jpeg" as const })),
    ledgerWriter: params.ledgerWriter,
    budgetChecker: params.budgetChecker,
    env: params.env,
    timeoutMs: PAGE_REVIEW_TIMEOUT_MS,
  });
  try {
    return await call();
  } catch (err) {
    if (!isTimeout(err)) throw err;
    return call();
  }
}
