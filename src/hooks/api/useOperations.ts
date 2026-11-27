import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { operationsApi, type CreateTaskPayload } from "../../services/operations";
import { organizationApi } from "../../services/organization";
import { toApiError, type ApiError } from "../../services/errors";
import { useAgentActivity, useMemberships, useOrganizationAgents } from "./usePeople";

export const opsKeys = {
  tasks: (c?: string) => ["campaign", c, "tasks"] as const,
  fieldReports: (c?: string) => ["campaign", c, "field-reports"] as const,
  assignments: (c?: string) => ["campaign", c, "assignments"] as const,
  media: (c?: string) => ["campaign", c, "media"] as const,
};

/** Evidence files across the campaign; callers pick out a report's own. */
export function useCampaignMedia(campaignId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: opsKeys.media(campaignId),
    queryFn: () => operationsApi.media(campaignId!),
    enabled: !!campaignId && enabled,
    staleTime: 30_000,
  });
}

export function useTasksQuery(campaignId: string | undefined) {
  return useQuery({
    queryKey: opsKeys.tasks(campaignId),
    queryFn: () => operationsApi.tasks(campaignId!),
    enabled: !!campaignId,
  });
}

export function useFieldReports(campaignId: string | undefined) {
  return useQuery({
    queryKey: opsKeys.fieldReports(campaignId),
    queryFn: () => operationsApi.fieldReports(campaignId!),
    enabled: !!campaignId,
    refetchInterval: 60_000,
  });
}

export function useAssignments(campaignId: string | undefined) {
  return useQuery({
    queryKey: opsKeys.assignments(campaignId),
    queryFn: () => operationsApi.assignments(campaignId!),
    enabled: !!campaignId,
  });
}

/** Task counts feed the dashboard, alerts and activity, so refresh those too. */
function invalidateTaskViews(queryClient: ReturnType<typeof useQueryClient>, campaignId: string) {
  for (const key of ["tasks", "overview", "alerts", "activity", "agents-activity", "agent"]) {
    void queryClient.invalidateQueries({ queryKey: ["campaign", campaignId, key] });
  }
}

export function useCreateTask(campaignId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateTaskPayload) =>
      (await operationsApi.createTask(campaignId!, payload)).data,
    onSuccess: () => invalidateTaskViews(queryClient, campaignId!),
  });
}

export function useCancelTask(campaignId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ taskId, revision }: { taskId: string; revision: number }) =>
      (await operationsApi.cancelTask(taskId, revision)).data,
    // A 409 means someone changed the task first; refetching shows its new state.
    onSettled: () => invalidateTaskViews(queryClient, campaignId!),
  });
}

export interface AssignableAgent {
  /** Null when the agent isn't assigned to this campaign yet. */
  assignmentId: string | null;
  membershipId: string;
  name: string;
  duty: string;
  geographicUnitId: string;
}

/** Duty given to agents assigned to a campaign from the task form. */
export const DEFAULT_DUTY = "field_agent";

/**
 * Agents a task can go to: active assignments in the campaign, named from the
 * agent roster (assignments themselves carry no names), plus organization
 * agents whose home state is in `campaignStateIds` but who aren't assigned to
 * the campaign yet. Home units below state level can't be placed without
 * walking the hierarchy, so those agents are left out.
 */
