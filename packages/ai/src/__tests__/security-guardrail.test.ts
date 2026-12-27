import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const googleCalls: Array<{ apiKey: string; modelId: string }> = [];
const anthropicCalls: Array<{ apiKey: string; modelId: string }> = [];
let nextGoogleImpl: ((apiKey: string, modelId: string) => unknown) | null = null;

function makeOkModel(text = JSON.stringify({ ok: true })) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 20, text: 20, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

vi.mock("@ai-sdk/google", () => ({
  createGoogleGenerativeAI: ({ apiKey }: { apiKey: string }) => {
    return (modelId: string) => {
      googleCalls.push({ apiKey, modelId });
      if (nextGoogleImpl) {
        return nextGoogleImpl(apiKey, modelId);
      }
      return makeOkModel();
    };
  },
}));

vi.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: ({ apiKey }: { apiKey: string }) => {
    return (modelId: string) => {
      anthropicCalls.push({ apiKey, modelId });
      return makeOkModel();
    };
  },
}));

const {
  AiConfigError,
  generateStructuredWithLedger,
  resetGeminiKeyCursor,
  resolveGeminiApiKeys,
  resolveModelConfig,
} = await import("../router.js");
const { runSecurityRemediationCoach } = await import("../skills.js");

describe("Security Suite Gemini-Only AI Guardrail", () => {
  beforeEach(() => {
    googleCalls.length = 0;
    anthropicCalls.length = 0;
    nextGoogleImpl = null;
    resetGeminiKeyCursor();
  });

  it("forces Google Gemini when suite='security' even if AI_PROVIDER_QUALITY=anthropic", () => {
    const cfg = resolveModelConfig(
      "quality",
      {
        AI_PROVIDER_QUALITY: "anthropic",
        AI_MODEL_QUALITY: "claude-sonnet-4-5",
        AI_PROVIDER_FAST: "google",
        AI_MODEL_FAST: "gemini-3.1-flash-lite",
        ANTHROPIC_API_KEY: "sk-ant-should-never-be-used",
      } as NodeJS.ProcessEnv,
      { suite: "security" }
    );
    expect(cfg.vendor).toBe("google");
    expect(cfg.ledgerProvider).toBe("gemini");
    expect(cfg.modelId).toBe("gemini-3.1-flash-lite");
  });

  it("uses SECURITY_GEMINI_MODEL_QUALITY override for security suite calls", () => {
    const cfg = resolveModelConfig(
      "quality",
      {
        AI_PROVIDER_QUALITY: "anthropic",
        AI_MODEL_QUALITY: "claude-sonnet-4-5",
        SECURITY_GEMINI_MODEL_QUALITY: "gemini-2.5-pro",
      } as NodeJS.ProcessEnv,
      { suite: "security", forceVendor: "google" }
    );
    expect(cfg.vendor).toBe("google");
    expect(cfg.modelId).toBe("gemini-2.5-pro");
  });

  it("resolves deduplicated Gemini key pool in strict priority order without touching Anthropic", () => {
    const keys = resolveGeminiApiKeys(
      {
        SECURITY_GEMINI_API_KEYS: " key-a , key-b , key-a , ",
        SECURITY_GEMINI_API_KEY: "key-c",
        GOOGLE_GENERATIVE_AI_API_KEY: "key-default",
        ANTHROPIC_API_KEY: "sk-ant-ignored",
      } as NodeJS.ProcessEnv,
      { suite: "security" }
    );
    expect(keys).toEqual(["key-a", "key-b", "key-c", "key-default"]);
  });

  it("throws AiConfigError and never calls Anthropic when no Gemini key is configured", async () => {
    const ledger = vi.fn();
    await expect(
      generateStructuredWithLedger({
        organizationId: "org-1",
        projectId: "proj-1",
        endpoint: "security:remediation-coach",
        tier: "quality",
        suite: "security",
        forceVendor: "google",
        system: "Fix security issue.",
        prompt: "Details",
        outputSchema: z.object({ ok: z.boolean() }),
        ledgerWriter: ledger,
        env: {
          AI_PROVIDER_QUALITY: "anthropic",
          ANTHROPIC_API_KEY: "sk-ant-must-not-run",
        } as NodeJS.ProcessEnv,
      })
    ).rejects.toThrow(AiConfigError);

    expect(googleCalls).toHaveLength(0);
    expect(anthropicCalls).toHaveLength(0);
    expect(ledger).not.toHaveBeenCalled();
  });

  it("rotates round-robin across SECURITY_GEMINI_API_KEYS and logs suite='security'", async () => {
    const ledger = vi.fn().mockResolvedValue(undefined);
    const env = {
      AI_PROVIDER_QUALITY: "anthropic",
      ANTHROPIC_API_KEY: "sk-ant-must-not-run",
      SECURITY_GEMINI_API_KEYS: "sec-k1,sec-k2",
    } as NodeJS.ProcessEnv;

    const call = () =>
      generateStructuredWithLedger({
        organizationId: "org-1",
        projectId: "proj-1",
        endpoint: "security:code-triage",
        tier: "quality",
        suite: "security",
        forceVendor: "google",
        system: "Triage.",
        prompt: "Findings",
        outputSchema: z.object({ ok: z.boolean() }),
        ledgerWriter: ledger,
        env,
      });

    const first = await call();
    const second = await call();

    expect(first.provider).toBe("gemini");
    expect(second.provider).toBe("gemini");
    expect(googleCalls.map((c) => c.apiKey)).toEqual(["sec-k1", "sec-k2"]);
    expect(anthropicCalls).toHaveLength(0);
    expect(ledger.mock.calls[0]?.[0]?.provider).toBe("gemini");
    expect(ledger.mock.calls[0]?.[0]?.metadata_json?.suite).toBe("security");
  });

  it("rotates to next Gemini key on 429 and never falls back to Anthropic when all Gemini keys fail", async () => {
    const ledger = vi.fn().mockResolvedValue(undefined);
    const env = {
      AI_PROVIDER_QUALITY: "anthropic",
      ANTHROPIC_API_KEY: "sk-ant-must-not-run",
      SECURITY_GEMINI_API_KEYS: "sec-k1,sec-k2",
    } as NodeJS.ProcessEnv;

    // First key hits 429, second succeeds
    nextGoogleImpl = (apiKey) => {
      if (apiKey === "sec-k1") {
        return new MockLanguageModelV4({
          doGenerate: async () => {
            const err = new Error("429 resource_exhausted");
            (err as { statusCode?: number }).statusCode = 429;
            throw err;
          },
        });
      }
      return makeOkModel();
    };

    const res = await generateStructuredWithLedger({
      organizationId: "org-1",
      projectId: "proj-1",
      endpoint: "security:remediation-coach",
      tier: "quality",
      suite: "security",
      system: "Fix.",
      prompt: "Issue",
      outputSchema: z.object({ ok: z.boolean() }),
      ledgerWriter: ledger,
      env,
    });
    expect(res.provider).toBe("gemini");
    expect(res.fallbackUsed).toBe(true);
    expect(googleCalls.map((c) => c.apiKey)).toEqual(["sec-k1", "sec-k2"]);
    expect(anthropicCalls).toHaveLength(0);

    // All Gemini keys hit 429 -> must throw, NEVER call Anthropic
    googleCalls.length = 0;
    nextGoogleImpl = () =>
      new MockLanguageModelV4({
        doGenerate: async () => {
          const err = new Error("429 quota exceeded");
          (err as { statusCode?: number }).statusCode = 429;
          throw err;
        },
      });

    await expect(
      generateStructuredWithLedger({
        organizationId: "org-1",
        projectId: "proj-1",
        endpoint: "security:remediation-coach",
        tier: "quality",
        suite: "security",
        system: "Fix.",
        prompt: "Issue",
        outputSchema: z.object({ ok: z.boolean() }),
        ledgerWriter: ledger,
        env,
      })
    ).rejects.toThrow(/429/);

    expect(googleCalls).toHaveLength(2);
    expect(anthropicCalls).toHaveLength(0);
  });

  it("executes security-* skills strictly on Google Gemini even when AI_PROVIDER_QUALITY=anthropic", async () => {
    const ledger = vi.fn().mockResolvedValue(undefined);
    const res = await runSecurityRemediationCoach({
      organizationId: "org-1",
      projectId: "proj-1",
      contextData: { ruleId: "missing-csp", url: "https://example.com" },
      ledgerWriter: ledger,
      env: {
        AI_PROVIDER_QUALITY: "anthropic",
        AI_MODEL_QUALITY: "claude-sonnet-4-5",
        ANTHROPIC_API_KEY: "sk-ant-never",
        SECURITY_GEMINI_API_KEY: "sec-gemini-only",
        MOCK_AI_PROVIDER: "true",
      } as NodeJS.ProcessEnv,
    });

    expect(res.provider).toBe("gemini");
    expect(res.output.cweReference).toBe("CWE-693");
    expect(anthropicCalls).toHaveLength(0);
    expect(ledger.mock.calls[0]?.[0]?.metadata_json?.suite).toBe("security");
  });
});
