import { formatMetricValue } from './formatters';
import type { DatasetProfile } from './types';

export type TemplateId = 'general' | 'educational' | 'sales' | 'inventory' | 'marketing';

export interface DashboardTemplateDef {
  id: TemplateId;
  label: string;
  tier: 'free' | 'student' | 'business';
  description: string;
}

export const DASHBOARD_TEMPLATES: DashboardTemplateDef[] = [
  {
    id: 'general',
    label: 'General EDA',
    tier: 'free',
    description: 'Standard overview, distributions, and quality score.',
  },
  {
    id: 'educational',
    label: 'Academic / Lab Study',
    tier: 'student',
    description: 'Emphasizes summary stats, outliers, and correlation strength.',
  },
  {
    id: 'sales',
    label: 'Sales & Revenue',
    tier: 'business',
    description: 'Highlights revenue, margin, top segments, and linear forecast.',
  },
  {
    id: 'inventory',
    label: 'Inventory & Stock',
    tier: 'business',
    description: 'Focuses on unit counts, SKU spread, and low-stock anomalies.',
  },
  {
    id: 'marketing',
    label: 'Marketing & Funnel',
    tier: 'business',
    description: 'Tracks ad spend, conversion metrics, and channel efficiency.',
  },
];

export interface TemplateKpi {
  label: string;
  value: string;
  sub: string;
}

export function buildTemplateKpis(template: TemplateId, profile: DatasetProfile): TemplateKpi[] {
  const findCol = (pattern: RegExp) =>
    profile.columns.find((c) => c.numeric && pattern.test(c.name)) ??
    profile.columns.find((c) => c.numeric);

  if (template === 'educational') {
    const num = profile.columns.find((c) => c.numeric);
    const topCorr = profile.correlations[0];
    return [
      {
        label: 'Sample Size (n)',
        value: profile.rowCount.toLocaleString(),
        sub: `${profile.quality.completenessScore}% complete cells`,
      },
      {
        label: num ? `${num.name} Mean / SD` : 'Numeric Features',
        value: num?.numeric
          ? `${formatMetricValue(num.numeric.mean, num)} ± ${formatMetricValue(num.numeric.stdDev, num)}`
          : String(profile.numericColumns.length),
        sub: num?.numeric ? `Median ${formatMetricValue(num.numeric.median, num)}` : 'Numeric columns',
      },
      {
        label: 'Strongest Correlation',
        value: topCorr ? `r = ${topCorr.r.toFixed(2)}` : '—',
        sub: topCorr ? `${topCorr.colA} × ${topCorr.colB}` : 'Need 2+ numeric cols',
      },
      {
        label: 'Outliers (IQR / Z)',
        value: String(profile.columns.reduce((s, c) => s + (c.numeric?.outliers.length ?? 0), 0)),
        sub: 'Across profiled numeric fields',
      },
    ];
  }

  if (template === 'sales') {
    const rev = findCol(/revenue|sales|mrr|amount|total|gmv/i);
    const profit = findCol(/profit|margin|net|ebitda/i);
    const units = findCol(/units|qty|quantity|orders|accounts/i);
    const marginPct =
      rev?.numeric && profit?.numeric && rev.numeric.sum > 0 && rev.name !== profit.name
        ? `${((profit.numeric.sum / rev.numeric.sum) * 100).toFixed(1)}%`
        : '—';
    return [
      {
        label: rev ? `Total ${rev.name}` : 'Primary Metric',
        value: rev?.numeric ? formatMetricValue(rev.numeric.sum, rev) : '—',
        sub: rev?.numeric ? `Avg ${formatMetricValue(rev.numeric.mean, rev)} per row` : 'No numeric col',
      },
      {
        label: profit && profit.name !== rev?.name ? `Total ${profit.name}` : 'Estimated Margin',
        value: profit?.numeric && profit.name !== rev?.name ? formatMetricValue(profit.numeric.sum, profit) : marginPct,
        sub: marginPct !== '—' ? `Margin ratio ${marginPct}` : 'Profitability signal',
      },
      {
        label: units ? `Total ${units.name}` : 'Transactions',
        value: units?.numeric ? formatMetricValue(units.numeric.sum, units) : profile.rowCount.toLocaleString(),
        sub: `${profile.rowCount.toLocaleString()} records`,
      },
      {
        label: 'Period Trend',
        value: profile.timeSeries?.changePct !== null && profile.timeSeries
          ? `${profile.timeSeries.changePct >= 0 ? '+' : ''}${profile.timeSeries.changePct.toFixed(1)}%`
          : '—',
        sub: profile.timeSeries ? `Peak ${profile.timeSeries.peak.label}` : 'No date series',
      },
    ];
  }

  if (template === 'inventory') {
    const stock = findCol(/stock|qty|quantity|units|inventory|on_hand/i);
    const price = findCol(/cost|price|unit_price|value/i);
    const lowStock = stock?.numeric ? stock.numeric.min : 0;
    return [
      {
        label: stock ? `Total ${stock.name}` : 'Stock Metric',
        value: stock?.numeric ? formatMetricValue(stock.numeric.sum, stock) : '—',
        sub: stock?.numeric ? `Median ${formatMetricValue(stock.numeric.median, stock)}` : 'No stock column',
      },
      {
        label: 'Lowest Stock Observed',
        value: stock?.numeric ? formatMetricValue(lowStock, stock) : '—',
        sub: stock?.numeric ? `Max ${formatMetricValue(stock.numeric.max, stock)}` : 'Range check',
      },
      {
        label: price ? `Avg ${price.name}` : 'Unit Value',
        value: price?.numeric ? formatMetricValue(price.numeric.mean, price) : '—',
        sub: 'Across active SKUs/rows',
      },
      {
        label: 'Data Hygiene',
        value: `${profile.quality.completenessScore}%`,
        sub: `${profile.quality.duplicateRowCount} duplicate rows`,
      },
    ];
  }

  if (template === 'marketing') {
    const spend = findCol(/spend|cost|budget|ad_spend|cpc/i);
    const outcome = findCol(/revenue|mrr|conversions|clicks|leads|nps/i);
    const roas =
      spend?.numeric && outcome?.numeric && spend.numeric.sum > 0 && spend.name !== outcome.name
        ? `${(outcome.numeric.sum / spend.numeric.sum).toFixed(2)}×`
        : '—';
    return [
      {
        label: spend ? `Total ${spend.name}` : 'Campaign Spend',
        value: spend?.numeric ? formatMetricValue(spend.numeric.sum, spend) : '—',
        sub: spend?.numeric ? `Avg ${formatMetricValue(spend.numeric.mean, spend)}` : 'Spend metric',
      },
      {
        label: outcome ? `Total ${outcome.name}` : 'Outcome Metric',
        value: outcome?.numeric ? formatMetricValue(outcome.numeric.sum, outcome) : '—',
        sub: outcome?.numeric ? `Median ${formatMetricValue(outcome.numeric.median, outcome)}` : 'Outcome metric',
      },
      {
        label: 'Efficiency Ratio',
        value: roas,
        sub: spend && outcome ? `${outcome.name} / ${spend.name}` : 'Need spend + outcome cols',
      },
      {
        label: 'Channels / Segments',
        value: String(profile.categoricalColumns.length),
        sub: profile.categoricalColumns.slice(0, 2).join(', ') || 'No segments',
      },
    ];
  }

  return [];
}
