import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel } from "../../components/ui/Panel";
import { Button } from "../../components/ui/Button";
import { Input, Select } from "../../components/ui/Field";
import { ErrorState, LoadingRows } from "../../components/ui/AsyncState";
import { ReasonDialog } from "../../components/ui/ReasonDialog";
import { ParticipationShell } from "../../components/participation/ParticipationShell";
import { ParticipationEmpty } from "../../components/participation/ParticipationKpi";
import { ProvenanceTag, StatusPill } from "../../components/participation/Tags";
import { useAuth } from "../../context/AuthContext";
import {
  useCatalogUnits,
  usePollingUnitCatalog,
  useReviewReport,
  type CatalogPollingUnitRow,
} from "../../hooks/api/useParticipation";
import { formatCount, formatPercent, formatRelative } from "../../lib/participation";
import { humanize } from "../../lib/format";
import { errorMessage, toApiError } from "../../services/errors";
import type { ParticipationReport, ReviewAction } from "../../services/participation";
import type { PillTone } from "../../components/participation/Tags";

const ROW_LIMIT = 300;

/** Colour for the operating status agents report; unknown values stay neutral. */
function operatingTone(status: string): PillTone {
  const s = status.toLowerCase();
  if (/(not_open|closed_early|cancel|suspend|disrupt|violen|abandon)/.test(s)) return "destructive";
  if (/(delay|late|pending|partial)/.test(s)) return "warning";
  if (/(open|operat|active|ongoing|closed|complete)/.test(s)) return "success";
  return "primary";
}

const LEVEL_LABEL = { state: "State", lga: "LGA", ward: "Ward" } as const;

const REVIEW_COPY: Record<
  ReviewAction,
  { label: string; done: string; danger?: boolean; warning?: string }
> = {
  verify: { label: "Verify", done: "verified" },
  reject: { label: "Reject", done: "rejected", danger: true },
  // The API treats a revoked review as final: the report can't be reviewed again.
  revoke: {
    label: "Revoke",
    done: "revoked",
    danger: true,
    warning: "Revoking withdraws this review for good — the report can't be verified or rejected again.",
  },
};

/**
 * The campaign's polling-unit catalog with agent reports and the verification
 * chain per unit.
 *
 * The catalog is hierarchical, so a unit list needs State, then LGA, then Ward
 * (one request per level). Units without register totals are still listed.
 * Reports are captured by agents in the field app; the back office reviews
 * them here.
 */
