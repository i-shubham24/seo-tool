import { describe, expect, it } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import {
  loadSkill,
  runContentGraderEeat,
  runCtrTitleMetaOptimizer,
} from '../src/skills.js';

function createMockJsonModel(payload: unknown) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: 'text', text: JSON.stringify(payload) }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 120, noCache: 120, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 90, text: 90, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

describe('M8 AI SEO Suggestion Skills', () => {
  it('loads and executes ctr-title-meta-optimizer with strict Zod validation', async () => {
    const skill = await loadSkill('ctr-title-meta-optimizer');
    expect(skill.frontmatter.tier).toBe('fast');

    const res = await runCtrTitleMetaOptimizer({
      organizationId: 'org-test',
      projectId: 'proj-test',
      contextData: {
        url: 'https://www.aurextruckparts.com.au/shop/tail-lifts',
        targetQuery: 'truck tail lifts melbourne',
        impressions: 340,
        ctrPct: 0.3,
      },
      ledgerWriter: async () => {},
      modelOverride: createMockJsonModel({
        diagnosis: 'Current title lacks local Australia/Melbourne intent and spec clarity.',
        variants: [
          {
            title: 'Truck Tail Lifts Melbourne | Heavy Duty OEM | Aurex',
            metaDescription:
              'Shop heavy-duty truck tail lifts and OEM spares in Melbourne. Fast dispatch Australia-wide from Aurex Truck Parts.',
            angle: 'Direct Local Intent',
            rationale: 'Front-loads primary query and highlights Melbourne stock.',
          },
          {
            title: 'Heavy-Duty Truck Tail Lifts & Parts — Same-Day Dispatch',
            metaDescription:
              'Upgrade or repair commercial tail lifts with OEM-grade components. Explore specs, kits, and fleet pricing online.',
            angle: 'Benefit & Speed',
            rationale: 'Appeals to fleet managers minimizing truck downtime.',
          },
          {
            title: 'Commercial Truck Tail Lifts Built for Australian Fleets',
            metaDescription:
              'Compare hydraulic and cantilever truck tail lifts engineered for Australian roads. Request a fleet quote today.',
            angle: 'Buyer Proof',
            rationale: 'Targets high-intent commercial buyers comparing models.',
          },
        ],
      }),
    });

    expect(res.output.variants).toHaveLength(3);
    expect(res.output.variants[0]?.title.length).toBeLessThanOrEqual(65);
  });

  it('loads and executes content-grader-eeat with strict Zod validation', async () => {
    const skill = await loadSkill('content-grader-eeat');
    expect(skill.frontmatter.tier).toBe('quality');

    const res = await runContentGraderEeat({
      organizationId: 'org-test',
      projectId: 'proj-test',
      contextData: {
        targetUrl: 'https://www.aurextruckparts.com.au/shop/tail-lifts',
        targetKeyword: 'truck tail lifts',
      },
      ledgerWriter: async () => {},
      modelOverride: createMockJsonModel({
        overallScore: 68,
        wordCountGap: 420,
        missingH2Subtopics: ['Load Capacity & Sizing Guide', 'Installation & Warranty'],
        missingEntities: ['Tail lift (Q43193)', 'Hydraulic cylinder'],
        eeatChecklist: [
          { signal: 'Product JSON-LD', present: true, fix: 'Verify Offer priceCurrency AUD.' },
          { signal: 'ABN & Local Contact', present: true, fix: 'Keep visible in footer.' },
          { signal: 'Spec Comparison Table', present: false, fix: 'Add capacity vs weight chart.' },
        ],
        prioritizedEdits: [
          'Add a load-capacity comparison table above the fold.',
          'Include FAQPage schema answering common tail-lift maintenance questions.',
        ],
      }),
    });

    expect(res.output.overallScore).toBe(68);
    expect(res.output.eeatChecklist.length).toBeGreaterThanOrEqual(3);
  });
});
