import type { BadgeTone } from "../components/ui/Badge";
import { humanize } from "./format";

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Images can be shown inline in report dialogs. */
export const isImageEvidence = (m: { media_type?: string | null }) =>
  !!m.media_type?.startsWith("image/");

/**
 * Evidence downloads after a clean scan and an approving review. The API's
 * `downloadable` flag settles it when present: images are now available as
 * soon as they're uploaded, while PDFs and videos may still await a scan.
 */
export function evidenceStatus(m: {
  scan_state: string;
  review_state: string;
  downloadable?: boolean;
}): {
  label: string;
  tone: BadgeTone;
  ready: boolean;
} {
  if (m.downloadable === true) return { label: "Available", tone: "success", ready: true };
  if (m.review_state === "rejected") return { label: "Rejected", tone: "destructive", ready: false };
  if (m.scan_state === "pending") return { label: "Awaiting scan", tone: "muted", ready: false };
  if (m.scan_state !== "clean") {
    return { label: `Scan: ${humanize(m.scan_state)}`, tone: "destructive", ready: false };
  }
  if (m.review_state === "approved") return { label: "Approved", tone: "success", ready: true };
  return { label: "Awaiting review", tone: "warning", ready: false };
}
