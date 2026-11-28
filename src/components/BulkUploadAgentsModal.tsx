import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { Modal } from "./ui/Modal";
import { Button } from "./ui/Button";
import { Badge } from "./ui/Badge";
import { useFilters } from "../context/FilterContext";
import { useAuth } from "../context/AuthContext";
import {
  BULK_INVITE_MAX_BYTES,
  BULK_INVITE_MAX_ROWS,
  useBulkInviteAgents,
} from "../hooks/api/useAgents";
import { agentCsvTemplate, parseAgentCsv, type ParsedAgentCsv } from "../lib/agentCsv";
import { errorMessage, toApiError } from "../services/errors";
import { cn } from "../lib/cn";

/** Rows rendered in the preview; every row is still checked. */
const PREVIEW_ROWS = 100;

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Validation details as lines, for the toast and the inline list. */
function detailLines(details: unknown, fieldErrors: Record<string, string>): string[] {
  if (Array.isArray(details)) {
    return details
      .map((d) =>
        typeof d === "string"
          ? d
          : d && typeof d === "object"
            ? String((d as Record<string, unknown>).message ?? JSON.stringify(d))
            : String(d),
      )
      .filter(Boolean);
  }
  return Object.values(fieldErrors);
}

/** A few lines for a toast description; the dialog lists the rest. */
function toastDescription(lines: string[], max = 3) {
  if (!lines.length) return undefined;
  const shown = lines.slice(0, max).join(" ");
  return lines.length > max ? `${shown} …and ${lines.length - max} more.` : shown;
}

/** Mounted only while open, so every opening starts from a clean slate. */
export function BulkUploadAgentsModal(props: Props) {
  return props.open ? <BulkUploadDialog {...props} /> : null;
}

