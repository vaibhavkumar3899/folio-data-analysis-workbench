import { parseRawText } from './parser';
import type { ParsedDataset } from './types';

const RETAIL_CSV = `Order Date,Region,Category,Product,Channel,Units,Unit Price,Discount,Revenue,Profit
2025-01-04,Northeast,Furniture,Walnut Standing Desk,Direct,3,$640.00,0%,$1920.00,$518.40
2025-01-09,West,Technology,Studio Display 27,Partner,2,$1190.00,5%,$2261.00,$497.42
2025-01-15,Midwest,Office Supplies,Archival Paper Ream,Online,18,$24.00,0%,$432.00,$151.20
2025-01-22,Northeast,Technology,Mechanical Keyboard,Online,11,$165.00,10%,$1633.50,$490.05
2025-02-03,South,Furniture,Ergonomic Task Chair,Direct,5,$420.00,0%,$2100.00,$567.00
2025-02-11,West,Technology,Noise-Canceling Headset,Online,8,$290.00,5%,$2204.00,$617.12
2025-02-18,Midwest,Furniture,Drafting Stool,Partner,6,$210.00,15%,$1071.00,$171.36
2025-02-25,Northeast,Office Supplies,Brass Desk Lamp,Online,9,$115.00,0%,$1035.00,$362.25
2025-03-04,West,Technology,Thunderbolt Dock,Direct,7,$260.00,0%,$1820.00,$600.60
2025-03-12,South,Office Supplies,Leather Folio Notebook,Online,22,$48.00,0%,$1056.00,$401.28
2025-03-19,Northeast,Technology,Studio Display 27,Direct,4,$1190.00,0%,$4760.00,$1285.20
2025-03-27,Midwest,Furniture,Acoustic Felt Panel,Partner,14,$95.00,10%,$1197.00,$287.28
2025-04-05,West,Furniture,Walnut Standing Desk,Direct,5,$640.00,5%,$3040.00,$790.40
2025-04-14,Northeast,Technology,Mechanical Keyboard,Online,14,$165.00,0%,$2310.00,$785.40
2025-04-21,South,Technology,Thunderbolt Dock,Partner,4,$260.00,10%,$936.00,$234.00
2025-04-28,West,Office Supplies,Archival Paper Ream,Online,30,$24.00,0%,$720.00,$252.00
2025-05-06,Northeast,Furniture,Ergonomic Task Chair,Direct,6,$420.00,0%,$2520.00,$680.40
2025-05-15,West,Technology,Studio Display 27,Direct,9,$1190.00,0%,$10710.00,$2891.70
2025-05-22,Midwest,Office Supplies,Brass Desk Lamp,Online,12,$115.00,5%,$1311.00,$419.52
2025-05-29,South,Furniture,Drafting Stool,Partner,4,$210.00,20%,$672.00,$67.20
2025-06-07,Northeast,Technology,Noise-Canceling Headset,Online,10,$290.00,0%,$2900.00,$870.00
2025-06-16,West,Furniture,Walnut Standing Desk,Direct,7,$640.00,0%,$4480.00,$1209.60
2025-06-24,Midwest,Technology,Mechanical Keyboard,Online,16,$165.00,5%,$2508.00,$752.40
2025-07-03,Northeast,Office Supplies,Leather Folio Notebook,Direct,28,$48.00,0%,$1344.00,$510.72
2025-07-12,West,Technology,Thunderbolt Dock,Online,11,$260.00,0%,$2860.00,$943.80
2025-07-20,South,Furniture,Ergonomic Task Chair,Partner,3,$420.00,15%,$1071.00,$160.65
2025-07-28,Northeast,Technology,Studio Display 27,Direct,5,$1190.00,0%,$5950.00,$1606.50
2025-08-05,West,Office Supplies,Brass Desk Lamp,Online,15,$115.00,0%,$1725.00,$603.75
2025-08-14,Midwest,Furniture,Walnut Standing Desk,Direct,4,$640.00,10%,$2304.00,$506.88
2025-08-23,Northeast,Technology,Noise-Canceling Headset,Online,13,$290.00,0%,$3770.00,$1131.00
2025-09-02,West,Technology,Studio Display 27,Direct,6,$1190.00,0%,$7140.00,$1927.80
2025-09-11,South,Office Supplies,Archival Paper Ream,Online,24,$24.00,0%,$576.00,$201.60
2025-09-19,Northeast,Furniture,Ergonomic Task Chair,Direct,8,$420.00,0%,$3360.00,$907.20
2025-09-27,Midwest,Technology,Thunderbolt Dock,Partner,9,$260.00,5%,$2223.00,$644.67
2025-10-06,West,Technology,Mechanical Keyboard,Online,19,$165.00,0%,$3135.00,$1065.90
2025-10-15,Northeast,Furniture,Walnut Standing Desk,Direct,6,$640.00,0%,$3840.00,$1036.80`;

