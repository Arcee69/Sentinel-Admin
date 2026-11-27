import { useEffect, useMemo, useState } from "react";
import { useFormik } from "formik";
import { toast } from "sonner";
import * as Yup from "yup";
import {
  AlertCircle,
  AlertOctagon,
  ClipboardList,
  Flag,
  Loader2,
  MessageSquareQuote,
  Plus,
  Search,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";
import { Input, Label, Select, Textarea } from "./ui/Field";
import { useFilters } from "../context/FilterContext";
import { useAuth } from "../context/AuthContext";
import { TASK_CATEGORIES, type Priority, type TaskCategory } from "../lib/data";
import {
  useAssignableAgents,
  useCreateTasksForAgents,
  type AssignableAgent,
} from "../hooks/api/useOperations";
import { useInScope, useUnitNames } from "../hooks/useUnitNames";
import {
  CATEGORY_CODE,
  PRIORITY_CODE,
  SUBJECT_CODE,
  dueAtFromDate,
  formatDue,
} from "../lib/tasks";
import { humanize } from "../lib/format";
import { errorMessage } from "../services/errors";
import { cn } from "../lib/cn";

const CATEGORY_ICON: Record<TaskCategory, LucideIcon> = {
  "Opinion Poll": MessageSquareQuote,
  "Election Report": ClipboardList,
  "Incident Report": AlertOctagon,
};

const CATEGORY_TONE: Record<TaskCategory, string> = {
  "Opinion Poll": "text-chart-1",
  "Election Report": "text-chart-2",
  "Incident Report": "text-destructive",
};

const PRIORITIES: Priority[] = ["High", "Medium", "Low"];

type AssignMode = "one" | "multiple" | "all";

const ASSIGN_MODES: { value: AssignMode; label: string }[] = [
  { value: "one", label: "One agent" },
  { value: "multiple", label: "Multiple agents" },
  { value: "all", label: "All agents" },
];

const schema = Yup.object({
  category: Yup.string().required("Pick a task category."),
  subject: Yup.string().required("Pick what the agent should report on."),
  title: Yup.string().trim().min(6, "Give the task a clearer title.").required("Title is required."),
  assignMode: Yup.string().oneOf(["one", "multiple", "all"]).required(),
  assigneeId: Yup.string().when("assignMode", {
    is: "one",
    then: (s) => s.required("Assign the task to an agent."),
  }),
  assigneeIds: Yup.array(Yup.string()).when("assignMode", {
    is: "multiple",
    then: (s) => s.min(1, "Select at least one agent."),
  }),
  priority: Yup.string().required("Select a priority."),
  due: Yup.string().required("Set a due date."),
});

/** What the caller needs for its confirmation message. */
export interface CreatedTaskSummary {
  title: string;
  category: TaskCategory;
  assignee: string;
  due: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Agent membership ID; locks the assignee when composing from an agent's own page. */
  presetAgentId?: string;
  /** Fired after the API creates the task, for the caller's confirmation message. */
  onCreate?: (task: CreatedTaskSummary) => void;
}

/** API field → form field, for placing 422 messages. */
const FIELD_FOR: Record<string, string> = {
  assignment_id: "assigneeId",
  title: "title",
  priority: "priority",
  category: "category",
  subject: "subject",
  due_at: "due",
  instructions: "notes",
};

export function NewTaskModal({ open, onClose, presetAgentId, onCreate }: Props) {
  const { apiCampaign, scopeLabel, stateUnits } = useFilters();
  const { activeOrganization } = useAuth();
  const campaignStateIds = useMemo(() => stateUnits.map((s) => s.id), [stateUnits]);
  const { agents: allAgents } = useAssignableAgents(
    apiCampaign?.id,
    activeOrganization?.organization.id,
    campaignStateIds,
  );
  const createTasks = useCreateTasksForAgents(apiCampaign?.id);
  /** Agents handled so far while creating; null when idle. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [search, setSearch] = useState("");
  const inScope = useInScope();
  const unitName = useUnitNames();
  const agents = allAgents.filter((a) => inScope(a.geographicUnitId));

  // When preset, the agent may sit outside the current scope, so resolve
  // against every active assignment rather than the scoped list.
  const presetAgent = presetAgentId
    ? allAgents.find((a) => a.membershipId === presetAgentId)
    : undefined;
  const assignable = presetAgent ? [presetAgent] : agents;

  const formik = useFormik({
    initialValues: {
      category: "" as TaskCategory | "",
      subject: "",
      title: "",
      assignMode: "one" as AssignMode,
      assigneeId: presetAgentId ?? "",
      assigneeIds: [] as string[],
      priority: "Medium" as Priority,
      due: "",
      notes: "",
    },
    validationSchema: schema,
    onSubmit: async (values, helpers) => {
      helpers.setStatus(undefined);
      const mode: AssignMode = presetAgent ? "one" : values.assignMode;
      // Resolve against the current list so a retry picks up assignments
      // created by the previous attempt.
      const targets: AssignableAgent[] =
        mode === "all"
          ? assignable
          : mode === "multiple"
            ? assignable.filter((a) => values.assigneeIds.includes(a.membershipId))
            : assignable.filter((a) => a.membershipId === values.assigneeId);
      if (!targets.length) {
        if (mode === "one") helpers.setFieldError("assigneeId", "Assign the task to an agent.");
        else if (mode === "multiple") helpers.setFieldError("assigneeIds", "Select at least one agent.");
        else helpers.setStatus(`There are no agents in ${scopeLabel} to assign.`);
        return;
      }

      const category = values.category as TaskCategory;
      const dueAt = dueAtFromDate(values.due);
      setProgress({ done: 0, total: targets.length });
      // Each agent gets their own task, which inherits the geography of their
      // assignment; agents not yet in this campaign are assigned first.
      const { created, failed } = await createTasks
        .mutateAsync({
          agents: targets,
          task: {
            title: values.title.trim(),
            priority: PRIORITY_CODE[values.priority],
            category: CATEGORY_CODE[category],
            subject: SUBJECT_CODE[values.subject] ?? values.subject,
            instructions: values.notes.trim() || undefined,
            due_at: dueAt,
          },
          onProgress: (done) => setProgress({ done, total: targets.length }),
        })
        .finally(() => setProgress(null));

      if (created.length) {
        onCreate?.({
          title: values.title.trim(),
          category,
          assignee:
            created.length === 1
              ? created[0].name
              : `${created.length} agents`,
          due: formatDue(dueAt),
        });
      }

      if (!failed.length) {
        helpers.resetForm();
        close();
        return;
      }

      const e = failed[0].error;
      const fields = e.fieldErrors;
      // Always surface the API's message; some fields (e.g. priority) have
      // no inline error slot, so a 422 could otherwise fail silently.
      const details = Object.values(fields).join(" ");

      if (targets.length === 1) {
        toast.error(errorMessage(e), details ? { description: details } : undefined);
        const placed = Object.entries(fields).filter(([k]) => FIELD_FOR[k]);
        if (e.isValidation && placed.length) {
          for (const [k, msg] of placed) helpers.setFieldError(FIELD_FOR[k], msg);
          helpers.setTouched(
            Object.fromEntries(placed.map(([k]) => [FIELD_FOR[k], true])),
            false,
          );
        } else {
          helpers.setStatus(errorMessage(e));
        }
        return;
      }

      // Keep only the agents that failed selected, so submitting again
      // retries them without duplicating the tasks already created.
      const names = failed.map((f) => f.agent.name);
      const shown = names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
      toast.error(
        `Couldn't create the task for ${failed.length} of ${targets.length} agents.`,
        { description: [errorMessage(e), details].filter(Boolean).join(" ") },
      );
      formik.setFieldValue("assignMode", "multiple");
      formik.setFieldValue(
        "assigneeIds",
        failed.map((f) => f.agent.membershipId),
      );
      setSearch("");
      helpers.setStatus(
        `${created.length ? `Created for ${created.length} of ${targets.length} agents. ` : ""}Failed for ${shown}: ${errorMessage(e)} They're still selected — Create again to retry.`,
      );
    },
  });

  useEffect(() => {
    if (open) {
      formik.resetForm({
        values: { ...formik.initialValues, assigneeId: presetAgentId ?? "" },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetAgentId]);

  const assignMode: AssignMode = presetAgent ? "one" : formik.values.assignMode;
  const selectedAgent = assignable.find((a) => a.membershipId === formik.values.assigneeId);
  const selectedIds = new Set(formik.values.assigneeIds);
  const needle = search.trim().toLowerCase();
  const searchedAgents = needle
    ? agents.filter(
        (a) =>
          a.name.toLowerCase().includes(needle) ||
          (unitName(a.geographicUnitId) ?? "").toLowerCase().includes(needle),
      )
    : agents;
  /** How many tasks the submit will create, for its label. */
  const taskCount =
    assignMode === "all" ? agents.length : assignMode === "multiple" ? selectedIds.size : 1;

  function bulkHint(list: AssignableAgent[]) {
    if (!list.length) return `Showing ${agents.length} agent${agents.length === 1 ? "" : "s"} in ${scopeLabel}.`;
    const pending = list.filter((a) => !a.assignmentId).length;
    return [
      `Each of the ${list.length} agent${list.length === 1 ? "" : "s"} gets their own copy of this task, tied to their state and LGA.`,
      pending
        ? `${pending} ${pending === 1 ? "isn't" : "aren't"} in this campaign yet and will be assigned as field agents in their home state.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  // The search is cleared on close, so the next opening starts unfiltered.
  function close() {
    setSearch("");
    onClose();
  }

  function toggleAgent(id: string) {
    const next = selectedIds.has(id)
      ? formik.values.assigneeIds.filter((x) => x !== id)
      : [...formik.values.assigneeIds, id];
    formik.setFieldValue("assigneeIds", next);
  }

  function selectShown(select: boolean) {
    const shown = new Set(searchedAgents.map((a) => a.membershipId));
    const rest = formik.values.assigneeIds.filter((id) => !shown.has(id));
    formik.setFieldValue("assigneeIds", select ? [...rest, ...shown] : rest);
  }
  const activeCategory = TASK_CATEGORIES.find((c) => c.id === formik.values.category);

  function fieldError(name: keyof typeof formik.values) {
    return formik.touched[name] && formik.errors[name] ? formik.errors[name] : undefined;
  }

  function pickCategory(id: TaskCategory) {
    formik.setFieldValue("category", id);
    // Subjects belong to a category, so drop the stale one.
    formik.setFieldValue("subject", "");
    formik.setFieldValue("title", "");
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="New Task"
      description={presetAgent ? "Dispatch field work to an agent." : "Dispatch field work to one or more agents."}
      icon={<Plus className="h-4.5 w-4.5" />}
      className="sm:max-w-2xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={formik.isSubmitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => formik.handleSubmit()}
            disabled={formik.isSubmitting}
          >
            {formik.isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            {progress && progress.total > 1
              ? `Creating ${progress.done}/${progress.total}…`
              : assignMode === "one"
                ? "Create Task"
                : `Create ${taskCount} Task${taskCount === 1 ? "" : "s"}`}
          </Button>
        </div>
      }
    >
      <form onSubmit={formik.handleSubmit} className="space-y-4" noValidate>
        {/* The task is bound to the campaign active in the topbar. */}
        <div className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/8 px-3 py-2.5">
          <Flag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Task campaign
            </p>
            <p className="truncate text-[13px] font-semibold text-primary">{apiCampaign?.name}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {[apiCampaign?.cycle, apiCampaign?.office].filter(Boolean).join(" · ")} — this task
              will only appear under this campaign.
            </p>
          </div>
        </div>

        {/* 1 — Category */}
        <div className="space-y-1.5">
          <Label>Task category</Label>
          <div className="grid gap-2 sm:grid-cols-3">
            {TASK_CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICON[c.id];
              const active = formik.values.category === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickCategory(c.id)}
                  className={cn(
                    "cursor-pointer rounded-lg border p-3 text-left transition-colors",
                    active
                      ? "border-primary/60 bg-primary/10 ring-1 ring-primary/30"
                      : "border-border bg-secondary/25 hover:border-primary/35",
                  )}
                >
                  <Icon className={cn("h-4 w-4", active ? "text-primary" : CATEGORY_TONE[c.id])} />
                  <span className="mt-1.5 block text-[12px] font-semibold">{c.id}</span>
                  <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                    {c.blurb}
                  </span>
                </button>
              );
            })}
          </div>
          {fieldError("category") && <ErrorText>{fieldError("category")}</ErrorText>}
        </div>

        {/* 2 — Subject within the category */}
        <div className="space-y-1.5">
          <Label htmlFor="subject">What should the agent report on?</Label>
          <Select
            id="subject"
            name="subject"
            disabled={!activeCategory}
            value={formik.values.subject}
            onBlur={formik.handleBlur}
            onChange={(e) => {
              formik.setFieldValue("subject", e.target.value);
              // Seed the title from the focus, but never clobber wording the
              // operator typed. A title that is still empty or is verbatim a
              // subject was auto-filled, so it is safe to replace.
              const current = formik.values.title.trim();
              const autoFilled =
                !current || TASK_CATEGORIES.some((c) => c.subjects.includes(current));
              if (e.target.value && autoFilled) {
                formik.setFieldValue("title", e.target.value);
              }
            }}
            aria-invalid={!!fieldError("subject")}
            className={cn(
              "h-10 w-full",
              fieldError("subject") && "border-destructive/60",
              !activeCategory && "opacity-60",
            )}
          >
            <option value="">
              {activeCategory ? "Select a focus…" : "Pick a category first"}
            </option>
            {activeCategory?.subjects.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </Select>
          {fieldError("subject") && <ErrorText>{fieldError("subject")}</ErrorText>}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="title">Task title</Label>
          <Input
            id="title"
            name="title"
            placeholder="e.g. Poll 200 voters in Ikeja on candidate preference"
            value={formik.values.title}
            onChange={formik.handleChange}
            onBlur={formik.handleBlur}
            aria-invalid={!!fieldError("title")}
            className={fieldError("title") ? "border-destructive/60" : undefined}
          />
          {fieldError("title") && <ErrorText>{fieldError("title")}</ErrorText>}
        </div>

        {/* 3 — Assignment */}
        <div className="space-y-1.5">
          <Label htmlFor={assignMode === "one" ? "assigneeId" : undefined}>
            {presetAgent ? "Assign to agent" : "Assign to"}
          </Label>
          {!presetAgent && (
            <div className="flex gap-1.5" role="group" aria-label="Assign to">
              {ASSIGN_MODES.map((m) => {
                const active = assignMode === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    aria-pressed={active}
                    disabled={formik.isSubmitting}
                    onClick={() => {
                      formik.setFieldValue("assignMode", m.value);
                      formik.setStatus(undefined);
                    }}
                    className={cn(
                      "flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-[12px] font-medium transition-colors",
                      active
                        ? "border-primary/60 bg-primary/10 text-primary"
                        : "border-border bg-secondary/30 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}

          {assignMode === "multiple" && (
            <div className="overflow-hidden rounded-lg border border-border">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search agents or places…"
                  aria-label="Search agents"
                  className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="button"
                  onClick={() => selectShown(true)}
                  disabled={!searchedAgents.length}
                  className="cursor-pointer text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
                >
                  Select {needle ? "shown" : "all"}
                </button>
                <button
                  type="button"
                  onClick={() => selectShown(false)}
                  disabled={!selectedIds.size}
                  className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
              <ul className="max-h-52 overflow-y-auto">
                {searchedAgents.map((a) => (
                  <li key={a.membershipId}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[12px] hover:bg-secondary/40">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(a.membershipId)}
                        onChange={() => toggleAgent(a.membershipId)}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{a.name}</span>
                        <span className="text-muted-foreground">
                          {" "}— {a.assignmentId ? humanize(a.duty) : "not yet in this campaign"}
                          {unitName(a.geographicUnitId) ? `, ${unitName(a.geographicUnitId)}` : ""}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
                {!searchedAgents.length && (
                  <li className="px-3 py-3 text-center text-[12px] text-muted-foreground">
                    {agents.length ? "No agents match your search." : `No agents in ${scopeLabel}.`}
                  </li>
                )}
              </ul>
            </div>
          )}

          {assignMode === "all" && (
            <div className="flex items-center gap-2.5 rounded-lg border border-border bg-secondary/25 px-3 py-2.5 text-[12px]">
              <Users className="h-4 w-4 shrink-0 text-primary" />
              <span>
                <span className="font-semibold">
                  {agents.length} agent{agents.length === 1 ? "" : "s"}
                </span>{" "}
                in {scopeLabel}
              </span>
            </div>
          )}

          <div className={cn("relative", assignMode !== "one" && "hidden")}>
            <UserCheck className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Select
              id="assigneeId"
              name="assigneeId"
              value={formik.values.assigneeId}
              onChange={formik.handleChange}
              onBlur={formik.handleBlur}
              disabled={!!presetAgent}
              aria-invalid={!!fieldError("assigneeId")}
              className={cn(
                "h-10 w-full pl-9",
                fieldError("assigneeId") && "border-destructive/60",
                presetAgent && "opacity-70",
              )}
            >
              {!presetAgent && (
                <option value="">
                  {agents.length ? "Select an agent…" : `No agents in ${scopeLabel}`}
                </option>
              )}
              {assignable.map((a) => (
                <option key={a.membershipId} value={a.membershipId}>
                  {a.name} — {a.assignmentId ? humanize(a.duty) : "not yet in this campaign"}
                  {unitName(a.geographicUnitId) ? `, ${unitName(a.geographicUnitId)}` : ""}
                </option>
              ))}
            </Select>
          </div>
          {assignMode === "one" && fieldError("assigneeId") ? (
            <ErrorText>{fieldError("assigneeId")}</ErrorText>
          ) : assignMode === "multiple" && formik.submitCount > 0 && formik.errors.assigneeIds ? (
            <ErrorText>{String(formik.errors.assigneeIds)}</ErrorText>
          ) : (
            <p className="text-[10px] text-muted-foreground">
              {presetAgent
                ? `Assigned to ${presetAgent.name}. The task inherits their state and LGA.`
                : assignMode === "one"
                  ? selectedAgent && !selectedAgent.assignmentId
                    ? `${selectedAgent.name} isn't in this campaign yet. Creating the task assigns them as a ${humanize(selectedAgent.duty).toLowerCase()} in their home state.`
                    : `Showing ${agents.length} agent${agents.length === 1 ? "" : "s"} in ${scopeLabel}. The task inherits the agent's state and LGA.`
                  : bulkHint(
                      assignMode === "all"
                        ? agents
                        : agents.filter((a) => selectedIds.has(a.membershipId)),
                    )}
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="priority">Priority</Label>
            <div className="flex gap-1.5">
              {PRIORITIES.map((pr) => {
                const active = formik.values.priority === pr;
                return (
                  <button
                    key={pr}
                    type="button"
                    aria-pressed={active}
                    onClick={() => formik.setFieldValue("priority", pr)}
                    className={cn(
                      "flex-1 cursor-pointer rounded-md border px-2 py-1.5 text-[12px] font-medium transition-colors",
                      active
                        ? pr === "High"
                          ? "border-destructive/50 bg-destructive/12 text-destructive"
                          : pr === "Medium"
                            ? "border-warning/50 bg-warning/12 text-warning"
                            : "border-info/50 bg-info/12 text-info"
                        : "border-border bg-secondary/30 text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {pr}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="due">Due date</Label>
            <Input
              id="due"
              name="due"
              type="date"
              min={new Date().toISOString().slice(0, 10)}
              value={formik.values.due}
              onChange={formik.handleChange}
              onBlur={formik.handleBlur}
              aria-invalid={!!fieldError("due")}
              className={fieldError("due") ? "border-destructive/60" : undefined}
            />
            {fieldError("due") && <ErrorText>{fieldError("due")}</ErrorText>}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="notes">Instructions (optional)</Label>
          <Textarea
            id="notes"
            name="notes"
            rows={3}
            placeholder="Anything the agent needs to know before heading out…"
            value={formik.values.notes}
            onChange={formik.handleChange}
            onBlur={formik.handleBlur}
          />
        </div>

        {typeof formik.status === "string" && <ErrorText>{formik.status}</ErrorText>}

        <button type="submit" className="hidden" tabIndex={-1} aria-hidden />
      </form>
    </Modal>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-center gap-1 text-[11px] text-destructive">
      <AlertCircle className="h-3 w-3 shrink-0" />
      {children}
    </p>
  );
}
