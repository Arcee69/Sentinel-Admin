import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { organizationApi, type StaffInvitationPayload } from "../../services/organization";
import { useAgentActivity } from "./usePeople";
import { useUnitLineage } from "../useUnitNames";
import { useNow } from "../useNow";
import { dutyLabel, initialsOf, presenceOf } from "../../lib/agents";
import type { AgentStatus } from "../../lib/data";

export interface RosterAgent {
  /** Membership ID — the agent's identity in routes and task assignment. */
  id: string;
  assignmentId: string;
  name: string;
  initials: string;
  role: string;
  state: string;
  stateId: string | null;
  lga: string;
  reports: number;
  /** Share of assigned tasks completed, 0–100. */
  taskPct: number;
  status: AgentStatus;
  lastHeartbeatAt: string | null;
}

/**
 * Agents on active assignments in the campaign, with names from the
 * activity feed and places from the geography hierarchy.
 */
export function useCampaignRoster(campaignId: string | undefined) {
  const activity = useAgentActivity(campaignId);
  const now = useNow();
  const agents = activity.data?.agents;
  const lineage = useUnitLineage(useMemo(() => (agents ?? []).map((a) => a.geographic_unit_id), [agents]));

  const roster = useMemo<RosterAgent[]>(
    () =>
      (agents ?? []).map((a) => {
        const place = lineage(a.geographic_unit_id);
        return {
          id: a.membership_id,
          assignmentId: a.assignment_id,
          name: a.name,
          initials: initialsOf(a.name),
          role: dutyLabel(a.duty),
          state: place?.state?.name ?? "",
          stateId: place?.state?.id ?? null,
          lga: place?.lga?.name ?? "",
          reports: a.reports.field + a.reports.polling,
          taskPct: a.tasks.total ? Math.round((a.tasks.completed / a.tasks.total) * 100) : 0,
          status: presenceOf(a.last_heartbeat_at, now),
          lastHeartbeatAt: a.last_heartbeat_at,
        };
      }),
    [agents, lineage, now],
  );

  return {
    roster,
    isLoading: activity.isLoading,
    error: activity.error,
    refetch: activity.refetch,
  };
}

/** A created invitation; `token` is shown once and can't be fetched again. */
export interface AgentInvitation {
  id: string;
  organization_id: string;
  email: string;
  name: string;
  role: string;
  campaign_id: string | null;
  token: string;
  expires_at: string;
}

export function useInviteAgent(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: StaffInvitationPayload) =>
      (await organizationApi.invite(organizationId!, payload)).data as unknown as AgentInvitation,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["organization", organizationId] }),
  });
}

export function useAgentDetail(campaignId: string | undefined, membershipId: string | undefined) {
  return useQuery({
    queryKey: ["campaign", campaignId, "agent", membershipId],
    queryFn: async () => (await organizationApi.agent(campaignId!, membershipId!)).data,
    enabled: !!campaignId && !!membershipId,
  });
}

/** Upload limits set by the import endpoint. */
export const BULK_INVITE_MAX_ROWS = 100;
export const BULK_INVITE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * How many agents an import created. The response shape isn't documented, so
 * this reads the common count fields and falls back to the rows sent.
 */
function importedCount(data: unknown, fallback: number) {
  if (Array.isArray(data)) return data.length;
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    for (const key of ["created_count", "imported_count", "invited_count", "created", "imported", "invited"]) {
      const v = d[key];
      if (typeof v === "number") return v;
      if (Array.isArray(v)) return v.length;
    }
  }
  return fallback;
}

/**
 * Rows the import reports as not created, as readable lines. The response
 * shape isn't documented, so this reads the common list fields.
 */
function rejectedRows(data: unknown): string[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const d = data as Record<string, unknown>;
  for (const key of ["failed", "errors", "rejected", "skipped"]) {
    const list = d[key];
    if (!Array.isArray(list)) continue;
    return list.map((item) => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return String(item);
      const r = item as Record<string, unknown>;
      const line = r.line ?? r.row ?? r.row_number;
      const who = r.email ?? r.name;
      const why = r.message ?? r.reason ?? r.error ?? (Array.isArray(r.errors) ? r.errors.join("; ") : undefined);
      return [line != null ? `Line ${line}` : "", who ? String(who) : "", why ? String(why) : ""]
        .filter(Boolean)
        .join(" · ");
    });
  }
  return [];
}

export interface BulkInviteResult {
  /** Agents created and invited. */
  count: number;
  /** The API's own message, if it sent one. */
  message: string | null;
  /** Rows the API reported as not created. */
  rejected: string[];
}

/** Bulk agent upload: one CSV, invitations emailed by the backend. */
export function useBulkInviteAgents(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      file: File;
      geographyVersionId: string;
      campaignId: string;
      rowCount: number;
    }): Promise<BulkInviteResult> => {
      const res = await organizationApi.importAgents(organizationId!, input);
      const rejected = rejectedRows(res.data);
      return {
        count: importedCount(res.data, input.rowCount - rejected.length),
        message: res.message?.trim() || null,
        rejected,
      };
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["organization", organizationId] }),
  });
}
