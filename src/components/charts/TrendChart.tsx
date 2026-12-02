import { useId, useState } from "react";
import { useMeasure } from "../../hooks/useMeasure";

export interface TrendSeries {
  key: string;
  label: string;
  /** CSS colour — a validated categorical step. */
  color: string;
  values: number[];
  format: (n: number) => string;
  /** Axis unit shown beside the panel label. */
  unit?: string;
}

interface Props {
  labels: string[];
  series: TrendSeries[];
  /** Height of each stacked panel's plot. */
  panelHeight?: number;
  /** Prefix for the hovered period, e.g. "Week of". */
  periodLabel?: string;
}

const PAD = { top: 8, right: 52, bottom: 4, left: 40 };
/** Room each x-axis label needs before neighbours are thinned out. */
const LABEL_SPACE = 46;

/** The smallest 1 / 2 / 5 × 10ⁿ at or above `v`, so the top tick reads cleanly. */
function niceCeil(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/**
 * Small multiples with a linked crosshair.
 *
 * The measures live on different scales (reach in thousands, reports in
 * counts), so each gets its own panel rather than a second y-axis. Every
 * panel starts at zero and labels its top tick, so a rise from 0 to 1 never
 * looks like a rise from 0 to 1,000. One shared x-axis and one shared hover
 * index keep the panels comparable.
 */
export function TrendChart({ labels, series, panelHeight = 76, periodLabel = "Week of" }: Props) {
  const { ref, width } = useMeasure<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gradId = useId();

  const n = labels.length;
  const w = Math.max(width, 320);
  const innerW = w - PAD.left - PAD.right;
  const stepX = n > 1 ? innerW / (n - 1) : 0;
  const xAt = (i: number) => (n > 1 ? PAD.left + i * stepX : PAD.left + innerW / 2);
  const shown = active ?? n - 1;

  // Thin the x labels on narrow screens, counting back from the latest period
  // so the current one is always labelled.
  const labelStep = Math.max(1, Math.ceil((n * LABEL_SPACE) / Math.max(innerW, 1)));

  function handleMove(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - PAD.left;
    const i = Math.round(x / (stepX || 1));
    setActive(Math.max(0, Math.min(n - 1, i)));
  }

  if (n === 0) return null;

  return (
    <div>
      <p className="mb-2 text-right text-[11px] text-muted-foreground">
        {active === null ? "Latest · " : ""}
        {periodLabel} <span className="font-medium text-foreground">{labels[shown]}</span>
      </p>

      <div
        ref={ref}
        className="relative"
        onMouseMove={handleMove}
        onMouseLeave={() => setActive(null)}
      >
        {series.map((s) => {
          const total = s.values.reduce((a, v) => a + v, 0);
          const hi = niceCeil(Math.max(0, ...s.values));
          const h = panelHeight;
          const innerH = h - PAD.top - PAD.bottom;
          const base = PAD.top + innerH;
          const yAt = (v: number) => PAD.top + (1 - Math.max(0, v) / hi) * innerH;

          const line = s.values.map((v, i) => `${xAt(i)},${yAt(v)}`).join(" L ");
          const area = `M ${xAt(0)},${base} L ${line} L ${xAt(n - 1)},${base} Z`;
          const value = s.values[shown] ?? 0;

          return (
            <div key={s.key} className="border-b border-border/60 py-2 last:border-b-0">
              {/* Direct label, so identity never rests on colour alone. */}
              <div className="mb-1 flex items-baseline justify-between gap-3 text-[11px]">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-0.5 w-3.5 shrink-0 rounded-full"
                    style={{ background: s.color }}
                    aria-hidden
                  />
                  <span className="truncate font-semibold">{s.label}</span>
                  {s.unit && <span className="truncate text-muted-foreground">· {s.unit}</span>}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  Total{" "}
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {s.format(total)}
                  </span>
                </span>
              </div>

              <svg
                width={w}
                height={h}
                role="img"
                aria-label={`${s.label} over ${n} periods: total ${s.format(total)}, latest ${s.format(s.values[n - 1] ?? 0)}`}
                className="block overflow-visible"
              >
                <defs>
                  <linearGradient id={`${gradId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                    <stop offset="100%" stopColor={s.color} stopOpacity="0" />
                  </linearGradient>
                </defs>

                {/* Scale: a recessive top gridline and a solid zero baseline. */}
                <line
                  x1={PAD.left}
                  x2={PAD.left + innerW}
                  y1={PAD.top}
                  y2={PAD.top}
                  stroke="var(--color-border)"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                />
                <line
                  x1={PAD.left}
                  x2={PAD.left + innerW}
                  y1={base}
                  y2={base}
                  stroke="var(--color-border)"
                  strokeWidth="1"
                />
                <text
                  x={PAD.left - 6}
                  y={PAD.top + 3}
                  textAnchor="end"
                  className="fill-muted-foreground"
                  style={{ fontSize: 9, fontFamily: "var(--font-mono)" }}
                >
                  {s.format(hi)}
                </text>
                <text
                  x={PAD.left - 6}
                  y={base + 3}
                  textAnchor="end"
                  className="fill-muted-foreground"
                  style={{ fontSize: 9, fontFamily: "var(--font-mono)" }}
                >
                  0
                </text>

                {total === 0 && (
                  <text
                    x={PAD.left + innerW / 2}
                    y={PAD.top + innerH / 2 + 3}
                    textAnchor="middle"
                    className="fill-muted-foreground"
                    style={{ fontSize: 10 }}
                  >
                    None recorded in this period
                  </text>
                )}

                <path d={area} fill={`url(#${gradId}-${s.key})`} />
                <path
                  d={`M ${line}`}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />

                {/* The value for the hovered (or latest) period, beside its point. */}
                <text
                  x={w - PAD.right + 8}
                  y={yAt(value) + 3}
                  className="fill-foreground"
                  style={{ fontSize: 11, fontWeight: 600, fontFamily: "var(--font-mono)" }}
                >
                  {s.format(value)}
                </text>

                {active !== null && (
                  <line
                    x1={xAt(active)}
                    x2={xAt(active)}
                    y1={PAD.top}
                    y2={base}
                    stroke="var(--color-muted-foreground)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
                  />
                )}
                {/* Marker ringed in the surface colour so it reads on the line. */}
                <circle
                  cx={xAt(shown)}
                  cy={yAt(value)}
                  r={active !== null ? 4.5 : 4}
                  fill={s.color}
                  stroke="var(--color-card)"
                  strokeWidth="2"
                />
              </svg>
            </div>
          );
        })}

        {/* Shared x-axis: each label centred under its own point. */}
        <div className="relative mt-1 h-4 font-mono text-[9px] text-muted-foreground">
          {labels.map((l, i) => {
            const isActive = i === active;
            if (!isActive && (n - 1 - i) % labelStep !== 0) return null;
            return (
              <span
                key={`${l}-${i}`}
                className={`absolute top-0 -translate-x-1/2 whitespace-nowrap ${
                  isActive ? "z-10 rounded bg-card px-1 font-semibold text-foreground" : ""
                }`}
                style={{ left: xAt(i) }}
              >
                {l}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
