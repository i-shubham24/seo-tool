export interface TokenRatePerMillion {
  inputUsd: number;
  cacheReadUsd: number;
  cacheWriteUsd?: number;
  outputUsd: number;
}

export interface ModelPricingEntry {
  base: TokenRatePerMillion;
  highContext?: {
    aboveInputTokens: number;
    rates: TokenRatePerMillion;
  };
  /** Optional scheduled price change (ISO UTC timestamp). */
  effectiveChange?: {
    startsAtIso: string;
    base: TokenRatePerMillion;
  };
}

export const MODEL_PRICING_USD_PER_MTOK: Record<string, ModelPricingEntry> = {
  // --- Google Gemini (Developer API / Standard Global Rates, Dec 2026) ---
  "gemini-3.5-flash-lite": {
    base: { inputUsd: 0.3, cacheReadUsd: 0.03, outputUsd: 2.5 },
  },
  "gemini-3.1-flash-lite": {
    base: { inputUsd: 0.25, cacheReadUsd: 0.025, outputUsd: 1.5 },
  },
  "gemini-3.8-flash": {
    base: { inputUsd: 0.75, cacheReadUsd: 0.075, outputUsd: 3.75 },
    effectiveChange: {
      startsAtIso: "2027-01-01T00:00:00.000Z",
      base: { inputUsd: 1.5, cacheReadUsd: 0.15, outputUsd: 7.5 },
    },
  },
  "gemini-3.6-flash": {
    base: { inputUsd: 0.75, cacheReadUsd: 0.075, outputUsd: 3.75 },
    effectiveChange: {
      startsAtIso: "2027-01-01T00:00:00.000Z",
      base: { inputUsd: 1.5, cacheReadUsd: 0.15, outputUsd: 7.5 },
    },
  },
  "gemini-4-hydrogen": {
    base: { inputUsd: 1.5, cacheReadUsd: 0.075, cacheWriteUsd: 1.875, outputUsd: 7.5 },
  },
  "gemini-4-neon": {
    base: { inputUsd: 3.0, cacheReadUsd: 0.15, cacheWriteUsd: 3.75, outputUsd: 15.0 },
  },
  "gemini-4-carbon": {
    base: { inputUsd: 4.0, cacheReadUsd: 0.2, outputUsd: 20.0 },
  },
  "gemini-4-argon": {
    base: { inputUsd: 4.0, cacheReadUsd: 0.2, outputUsd: 20.0 },
  },
  "gemini-3.1-pro-preview": {
    base: { inputUsd: 2.0, cacheReadUsd: 0.2, outputUsd: 12.0 },
    highContext: {
      aboveInputTokens: 200_000,
      rates: { inputUsd: 4.0, cacheReadUsd: 0.4, outputUsd: 18.0 },
    },
  },
  "gemini-2.5-flash-lite": {
    base: { inputUsd: 0.1, cacheReadUsd: 0.01, outputUsd: 0.4 },
  },
  "gemini-2.5-flash": {
    base: { inputUsd: 0.3, cacheReadUsd: 0.03, outputUsd: 2.5 },
  },
  "gemini-2.5-pro": {
    base: { inputUsd: 1.25, cacheReadUsd: 0.125, outputUsd: 10.0 },
    highContext: {
      aboveInputTokens: 200_000,
      rates: { inputUsd: 2.5, cacheReadUsd: 0.25, outputUsd: 15.0 },
    },
  },

  // --- Anthropic Claude (Standard Base + 5m Prompt Caching Rates, Dec 2026) ---
  "claude-haiku-5-5": {
    base: { inputUsd: 0.1, cacheReadUsd: 0.01, cacheWriteUsd: 0.125, outputUsd: 0.5 },
    highContext: {
      aboveInputTokens: 100_000,
      rates: { inputUsd: 0.5, cacheReadUsd: 0.05, cacheWriteUsd: 0.625, outputUsd: 2.5 },
    },
  },
  "claude-sonnet-5-5": {
    base: { inputUsd: 2.0, cacheReadUsd: 0.1, cacheWriteUsd: 2.5, outputUsd: 10.0 },
  },
  "claude-opus-5-5": {
    base: { inputUsd: 4.0, cacheReadUsd: 0.2, cacheWriteUsd: 5.0, outputUsd: 20.0 },
  },
  "claude-fable-5-2": {
    base: { inputUsd: 8.0, cacheReadUsd: 0.2, cacheWriteUsd: 10.0, outputUsd: 40.0 },
  },
  "claude-haiku-4-5": {
    base: { inputUsd: 1.0, cacheReadUsd: 0.1, cacheWriteUsd: 1.25, outputUsd: 5.0 },
  },
  "claude-sonnet-5": {
    base: { inputUsd: 2.0, cacheReadUsd: 0.2, cacheWriteUsd: 2.5, outputUsd: 10.0 },
  },
  "claude-sonnet-4-6": {
    base: { inputUsd: 3.0, cacheReadUsd: 0.3, cacheWriteUsd: 3.75, outputUsd: 15.0 },
  },
  "claude-sonnet-4-5": {
    base: { inputUsd: 3.0, cacheReadUsd: 0.3, cacheWriteUsd: 3.75, outputUsd: 15.0 },
  },
  "claude-opus-4-6": {
    base: { inputUsd: 5.0, cacheReadUsd: 0.5, cacheWriteUsd: 6.25, outputUsd: 25.0 },
  },
  "claude-opus-4-5": {
    base: { inputUsd: 5.0, cacheReadUsd: 0.5, cacheWriteUsd: 6.25, outputUsd: 25.0 },
  },
};