export function useAssignableAgents(
  campaignId: string | undefined,
  organizationId: string | undefined,
  campaignStateIds: string[],
) {
  const assignments = useAssignments(campaignId);
  const roster = useAgentActivity(campaignId);
  const orgAgents = useOrganizationAgents(organizationId);
  const memberships = useMemberships(organizationId);

  const agents = useMemo<AssignableAgent[]>(() => {
    const names = new Map<string, string>();
    for (const m of memberships.data ?? []) if (m.name) names.set(m.id, m.name);
    for (const a of roster.data?.agents ?? []) names.set(a.membership_id, a.name);

    const active = (assignments.data ?? []).filter((a) => a.ends_at == null);
    const assigned: AssignableAgent[] = active.map((a) => ({
      assignmentId: a.id,
      membershipId: a.agent_membership_id,
      name: names.get(a.agent_membership_id) ?? "Unnamed agent",
      duty: a.duty,
      geographicUnitId: a.geographic_unit_id,
    }));

    const assignedIds = new Set(active.map((a) => a.agent_membership_id));
    const activeMembers = new Set(
      (memberships.data ?? []).filter((m) => m.status === "active" && !m.ended_at).map((m) => m.id),
    );
    const states = new Set(campaignStateIds);
    const unassigned: AssignableAgent[] = (orgAgents.data ?? [])
      .filter(
        (p) =>
          p.status === "active" &&
          !assignedIds.has(p.membership_id) &&
          activeMembers.has(p.membership_id) &&
          !!p.home_geographic_unit_id &&
          states.has(p.home_geographic_unit_id),
      )
      .map((p) => ({
        assignmentId: null,
        membershipId: p.membership_id,
        name: names.get(p.membership_id) ?? "Unnamed agent",
        duty: DEFAULT_DUTY,
        geographicUnitId: p.home_geographic_unit_id!,
      }));

    return [...assigned, ...unassigned].sort((a, b) => a.name.localeCompare(b.name));
  }, [assignments.data, roster.data, orgAgents.data, memberships.data, campaignStateIds]);

  return {
    agents,
    isLoading: assignments.isLoading || roster.isLoading,
    error: assignments.error ?? roster.error,
  };
}

/** Agents handled at once when one task goes to several agents. */
const BULK_CONCURRENCY = 3;
/** Attempts per request when the API answers 429. */
const RATE_LIMIT_ATTEMPTS = 3;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries a request the API rate-limited, waiting as long as it asks. */
async function withRateLimitRetry<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (err) {
      const e = toApiError(err);
      if (!e.isRateLimited || attempt >= RATE_LIMIT_ATTEMPTS) throw e;
      await sleep((e.retryAfter ?? 5) * 1000);
    }
  }
}

export interface BulkTaskResult {
  created: AssignableAgent[];
  failed: { agent: AssignableAgent; error: ApiError }[];
}

/**
 * Creates the same task for each agent. The API takes one assignment per
 * task, so each agent gets their own task; agents not yet in the campaign are
 * assigned first. One agent failing doesn't stop the rest. Views refresh once
 * at the end rather than after every task.
 */
export function useCreateTasksForAgents(campaignId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      agents,
      task,
      onProgress,
    }: {
      agents: AssignableAgent[];
      task: Omit<CreateTaskPayload, "assignment_id">;
      onProgress?: (done: number) => void;
    }): Promise<BulkTaskResult> => {
      const result: BulkTaskResult = { created: [], failed: [] };
      let next = 0;
      let done = 0;

      const createFor = async (agent: AssignableAgent) => {
        const assignmentId =
          agent.assignmentId ??
          (
            await withRateLimitRetry(() =>
              organizationApi.assign(campaignId!, {
                agent_membership_id: agent.membershipId,
                geographic_unit_id: agent.geographicUnitId,
                duty: agent.duty,
              }),
            )
          ).data.id;
        await withRateLimitRetry(() =>
          operationsApi.createTask(campaignId!, { ...task, assignment_id: assignmentId }),
        );
      };

      const worker = async () => {
        while (next < agents.length) {
          const agent = agents[next++];
          try {
            await createFor(agent);
            result.created.push(agent);
          } catch (err) {
            result.failed.push({ agent, error: toApiError(err) });
          }
          onProgress?.(++done);
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(BULK_CONCURRENCY, agents.length) }, worker),
      );
      return result;
    },
    onSettled: () => {
      invalidateTaskViews(queryClient, campaignId!);
      void queryClient.invalidateQueries({ queryKey: opsKeys.assignments(campaignId) });
    },
  });
}

/** Assigns an agent to the campaign; returns the new assignment's ID. */
export function useAssignAgent(campaignId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { membershipId: string; geographicUnitId: string; duty: string }) =>
      (
        await organizationApi.assign(campaignId!, {
          agent_membership_id: input.membershipId,
          geographic_unit_id: input.geographicUnitId,
          duty: input.duty,
        })
      ).data.id,
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: opsKeys.assignments(campaignId) });
      void queryClient.invalidateQueries({ queryKey: ["campaign", campaignId, "agents-activity"] });
    },
  });
}
