import { describe, expect, it } from 'vitest';
import {
  extractCompetitorHostsFromSerp,
  onboardProjectSchema,
} from '@/lib/onboard-helpers';

describe('M12 Zero-Touch Client Onboarding helpers', () => {
  it('validates onboarding payload defaults cleanly', () => {
    const parsed = onboardProjectSchema.parse({
      name: 'Aurex Truck Parts',
      domain: 'https://www.aurextruckparts.com.au',
    });
    expect(parsed.targetCountry).toBe('AU');
    expect(parsed.targetLanguage).toBe('en');
    expect(parsed.discoverCompetitors).toBe(true);
    expect(parsed.runAudit).toBe(true);
    expect(parsed.runLighthouse).toBe(true);
  });

  it('extracts unique competitor hosts while excluding directories and client domain', () => {
    const hosts = extractCompetitorHostsFromSerp(
      [
        'https://www.aurextruckparts.com.au/parts',
        'https://www.facebook.com/aurex',
        'https://au.linkedin.com/company/maxiparts',
        'https://www.maxiparts.com.au/catalogue',
        'https://www.multispares.com.au/',
        'https://www.maxiparts.com.au/locations',
        'https://www.truckline.com.au/',
      ],
      'aurextruckparts.com.au',
      5
    );
    expect(hosts).toEqual([
      'maxiparts.com.au',
      'multispares.com.au',
      'truckline.com.au',
    ]);
  });
});