const FALLBACK_CONSERVATIVE_RATES: TokenRatePerMillion = {
  inputUsd: 4.0,
  cacheReadUsd: 0.4,
  cacheWriteUsd: 5.0,
  outputUsd: 20.0,
};

export interface NormalizedTokenUsage {
  inputTokens: number;
  noCacheInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export interface CostCalculationResult {
  estimatedCostMicroUsd: number;
  pricingFallbackUsed: boolean;
  appliedRates: TokenRatePerMillion;
}

function resolveRates(
  modelId: string,
  totalInputTokens: number,
  now: Date
): { rates: TokenRatePerMillion; pricingFallbackUsed: boolean } {
  const exact = MODEL_PRICING_USD_PER_MTOK[modelId];
  const matchedKey = exact
    ? modelId
    : Object.keys(MODEL_PRICING_USD_PER_MTOK)
        .sort((a, b) => b.length - a.length)
        .find((key) => modelId.startsWith(`${key}-`));

  const entry = matchedKey ? MODEL_PRICING_USD_PER_MTOK[matchedKey] : undefined;
  if (!entry) {
    return { rates: FALLBACK_CONSERVATIVE_RATES, pricingFallbackUsed: true };
  }

  if (entry.highContext && totalInputTokens > entry.highContext.aboveInputTokens) {
    return { rates: entry.highContext.rates, pricingFallbackUsed: false };
  }

  if (
    entry.effectiveChange &&
    now.getTime() >= Date.parse(entry.effectiveChange.startsAtIso)
  ) {
    return { rates: entry.effectiveChange.base, pricingFallbackUsed: false };
  }

  return { rates: entry.base, pricingFallbackUsed: false };
}

/**
 * Calculates exact integer micro-USD (1 USD = 1,000,000 micro-USD).
 * Note: Per-1M USD rate numerically equals micro-USD per single token.
 */
export function estimateLlmCostMicroUsd(
  modelId: string,
  usage: NormalizedTokenUsage,
  now: Date = new Date()
): CostCalculationResult {
  const { rates, pricingFallbackUsed } = resolveRates(
    modelId,
    usage.inputTokens,
    now
  );

  const hasBreakdown =
    usage.noCacheInputTokens > 0 ||
    usage.cacheReadTokens > 0 ||
    usage.cacheWriteTokens > 0;

  const billableInput = hasBreakdown
    ? usage.noCacheInputTokens
    : usage.inputTokens;

  const cacheWriteRate = rates.cacheWriteUsd ?? rates.inputUsd;

  const totalMicroUsd =
    billableInput * rates.inputUsd +
    usage.cacheReadTokens * rates.cacheReadUsd +
    usage.cacheWriteTokens * cacheWriteRate +
    usage.outputTokens * rates.outputUsd;

  return {
    estimatedCostMicroUsd: Math.max(0, Math.round(totalMicroUsd)),
    pricingFallbackUsed,
    appliedRates: rates,
  };
}
