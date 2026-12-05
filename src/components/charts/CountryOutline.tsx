import { useId } from "react";
import { NG_STATE_SHAPES } from "../../lib/nigeriaGeo";

interface Props {
  /** Border colour. */
  color?: string;
  /** Stroke width in viewBox units; only the outer half is visible. */
  width?: number;
}

/** Room around the 1000×900 artboard so the outer stroke is never clipped. */
const BLEED = 50;

/**
 * Nigeria's national border, drawn over a map inside its `NG_VIEWBOX` svg.
 *
 * It strokes every state outline thickly, then masks away everything inside
 * the country, so only the outside edge remains. That keeps the border clear
 * of the states' own fills and hover strokes, and keeps the country visible
 * even when no state has data to shade.
 */
export function CountryOutline({ color = "oklch(68% 0.025 248 / 0.85)", width = 7 }: Props) {
  const maskId = `${useId()}-outside`;
  const box = { x: -BLEED, y: -BLEED, width: 1000 + BLEED * 2, height: 900 + BLEED * 2 };

  return (
    <g pointerEvents="none" aria-hidden>
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" {...box}>
          <rect {...box} fill="white" />
          {/* A hairline stroke also closes slivers between neighbouring states. */}
          {NG_STATE_SHAPES.map((s) => (
            <path key={s.id} d={s.d} fill="black" stroke="black" strokeWidth="1.5" />
          ))}
        </mask>
      </defs>
      <g
        mask={`url(#${maskId})`}
        fill="none"
        stroke={color}
        strokeWidth={width}
        strokeLinejoin="round"
      >
        {NG_STATE_SHAPES.map((s) => (
          <path key={s.id} d={s.d} />
        ))}
      </g>
    </g>
  );
}
