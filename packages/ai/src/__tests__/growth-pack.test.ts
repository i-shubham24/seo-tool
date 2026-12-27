import { describe, expect, it, vi } from "vitest";
import {
  loadSkill,
  runInternalLinkOptimizer,
  runProgrammaticSeoBlueprint,
  runSchemaJsonLdArchitect,
} from "../skills.js";

describe("Phase 2E Agency Growth Skills Pack", () => {
  it("runs schema-jsonld-architect, internal-link-optimizer, and programmatic-seo-blueprint in mock mode", async () => {
    const ledgerWrite = vi.fn(async () => {});
    const env = { ...process.env, MOCK_AI_PROVIDER: "true" };

    const schemaSkill = await loadSkill("schema-jsonld-architect");
    const linkSkill = await loadSkill("internal-link-optimizer");
    const progSkill = await loadSkill("programmatic-seo-blueprint");

    expect(schemaSkill.frontmatter.tier).toBe("fast");
    expect(linkSkill.frontmatter.tier).toBe("fast");
    expect(progSkill.frontmatter.tier).toBe("quality");

    const sRes = await runSchemaJsonLdArchitect({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: { domain: "acmedental.example.com", topic: "Dental Implants" },
      ledgerWriter: ledgerWrite,
      env,
    });
    expect(sRes.output.jsonLdSnippets.length).toBeGreaterThanOrEqual(1);

    const lRes = await runInternalLinkOptimizer({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: { domain: "acmedental.example.com", topPages: ["/"] },
      ledgerWriter: ledgerWrite,
      env,
    });
    expect(lRes.output.linkRecommendations.length).toBeGreaterThanOrEqual(1);

    const pRes = await runProgrammaticSeoBlueprint({
      organizationId: "org-a",
      projectId: "proj-a1",
      userId: "user-analyst",
      contextData: { domain: "acmedental.example.com", patternSeed: "dental care by city" },
      ledgerWriter: ledgerWrite,
      env,
    });
    expect(pRes.output.samplePages.length).toBeGreaterThanOrEqual(1);
    expect(ledgerWrite).toHaveBeenCalledTimes(3);
  });
});
