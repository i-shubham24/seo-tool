/**
 * Mock DataForSEO envelopes for the competitor/backlink intel endpoints (spec 15).
 * Used only when MOCK_PAID_PROVIDERS=true (tests and local demos). Shapes follow the
 * DataForSEO v3 docs; domains are fictional.
 */
function envelope(result: unknown[], cost = 0.012) {
  return {
    status_code: 20000,
    status_message: 'Ok.',
    cost,
    tasks: [{ id: 'mock-intel-task', status_code: 20000, status_message: 'Ok.', cost, result }],
  };
}

const organic = (etv: number, count: number, p1: number, p23: number, p410: number) => ({
  pos_1: p1,
  pos_2_3: p23,
  pos_4_10: p410,
  pos_11_20: Math.round(count * 0.2),
  etv,
  count,
  estimated_paid_traffic_cost: etv * 1.4,
  is_new: 3,
  is_up: 5,
  is_down: 2,
  is_lost: 1,
});

export const INTEL_FIXTURES = {
  competitorsDomain: envelope([
    {
      se_type: 'google',
      target: 'client.example',
      total_count: 2,
      items_count: 2,
      items: [
        { domain: 'client.example', avg_position: 8, intersections: 120, full_domain_metrics: { organic: organic(900, 120, 5, 10, 30) } },
        { domain: 'rival-one.example', avg_position: 6.4, intersections: 64, full_domain_metrics: { organic: organic(5400, 820, 40, 60, 150) } },
        { domain: 'rival-two.example', avg_position: 11.2, intersections: 31, full_domain_metrics: { organic: organic(2100, 410, 12, 30, 80) } },
      ],
    },
  ], 0.0144),
  domainRankOverview: envelope([
    {
      se_type: 'google',
      target: 'client.example',
      total_count: 1,
      items_count: 1,
      items: [{ se_type: 'google', location_code: 2036, language_code: 'en', metrics: { organic: organic(1250, 180, 6, 14, 41), paid: null } }],
    },
  ], 0.01212),
  historicalRankOverview: envelope([
    {
      se_type: 'google',
      target: 'client.example',
      total_count: 3,
      items_count: 3,
      items: [
        { se_type: 'google', year: 2026, month: 10, metrics: { organic: organic(900, 150, 4, 10, 30) } },
        { se_type: 'google', year: 2026, month: 11, metrics: { organic: organic(1100, 165, 5, 12, 35) } },
        { se_type: 'google', year: 2026, month: 12, metrics: { organic: organic(1250, 180, 6, 14, 41) } },
      ],
    },
  ], 0.1236),
  relevantPages: envelope([
    {
      se_type: 'google',
      target: 'rival-one.example',
      total_count: 2,
      items_count: 2,
      items: [
        { se_type: 'google', page_address: 'https://rival-one.example/truck-parts', metrics: { organic: organic(2100, 140, 9, 12, 20) } },
        { se_type: 'google', page_address: 'https://rival-one.example/', metrics: { organic: organic(1300, 90, 6, 8, 15) } },
      ],
    },
  ], 0.01224),
  keywordIntersectionShared: envelope([
    {
      se_type: 'google',
      target1: 'client.example',
      target2: 'rival-one.example',
      total_count: 2,
      items_count: 2,
      items: [
        {
          keyword_data: { keyword: 'truck parts melbourne', keyword_info: { search_volume: 880, cpc: 2.1 }, keyword_properties: { keyword_difficulty: 34 }, search_intent_info: { main_intent: 'commercial' } },
          first_domain_serp_element: { type: 'organic', rank_group: 12, url: 'https://client.example/parts' },
          second_domain_serp_element: { type: 'organic', rank_group: 3, url: 'https://rival-one.example/truck-parts' },
        },
        {
          keyword_data: { keyword: 'trailer lights', keyword_info: { search_volume: 390, cpc: 1.2 }, keyword_properties: { keyword_difficulty: 22 }, search_intent_info: { main_intent: 'transactional' } },
          first_domain_serp_element: { type: 'organic', rank_group: 2, url: 'https://client.example/lights' },
          second_domain_serp_element: { type: 'organic', rank_group: 7, url: 'https://rival-one.example/lights' },
        },
      ],
    },
  ], 0.01224),
  keywordIntersectionMissing: envelope([
    {
      se_type: 'google',
      target1: 'rival-one.example',
      target2: 'client.example',
      total_count: 1,
      items_count: 1,
      items: [
        {
          keyword_data: { keyword: 'heavy duty brake pads', keyword_info: { search_volume: 1300, cpc: 1.8 }, keyword_properties: { keyword_difficulty: 41 }, search_intent_info: { main_intent: 'commercial' } },
          first_domain_serp_element: { type: 'organic', rank_group: 4, url: 'https://rival-one.example/brakes' },
        },
      ],
    },
  ], 0.01212),
  backlinkSummary: envelope([
    {
      target: 'client.example',
      first_seen: '2019-03-01 00:00:00 +00:00',
      lost_date: null,
      rank: 31,
      backlinks: 1840,
      backlinks_spam_score: 6,
      crawled_pages: 210,
      info: { target_spam_score: 4 },
      broken_backlinks: 22,
      broken_pages: 5,
      referring_domains: 164,
      referring_domains_nofollow: 41,
      referring_main_domains: 150,
      referring_ips: 140,
      referring_subnets: 120,
      referring_pages: 1200,
      referring_links_tld: { com: 90, 'com.au': 50, net: 10 },
      referring_links_types: { anchor: 1500, image: 300, redirect: 40 },
      referring_links_attributes: { nofollow: 400 },
      referring_links_countries: { AU: 80, US: 50, '': 10 },
      referring_links_platform_types: { blogs: 40, cms: 70, ecommerce: 20 },
    },
  ], 0.024036),
  backlinkHistory: envelope([
    {
      target: 'client.example',
      date_from: '2026-01-01',
      date_to: '2026-12-24',
      items_count: 3,
      items: [
        { type: 'backlinks_history', date: '2026-10-01 00:00:00 +00:00', rank: 28, backlinks: 1700, new_backlinks: 60, lost_backlinks: 20, new_referring_domains: 8, lost_referring_domains: 3, referring_domains: 150 },
        { type: 'backlinks_history', date: '2026-11-01 00:00:00 +00:00', rank: 30, backlinks: 1790, new_backlinks: 110, lost_backlinks: 20, new_referring_domains: 10, lost_referring_domains: 2, referring_domains: 158 },
        { type: 'backlinks_history', date: '2026-12-01 00:00:00 +00:00', rank: 31, backlinks: 1840, new_backlinks: 70, lost_backlinks: 20, new_referring_domains: 9, lost_referring_domains: 3, referring_domains: 164 },
      ],
    },
  ], 0.024108),
  referringDomains: envelope([
    {
      target: 'client.example',
      total_count: 164,
      items_count: 2,
      items: [
        { type: 'backlinks_referring_domain', domain: 'trucknews.example', rank: 54, backlinks: 12, first_seen: '2024-05-02 10:00:00 +00:00', lost_date: null, backlinks_spam_score: 2, referring_pages: 6, referring_pages_nofollow: 0 },
        { type: 'backlinks_referring_domain', domain: 'directory.example', rank: 22, backlinks: 3, first_seen: '2025-08-11 10:00:00 +00:00', lost_date: null, backlinks_spam_score: 30, referring_pages: 3, referring_pages_nofollow: 3 },
      ],
    },
  ], 0.024072),
  referringDomainsLost: envelope([
    {
      target: 'client.example',
      total_count: 1,
      items_count: 1,
      items: [
        { type: 'backlinks_referring_domain', domain: 'oldblog.example', rank: 18, backlinks: 2, first_seen: '2023-01-02 10:00:00 +00:00', lost_date: '2026-11-20 10:00:00 +00:00', backlinks_spam_score: 5, referring_pages: 2, referring_pages_nofollow: 0 },
      ],
    },
  ], 0.024036),
  newBacklinks: envelope([
    {
      target: 'client.example',
      mode: 'one_per_domain',
      total_count: 1,
      items_count: 1,
      items: [
        { type: 'backlink', domain_from: 'fleetblog.example', url_from: 'https://fleetblog.example/best-suppliers', url_to: 'https://client.example/', anchor: 'Client Truck Parts', dofollow: true, domain_from_rank: 37, page_from_rank: 12, first_seen: '2026-12-10 08:00:00 +00:00', last_seen: '2026-12-20 08:00:00 +00:00', is_new: true, is_lost: false, item_type: 'anchor', backlink_spam_score: 3 },
      ],
    },
  ], 0.024036),
  anchors: envelope([
    {
      target: 'client.example',
      total_count: 2,
      items_count: 2,
      items: [
        { type: 'backlinks_anchor', anchor: 'Client Truck Parts', rank: 30, backlinks: 400, first_seen: '2019-04-01 00:00:00 +00:00', referring_domains: 60, referring_domains_nofollow: 10 },
        { type: 'backlinks_anchor', anchor: 'https://client.example', rank: 20, backlinks: 150, first_seen: '2020-04-01 00:00:00 +00:00', referring_domains: 35, referring_domains_nofollow: 20 },
      ],
    },
  ], 0.024072),
  topLinkedPages: envelope([
    {
      target: 'client.example',
      total_count: 1,
      items_count: 1,
      items: [
        { type: 'backlinks_page_summary', url: 'https://client.example/', rank: 40, backlinks: 900, referring_domains: 110, broken_backlinks: 2, first_seen: '2019-03-01 00:00:00 +00:00' },
      ],
    },
  ], 0.024036),
  backlinkIntersection: envelope([
    {
      targets: { '1': 'rival-one.example' },
      total_count: 2,
      items_count: 2,
      items: [
        { domain_intersection: { '1': { type: 'backlinks_domain_intersection', target: 'industrymag.example', rank: 61, backlinks: 4, backlinks_spam_score: 1 } }, summary: { intersections_count: 1 } },
        { domain_intersection: { '1': { type: 'backlinks_domain_intersection', target: 'supplierlist.example', rank: 33, backlinks: 2, backlinks_spam_score: 12 } }, summary: { intersections_count: 1 } },
      ],
    },
  ], 0.024072),
} as const;
