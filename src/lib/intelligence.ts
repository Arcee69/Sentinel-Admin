import type { IntelligenceSummary, WardInfluencer } from "../services/intelligence";
import { humanize } from "./format";

/** Sample sizes arrive as numbers or numeric strings depending on the list. */
const num = (v: number | string | null | undefined) => Number(v) || 0;

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);

/**
 * How much a row counts towards a share: its declared sample size, or its
 * record count when it has none. Signals matched in agents' reports carry no
 * sample size, so weighting by sample alone would leave them out entirely.
 */
const weightOf = (row: { declared_sample_size?: number | string | null; observation_count?: number }) =>
  num(row.declared_sample_size) || num(row.observation_count);

export interface SentimentMix {
  positive: number;
  /** Neutral and mixed records together. */
  neutral: number;
  negative: number;
  /** 0–100 net score: 50 is balanced, above leans positive. */
  net: number;
  /** Weight behind the percentages (respondents, or records without a sample). */
  total: number;
}

/** Sentiment shares across every channel, weighted as `weightOf` describes. */
export function sentimentMix(summary: IntelligenceSummary | undefined): SentimentMix | null {
  const rows = summary?.breakdown ?? [];
  let positive = 0;
  let negative = 0;
  let neutral = 0;
  for (const r of rows) {
    const n = weightOf(r);
    if (r.sentiment === "positive") positive += n;
    else if (r.sentiment === "negative") negative += n;
    else neutral += n;
  }
  const total = positive + negative + neutral;
  if (!total) return null;
  const pos = pct(positive, total);
  const neg = pct(negative, total);
  return {
    positive: pos,
    negative: neg,
    neutral: Math.max(0, 100 - pos - neg),
    net: Math.round((pos - neg + 100) / 2),
    total,
  };
}

function shares(items: { label: string; declared_sample_size?: number | string; observation_count?: number }[]) {
  const total = items.reduce((t, i) => t + weightOf(i), 0);
  return items
    .map((i) => ({ key: i.label, share: pct(weightOf(i), total) }))
    .sort((a, b) => b.share - a.share);
}

export interface SegmentShare {
  label: string;
  share: number;
  /** Percentage-point change against the previous window; null without a baseline. */
  delta: number | null;
}

/**
 * Audience segments by share of the weighted records. Beyond `maxItems` the
 * tail is folded into "Other" so the fixed categorical palette never cycles.
 */
export function segmentShares(
  current: IntelligenceSummary | undefined,
  previous: IntelligenceSummary | undefined,
  maxItems = 4,
): SegmentShare[] {
  const now = shares(current?.audience_segments ?? []);
  const before = new Map(shares(previous?.audience_segments ?? []).map((s) => [s.key, s.share]));
  const hasBaseline = before.size > 0;

  const rows: SegmentShare[] = now.map((s) => ({
    label: humanize(s.key),
    share: s.share,
    delta: hasBaseline ? s.share - (before.get(s.key) ?? 0) : null,
  }));
  if (rows.length <= maxItems) return rows;
  const head = rows.slice(0, maxItems - 1);
  const other = rows.slice(maxItems - 1).reduce((t, r) => t + r.share, 0);
  return [...head, { label: "Other", share: other, delta: null }];
}

/** Issues as their share (0–100) of the weighted records, largest first. */
export function issueScores(summary: IntelligenceSummary | undefined) {
  return shares(summary?.key_issues ?? []).map((s) => ({ label: humanize(s.key), score: s.share }));
}

export interface InfluencerRow {
  /** Stable React key: one influencer can appear in several wards. */
  key: string;
  name: string;
  initials: string;
  /** Records that mention the influencer. */
  records: number;
  /** Declared sample size; 0 when only report signals mention them. */
  sample: number;
  /** Ward the row belongs to, when the API breaks influencers down by ward. */
  ward: string | null;
  /** Weight relative to the most-cited influencer (0–100), for the bar. */
  relative: number;
}

/** The ward name on a ward-level row, whichever field the API uses. */
function wardName(i: WardInfluencer): string | null {
  return i.ward_name ?? i.geographic_unit_name ?? null;
}

/**
 * Influencer types as recorded — not people or strength scores. Uses the
 * per-ward list when the API sends one, otherwise the campaign-wide list.
 */
export function influencerRows(summary: IntelligenceSummary | undefined): InfluencerRow[] {
  const byWard = (summary?.ward_influencers ?? []).filter((i) => i.label);
  const items: WardInfluencer[] = byWard.length ? byWard : (summary?.influencers ?? []);
  const max = Math.max(1, ...items.map(weightOf));
  return items
    .map((i, index) => {
      const name = humanize(i.label);
      const words = name.split(/\s+/);
      const ward = wardName(i);
      return {
        key: `${i.label}-${i.ward_id ?? i.geographic_unit_id ?? ward ?? ""}-${index}`,
        name,
        initials: ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase(),
        records: num(i.observation_count),
        sample: num(i.declared_sample_size),
        ward,
        relative: Math.round((weightOf(i) / max) * 100),
      };
    })
    .sort((a, b) => b.relative - a.relative);
}
