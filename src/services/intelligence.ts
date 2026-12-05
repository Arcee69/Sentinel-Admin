import { API } from "./api";
import { getMethod } from "./requests";

export type SentimentCode = "positive" | "neutral" | "negative" | "mixed" | (string & {});

/**
 * A label with how many records mention it. Records are reviewed
 * observations and signals matched in agents' field and observer reports;
 * report signals may carry no sample size. Counts may overlap.
 */
export interface ObservedLabel {
  label: string;
  observation_count: number;
  /** The API sends this as a numeric string in these lists. */
  declared_sample_size: number | string;
}

export interface IntelligenceSummary {
  campaign_id: string;
  source_label: string;
  methodology_notice: string;
  breakdown: {
    channel: string;
    sentiment: SentimentCode;
    observation_count: number;
    declared_sample_size: number | string;
  }[];
  audience_segments: ObservedLabel[];
  key_issues: ObservedLabel[];
  influencers: ObservedLabel[];
  /**
   * Influencers broken down by ward. The item shape is unconfirmed (every
   * campaign returned an empty list when this was written), so the ward
   * fields are read defensively.
   */
  ward_influencers?: WardInfluencer[];
  trend: { day: string; sentiment: SentimentCode; observation_count: number }[];
  /** How many agent reports contributed signals in the window. */
  report_sources?: { field_report: number; observer_report: number };
  /** Paged list of the reports behind the signals, with the same filters. */
  report_sources_url?: string;
}

export interface WardInfluencer extends Partial<ObservedLabel> {
  ward_id?: string | null;
  ward_name?: string | null;
  geographic_unit_id?: string | null;
  geographic_unit_name?: string | null;
}

/**
 * The summary is the single source for intelligence: it folds in reviewed
 * observations and report signals, so there is no separate observations call.
 */
export const intelligenceApi = {
  /** `from`/`to` are `YYYY-MM-DD`; `geographic_unit_id` narrows to a subtree. */
  summary: (
    campaignId: string,
    query: { from: string; to: string; geographic_unit_id?: string },
  ) => getMethod<IntelligenceSummary>(API.campaign.intelligenceSummary(campaignId), query),
};
