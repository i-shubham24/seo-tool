import { describe, expect, it } from "vitest";
import { pageReviewCacheKey, PageAiReviewSchema, PAGE_REVIEW_SYSTEM, runPageAiReview, type PageAiReviewInput } from "../page-review.js";
import type { ApiUsageLedgerEntry } from "../router.js";
import { AiBudgetExceededError } from "../router.js";

const input: PageAiReviewInput = {
  url: "https://acme.example.com/latch",
  title: "Latch",
  metaDescription: "",
  h1: "Latch",
  headings: ["Specs"],
  text: "We offer high quality solutions for all your needs.",
  imagesWithoutAlt: ["IMG_1234"],
  alreadyFound: ["1 image has no alt text"],
  screenshots: [{ device: "mobile", jpeg: new Uint8Array([1, 2, 3]) }],
};

describe("page AI review", () => {
  it("returns a validated review and writes one ledger entry", async () => {
    const ledger: ApiUsageLedgerEntry[] = [];
    const r = await runPageAiReview({
      organizationId: "org-a",
      projectId: "p1",
      input,
      ledgerWriter: async (e) => { ledger.push(e); },
      env: { MOCK_AI_PROVIDER: "true" } as NodeJS.ProcessEnv,
    });
    expect(PageAiReviewSchema.parse(r.output)).toBeTruthy();
    expect(r.output.writing.length).toBeGreaterThan(0);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ endpoint: "page-inspector/page-ai-review", queue_mode: "llm" });
  });

  it("refuses to call the model when the budget is used up", async () => {
    await expect(
      runPageAiReview({
        organizationId: "org-a",
        projectId: "p1",
        input,
        ledgerWriter: async () => {},
        budgetChecker: { getRemainingMicroUsd: async () => 0 },
        env: { MOCK_AI_PROVIDER: "true" } as NodeJS.ProcessEnv,
      })
    ).rejects.toBeInstanceOf(AiBudgetExceededError);
  });

  it("caches on page text, not screenshots, and tells the model never to call text AI-written", () => {
    const a = pageReviewCacheKey(input);
    expect(pageReviewCacheKey({ ...input, screenshots: [] })).toBe(a);
    expect(pageReviewCacheKey({ ...input, text: "changed" })).not.toBe(a);
    expect(PAGE_REVIEW_SYSTEM).toContain("Never say or imply that text was written by AI");
  });
});

describe("page AI review timeouts", () => {
  it("retries once when the call times out", async () => {
    const { runPageAiReview: run } = await import("../page-review.js");
    let calls = 0;
    const ledger: unknown[] = [];
    // A budget checker that throws a TimeoutError on the first call simulates a stalled request.
    const budgetChecker = {
      getRemainingMicroUsd: async () => {
        calls += 1;
        if (calls === 1) {
          const e = new Error("The operation timed out");
          e.name = "TimeoutError";
          throw e;
        }
        return 1_000_000;
      },
    };
    const r = await run({
      organizationId: "org-a",
      projectId: "p1",
      input,
      ledgerWriter: async (e) => { ledger.push(e); },
      budgetChecker,
      env: { MOCK_AI_PROVIDER: "true" } as NodeJS.ProcessEnv,
    });
    expect(calls).toBe(2);
    expect(r.output.summary.length).toBeGreaterThan(0);
    expect(ledger).toHaveLength(1);
  });
});