function BulkUploadDialog({ open, onClose }: Props) {
  const { apiCampaign, stateUnits } = useFilters();
  const { activeOrganization } = useAuth();
  const upload = useBulkInviteAgents(activeOrganization?.organization.id);
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedAgentCsv | null>(null);
  const [dragging, setDragging] = useState(false);
  const [submitError, setSubmitError] = useState<{ message: string; details: string[] } | null>(
    null,
  );

  async function pick(f: File | undefined) {
    setSubmitError(null);
    if (!f) return;
    setFile(f);
    if (!/\.csv$/i.test(f.name)) {
      setParsed({ rows: [], fileErrors: ["Choose a .csv file."] });
      return;
    }
    if (f.size > BULK_INVITE_MAX_BYTES) {
      setParsed({ rows: [], fileErrors: ["The file is larger than 2 MB."] });
      return;
    }
    const result = parseAgentCsv(await f.text(), stateUnits);
    if (result.rows.length > BULK_INVITE_MAX_ROWS) {
      result.fileErrors.push(
        `This file has ${result.rows.length} agents; the limit is ${BULK_INVITE_MAX_ROWS} per upload. Split it into smaller files.`,
      );
    }
    setParsed(result);
  }

  function clearFile() {
    setFile(null);
    setParsed(null);
    setSubmitError(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([agentCsvTemplate()], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "agents-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const rows = parsed?.rows ?? [];
  const invalid = rows.filter((r) => r.errors.length).length;
  const valid = rows.length - invalid;
  const canSubmit =
    !!file &&
    !!parsed &&
    !parsed.fileErrors.length &&
    rows.length > 0 &&
    invalid === 0 &&
    !!activeOrganization &&
    !!apiCampaign?.id &&
    !!apiCampaign.geography_version_id &&
    !upload.isPending;

  async function submit() {
    if (!canSubmit || !file) return;
    setSubmitError(null);
    try {
      const { count, message, rejected } = await upload.mutateAsync({
        file,
        // Agents' home units are matched within the active campaign's geography.
        geographyVersionId: apiCampaign!.geography_version_id,
        campaignId: apiCampaign!.id,
        rowCount: rows.length,
      });

      if (count > 0) {
        toast.success(
          message ??
            (count === 1 ? "Agent created successfully." : `${count} agents created successfully.`),
          {
            description:
              count === 1
                ? "An email invite has been sent to the agent to access their account."
                : `Email invites have been sent to ${count} agents to access their accounts.`,
          },
        );
      }

      if (!rejected.length) {
        onClose();
        return;
      }

      // Some rows weren't created: keep the dialog open with them listed.
      const summary = `${rejected.length} of ${rows.length} agents weren't created.`;
      toast.error(count > 0 ? summary : (message ?? summary), {
        description: toastDescription(rejected),
      });
      setSubmitError({
        message: `${summary} Fix these rows and upload them again.`,
        details: rejected,
      });
    } catch (err) {
      const e = toApiError(err);
      // Row-level problems (e.g. a name that doesn't match a place) come back
      // as validation details; list them so the admin can fix the file.
      const details = detailLines(e.details, e.fieldErrors);
      toast.error(errorMessage(e), { description: toastDescription(details) });
      setSubmitError({ message: errorMessage(e), details });
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bulk Upload Agents"
      description="Invite many field agents at once from a CSV file."
      icon={<Upload className="h-4.5 w-4.5" />}
      className="sm:max-w-3xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-muted-foreground">
            {invalid
              ? "Fix the flagged rows and choose the file again."
              : `Up to ${BULK_INVITE_MAX_ROWS} agents per file. Each receives an email invite to access their account.`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose} disabled={upload.isPending}>
              Cancel
            </Button>
            <Button variant="primary" onClick={submit} disabled={!canSubmit}>
              {upload.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              Upload {valid > 0 && !invalid ? `${valid} agent${valid === 1 ? "" : "s"}` : "Agents"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/30 px-4 py-3">
          <div className="min-w-0 text-[12px] text-muted-foreground">
            <p className="font-medium text-foreground">Use the template</p>
            <p>
              Required: name, email, phone, state. Optional: lga, ward, polling_unit — fill them
              left to right without skipping a level. Use location names or official codes.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={downloadTemplate}>
            <Download className="h-3.5 w-3.5" />
            Template
          </Button>
        </div>

        {!file ? (
          <label
            htmlFor="bulk-agents-file"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files[0]);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center transition-colors hover:bg-secondary/40",
              dragging && "border-primary bg-primary/5",
            )}
          >
            <FileSpreadsheet className="h-7 w-7 text-muted-foreground" />
            <span className="text-sm font-medium">Drop a CSV here or click to choose</span>
            <span className="text-[11px] text-muted-foreground">
              .csv up to 2 MB · {BULK_INVITE_MAX_ROWS} agents per file
            </span>
          </label>
        ) : (
          <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{file.name}</p>
              {parsed && !parsed.fileErrors.length && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Badge tone="muted">{rows.length} rows</Badge>
                  <Badge tone="success">{valid} ready</Badge>
                  {invalid > 0 && <Badge tone="destructive">{invalid} with errors</Badge>}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={clearFile}
              disabled={upload.isPending}
              aria-label="Remove file"
              className="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <input
          ref={inputRef}
          id="bulk-agents-file"
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => pick(e.target.files?.[0])}
        />

        {parsed?.fileErrors.map((msg) => (
          <p key={msg} role="alert" className="flex items-center gap-1 text-[12px] text-destructive">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {msg}
          </p>
        ))}

        {rows.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-[12px]">
                <thead className="sticky top-0 bg-card text-[10px] uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="px-3 py-2 font-medium">Line</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Contact</th>
                    <th className="px-3 py-2 font-medium">Location</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PREVIEW_ROWS).map((r) => (
                    <tr
                      key={r.line}
                      className={cn(
                        "border-b border-border/60 align-top last:border-0",
                        r.errors.length > 0 && "bg-destructive/5",
                      )}
                    >
                      <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.line}</td>
                      <td className="px-3 py-2 font-medium">{r.name || "—"}</td>
                      <td className="px-3 py-2 text-muted-foreground">
                        <div>{r.email || "—"}</div>
                        <div>{r.phone || "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">
                        {[r.state, r.lga, r.ward, r.polling_unit].filter(Boolean).join(" › ") || "—"}
                      </td>
                      <td className="px-3 py-2">
                        {r.errors.length ? (
                          <span className="text-destructive">{r.errors.join("; ")}</span>
                        ) : (
                          <span className="flex items-center gap-1 text-success">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Ready
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > PREVIEW_ROWS && (
              <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
                Showing the first {PREVIEW_ROWS} of {rows.length} rows · all rows were checked
                {invalid ? ` (lines with errors: ${rows.filter((r) => r.errors.length).slice(0, 10).map((r) => r.line).join(", ")}${invalid > 10 ? "…" : ""})` : ""}.
              </p>
            )}
          </div>
        )}

        {submitError && (
          <div role="alert" className="space-y-1 text-[12px] text-destructive">
            <p className="flex items-center gap-1">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {submitError.message}
            </p>
            {submitError.details.length > 0 && (
              <ul className="ml-5 list-disc space-y-0.5 text-[11px]">
                {submitError.details.slice(0, 10).map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
                {submitError.details.length > 10 && (
                  <li>…and {submitError.details.length - 10} more</li>
                )}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