const SAAS_JSON = JSON.stringify([
  { Month: '2025-01-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 48, MRR: 72400, Ad_Spend: 18200, Churn_Rate: '1.4%', NPS: 58 },
  { Month: '2025-02-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 51, MRR: 77100, Ad_Spend: 19400, Churn_Rate: '1.2%', NPS: 60 },
  { Month: '2025-03-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 55, MRR: 84200, Ad_Spend: 21500, Churn_Rate: '1.1%', NPS: 61 },
  { Month: '2025-04-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 58, MRR: 89600, Ad_Spend: 22900, Churn_Rate: '1.3%', NPS: 59 },
  { Month: '2025-05-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 63, MRR: 98100, Ad_Spend: 24800, Churn_Rate: '1.0%', NPS: 63 },
  { Month: '2025-06-01', Segment: 'Enterprise', Plan: 'Annual', Active_Accounts: 67, MRR: 105400, Ad_Spend: 26100, Churn_Rate: '0.9%', NPS: 64 },
  { Month: '2025-01-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 140, MRR: 39200, Ad_Spend: 14100, Churn_Rate: '3.2%', NPS: 47 },
  { Month: '2025-02-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 148, MRR: 41800, Ad_Spend: 15000, Churn_Rate: '3.0%', NPS: 49 },
  { Month: '2025-03-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 156, MRR: 44100, Ad_Spend: 16200, Churn_Rate: '2.9%', NPS: 50 },
  { Month: '2025-04-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 164, MRR: 46500, Ad_Spend: 17100, Churn_Rate: '2.7%', NPS: 51 },
  { Month: '2025-05-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 171, MRR: 48900, Ad_Spend: 17900, Churn_Rate: '2.8%', NPS: 52 },
  { Month: '2025-06-01', Segment: 'Mid-Market', Plan: 'Monthly', Active_Accounts: 182, MRR: 52400, Ad_Spend: 19300, Churn_Rate: '2.5%', NPS: 54 },
  { Month: '2025-01-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 410, MRR: 18450, Ad_Spend: 9800, Churn_Rate: '5.8%', NPS: 39 },
  { Month: '2025-02-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 425, MRR: 19125, Ad_Spend: 10200, Churn_Rate: '5.5%', NPS: 41 },
  { Month: '2025-03-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 438, MRR: 19710, Ad_Spend: 10900, Churn_Rate: '5.4%', NPS: 40 },
  { Month: '2025-04-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 452, MRR: 20340, Ad_Spend: 11400, Churn_Rate: '5.1%', NPS: 42 },
  { Month: '2025-05-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 470, MRR: 21150, Ad_Spend: 12000, Churn_Rate: '4.9%', NPS: 43 },
  { Month: '2025-06-01', Segment: 'Self-Serve', Plan: 'Monthly', Active_Accounts: 492, MRR: 22140, Ad_Spend: 12800, Churn_Rate: '4.7%', NPS: 45 },
]);

export interface SampleDatasetEntry {
  id: string;
  label: string;
  description: string;
  badge: string;
  load: () => ParsedDataset;
}

export const SAMPLE_DATASETS: SampleDatasetEntry[] = [
  {
    id: 'retail-orders',
    label: 'Workspace Equipment Orders',
    description: '36 B2B & online orders across 4 US regions with pricing, discounts, and margin.',
    badge: 'CSV · 36 rows',
    load: () => {
      const ds = parseRawText(RETAIL_CSV, 'workspace_orders_2025.csv');
      ds.fileKind = 'sample';
      return ds;
    },
  },
  {
    id: 'saas-metrics',
    label: 'Subscription Revenue Ledger',
    description: 'Monthly recurring revenue, ad spend, churn, and NPS across customer tiers.',
    badge: 'JSON · 18 rows',
    load: () => {
      const ds = parseRawText(SAAS_JSON, 'saas_cohort_metrics.json');
      ds.fileKind = 'sample';
      return ds;
    },
  },
];
