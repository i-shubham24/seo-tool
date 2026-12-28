import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

const googleCalls: Array<{ apiKey: string; modelId: string }> = [];
const anthropicCalls: Array<{ apiKey: string; modelId: string }> = [];

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: ({ apiKey }: { apiKey: string }) => {
    return (modelId: string) => {
      googleCalls.push({ apiKey, modelId });
      return new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                isLikelyFalsePositive: true,
                criticConfidence: 92,
                rationale: "React JSX label interpolation, not an ORM/SQL sink.",
                recommendedFilePattern: "src/pages/*.jsx",
                recommendedExclusionRegex: "Select parent category",
              }),
            },
          ],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 80, noCache: 80, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 40, text: 40, reasoning: 0 },
          },
          warnings: [],
        }),
      });
    };
  },
}));

vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: ({ apiKey }: { apiKey: string }) => {
    return (modelId: string) => {
      anthropicCalls.push({ apiKey, modelId });
      return new MockLanguageModelV4({
        doGenerate: async () => ({
          content: [{ type: "text", text: "{}" }],
          finishReason: { unified: "stop", raw: undefined },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 5, text: 5, reasoning: 0 },
          },
          warnings: [],
        }),
      });
    };
  },
}));

const { runSecurityFpCritic, runSkillEvalBenchmarks } = await import("../index.js");

describe("Self-Improving Skills & Eval Harness", () => {
  beforeEach(() => {
    googleCalls.length = 0;
    anthropicCalls.length = 0;
  });

  it("enforces Gemini-only execution on security-fp-critic even if Anthropic key exists", async () => {
    const ledger = vi.fn(async () => undefined);
    const res = await runSecurityFpCritic({
      organizationId: "org_test",
      projectId: "proj_test",
      contextData: {
        ruleId: "sql-string-interpolation",
        urlOrFile: "src/pages/Categories.jsx",
        evidenceMasked: "Select parent category ${name}",
      },
      ledgerWriter: ledger,
      env: {
        AI_PROVIDER: "anthropic",
        ANTHROPIC_API_KEY: "sk-ant-fake-should-never-run",
        SECURITY_GEMINI_API_KEYS: "gem-sec-key-1",
      },
    });

    expect(googleCalls.length).toBe(1);
    expect(anthropicCalls.length).toBe(0);
    expect(res.output.isLikelyFalsePositive).toBe(true);
    expect(res.output.criticConfidence).toBe(92);
  });

  it("benchmarks a skill via runSkillEvalBenchmarks cleanly", async () => {
    const ledger = vi.fn(async () => undefined);
    const report = await runSkillEvalBenchmarks({
      skillName: "security-fp-critic",
      organizationId: "org_test",
      fixtures: [
        {
          id: "jsx-fp-case",
          contextData: { ruleId: "sql-string-interpolation", code: "label" },
          expectKeysPresent: ["isLikelyFalsePositive", "criticConfidence"],
          forbidSubstrings: ["sk_live_"],
        },
      ],
      ledgerWriter: ledger,
      env: {
        SECURITY_GEMINI_API_KEYS: "gem-sec-key-1",
      },
    });

    expect(report.suite).toBe("security");
    expect(report.datasetCount).toBe(1);
    expect(report.passedCount).toBe(1);
    expect(report.passRate).toBe(100);
  });
});