export default function PollingUnits() {
  const { access } = useAuth();
  const review = useReviewReport();
  // Unit IDs at each level.
  const [filters, setFilters] = useState({ state: "", lga: "", ward: "", search: "" });

  const states = useCatalogUnits(null);
  const lgas = useCatalogUnits(filters.state || null, !!filters.state);
  const wards = useCatalogUnits(filters.lga || null, !!filters.lga);
  const levels = { state: states, lga: lgas, ward: wards };
  const nameOf = (key: "state" | "lga" | "ward") =>
    levels[key].data?.find((u) => u.geographic_unit_id === filters[key])?.name ?? "";

  const {
    rows: allRows,
    isLoading,
    error,
    refetch,
  } = usePollingUnitCatalog(filters.ward || null, {
    state: nameOf("state"),
    lga: nameOf("lga"),
    ward: nameOf("ward"),
  });
  const catalogTotal = (states.data ?? []).reduce((n, u) => n + (u.catalog_polling_units ?? 0), 0);

  const [pending, setPending] = useState<{
    row: CatalogPollingUnitRow;
    report: ParticipationReport;
    action: ReviewAction;
  } | null>(null);
  const [reasonError, setReasonError] = useState<string>();

  const mayVerify = !!access?.can_manage;

  const rows = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return allRows.filter(
      (r) => !q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q),
    );
  }, [allRows, filters.search]);

  function confirmReview(reason: string) {
    if (!pending) return;
    const { row, report, action } = pending;
    review.mutate(
      { reportId: report.id, action, reason, expected_revision: report.revision },
      {
        onSuccess: () => {
          toast.success(`${row.code} report ${REVIEW_COPY[action].done}`);
          setPending(null);
        },
        onError: (err) => {
          const e = toApiError(err);
          if (e.isValidation && e.fieldErrors.reason) {
            setReasonError(e.fieldErrors.reason);
            return;
          }
          toast.error(
            e.isConflict
              ? "This report changed since it loaded. The list has been refreshed — try again."
              : errorMessage(e),
          );
          setPending(null);
        },
      },
    );
  }

  return (
    <ParticipationShell
      title="Polling Units"
      subtitle="Polling unit catalog · agent reports · verification chain"
      actions={
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {filters.ward
            ? `${formatCount(rows.length)} of ${formatCount(allRows.length)} units in ward`
            : `${formatCount(catalogTotal)} units in campaign`}
        </span>
      }
    >
      <Panel title="Filters">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {(["state", "lga", "ward"] as const).map((key) => (
            <Select
              key={key}
              aria-label={LEVEL_LABEL[key]}
              className="w-full"
              value={filters[key]}
              // Each level waits for the one above it.
              disabled={key === "lga" ? !filters.state : key === "ward" ? !filters.lga : false}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  [key]: e.target.value,
                  // Clearing a broader level would otherwise strand the
                  // narrower one on a value that no longer exists.
                  ...(key === "state" ? { lga: "", ward: "" } : key === "lga" ? { ward: "" } : {}),
                }))
              }
            >
              <option value="">
                {levels[key].isLoading && (key === "state" || filters[key === "lga" ? "state" : "lga"])
                  ? `Loading ${LEVEL_LABEL[key]}s…`
                  : `Select ${LEVEL_LABEL[key]}`}
              </option>
              {(levels[key].data ?? []).map((u) => (
                <option key={u.geographic_unit_id} value={u.geographic_unit_id}>
                  {u.name}
                </option>
              ))}
            </Select>
          ))}
          <Input
            placeholder="Search PU code or name"
            value={filters.search}
            onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
          />
        </div>
      </Panel>

      <Panel title="Polling unit records">
        {states.error ? (
          <ErrorState error={states.error} onRetry={() => states.refetch()} />
        ) : !filters.ward ? (
          <ParticipationEmpty message="Select a state, LGA and ward to list its polling units." />
        ) : error ? (
          <ErrorState error={error} onRetry={() => refetch()} />
        ) : isLoading ? (
          <LoadingRows rows={4} padded={false} />
        ) : rows.length === 0 ? (
          <ParticipationEmpty message="No polling units match this filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-275 text-xs">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Polling unit</th>
                  <th className="py-2 pr-3 font-medium">Location</th>
                  <th className="py-2 pr-3 text-right font-medium">Registered</th>
                  <th className="py-2 pr-3 text-right font-medium">Accredited</th>
                  <th className="py-2 pr-3 text-right font-medium">Participating</th>
                  <th className="py-2 pr-3 text-right font-medium">Accred. rate</th>
                  <th className="py-2 pr-3 text-right font-medium">Turnout</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, ROW_LIMIT).map((row) => {
                  const report = row.report;
                  const duplicates = row.reports.filter((r) => r.review_state !== "rejected").length > 1;
                  const state = report?.review_state;
                  return (
                    <tr key={row.id} className="border-b border-border/50 last:border-0">
                      <td className="py-2 pr-3">
                        <p className="font-semibold">{row.code}</p>
                        <p className="text-[11px] text-muted-foreground">{row.name}</p>
                      </td>
                      <td className="py-2 pr-3 text-[11px] text-muted-foreground">
                        {[row.ward, row.lga, row.state].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatCount(row.registered)}
                        {row.registered != null && (
                          <div className="mt-0.5 flex justify-end">
                            <ProvenanceTag value="inec_official" />
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatCount(row.accredited)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatCount(row.participating)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatPercent(row.accreditationRate)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatPercent(row.turnoutRate)}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {row.operatingStatus && (
                            <StatusPill
                              value={row.operatingStatus}
                              tone={operatingTone(row.operatingStatus)}
                            />
                          )}
                          {/* Result reports keep their review state for the actions. */}
                          {report && (
                            <StatusPill
                              value={state}
                              tone={
                                state === "verified"
                                  ? "primary"
                                  : state === "rejected" || state === "revoked"
                                    ? "destructive"
                                    : "warning"
                              }
                            />
                          )}
                          {!row.operatingStatus && !report && (
                            <StatusPill
                              value={row.hasReport ? "reported" : "no report"}
                              tone={row.hasReport ? "success" : "muted"}
                            />
                          )}
                          {duplicates && <StatusPill value="duplicate" tone="warning" />}
                          {row.anomalies > 0 && (
                            <StatusPill value={`${row.anomalies} anomaly`} tone="destructive" />
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {row.hasReport
                            ? [
                                `${formatCount(row.fieldReportCount)} field report${row.fieldReportCount === 1 ? "" : "s"}`,
                                row.reportSource ? humanize(row.reportSource) : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : report
                              ? formatRelative(report.received_at)
                              : "awaiting report"}
                        </p>
                      </td>
                      <td className="py-2 pr-3">
                        {/* The API only verifies or rejects a pending report, and only
                            revokes a decided one; a revoked report is final. */}
                        {mayVerify && report && (
                          <div className="flex flex-wrap gap-1">
                            {state === "pending_review" && (
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setPending({ row, report, action: "verify" })}
                                >
                                  Verify
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setPending({ row, report, action: "reject" })}
                                >
                                  Reject
                                </Button>
                              </>
                            )}
                            {(state === "verified" || state === "rejected") && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setPending({ row, report, action: "revoke" })}
                              >
                                Revoke
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {pending && (
        <ReasonDialog
          key={`${pending.report.id}:${pending.action}`}
          open
          title={`${REVIEW_COPY[pending.action].label} report`}
          description={[
            `${pending.row.code} · ${pending.row.name}`,
            REVIEW_COPY[pending.action].warning,
          ]
            .filter(Boolean)
            .join(" — ")}
          confirmLabel={REVIEW_COPY[pending.action].label}
          danger={REVIEW_COPY[pending.action].danger}
          busy={review.isPending}
          error={reasonError}
          onConfirm={confirmReview}
          onClose={() => {
            setPending(null);
            setReasonError(undefined);
          }}
        />
      )}
    </ParticipationShell>
  );
}
