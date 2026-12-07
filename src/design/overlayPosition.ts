/**
 * Overlay_Surface containment (R1 C18).
 *
 * A pure positioning helper shared by every Overlay_Surface
 * (`.move-popover`, `.section-menu`, `.search-results`, `.slash-menu`) so an
 * overlay opened near an edge of the application window flips to the opposite
 * side of its anchor instead of spilling outside the window.
 *
 * The rule from the requirement: when the anchor sits within the overlay's
 * own width of the window's inline edge, or within its own height of the
 * window's block edge, the overlay must render entirely inside the window.
 * Flipping the anchored side (right-align instead of left-align, open-above
 * instead of open-below) is the standard, minimal-layout-shift way to get
 * there, and it is what `menuPosition` in `TiptapEditor.tsx` already does for
 * the vertical axis — this module generalises that to both axes and to every
 * overlay, as a pure function with no DOM reads of its own.
 */

export type Rect = {
  readonly top: number
  readonly left: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export type OverlaySize = {
  readonly width: number
  readonly height: number
}

export type WindowSize = {
  readonly width: number
  readonly height: number
}

export type OverlayPlacement = {
  /** CSS pixels from the window's inline-start edge. */
  readonly left: number
  /** CSS pixels from the window's block-start edge. */
  readonly top: number
}

/**
 * Compute a `{ top, left }` for an overlay anchored to `anchor`, flipping
 * each axis independently so the overlay's full box stays within
 * `[0, window.width] x [0, window.height]`.
 *
 * `edge` describes which side of the anchor the overlay opens from by
 * default before containment is considered:
 * - `inlineStart` / `inlineEnd`: the overlay's left edge sits at the anchor's
 *   left edge (`inlineStart`) or the overlay's right edge sits at the
 *   anchor's right edge (`inlineEnd`) — i.e. left-aligned vs. right-aligned.
 * - `blockStart` / `blockEnd`: the overlay opens below the anchor
 *   (`blockEnd`, its default) or above it (`blockStart`).
 *
 * The flip is triggered by the requirement's own threshold — "within its own
 * width/height of the window edge" — rather than by whether the overlay
 * would literally overflow, so an overlay that just barely fits but sits
 * close to the edge still flips to the safer side.
 */
export const computeOverlayPlacement = (
  anchor: Rect,
  overlay: OverlaySize,
  windowSize: WindowSize,
  options: {
    readonly inlineAnchor?: 'start' | 'end'
    readonly blockAnchor?: 'start' | 'end'
    readonly gap?: number
  } = {},
): OverlayPlacement => {
  const gap = options.gap ?? 0
  const inlineAnchor = options.inlineAnchor ?? 'start'
  const blockAnchor = options.blockAnchor ?? 'end'

  // ── Inline axis (horizontal) ────────────────────────────────────────────
  const inlineStartSpace = anchor.left
  const inlineEndSpace = windowSize.width - anchor.right
  const nearInlineStartEdge = anchor.left <= overlay.width
  const nearInlineEndEdge = inlineEndSpace <= overlay.width

  // Left-aligned (`left = anchor.left`) is the natural choice when anchored
  // to 'start'; right-aligned (`left = anchor.right - overlay.width`) when
  // anchored to 'end'. Flip to whichever alignment the window has room for
  // when the anchor sits within the overlay's own width of an inline edge.
  let alignRight = inlineAnchor === 'end'
  if (nearInlineStartEdge && inlineEndSpace >= overlay.width) alignRight = true
  else if (nearInlineEndEdge && inlineStartSpace >= overlay.width) alignRight = false

  let left = alignRight ? anchor.right - overlay.width : anchor.left
  // Final clamp: even if neither side has full room (overlay wider than the
  // window), keep as much of the overlay on-screen as possible.
  left = Math.min(Math.max(left, 0), Math.max(windowSize.width - overlay.width, 0))

  // ── Block axis (vertical) ────────────────────────────────────────────────
  const blockStartSpace = anchor.top
  const blockEndSpace = windowSize.height - anchor.bottom
  const nearBlockStartEdge = anchor.top <= overlay.height
  const nearBlockEndEdge = blockEndSpace <= overlay.height

  let openAbove = blockAnchor === 'start'
  if (nearBlockEndEdge && blockStartSpace >= overlay.height + gap) openAbove = true
  else if (nearBlockStartEdge && blockEndSpace >= overlay.height + gap) openAbove = false

  let top = openAbove ? anchor.top - overlay.height - gap : anchor.bottom + gap
  top = Math.min(Math.max(top, 0), Math.max(windowSize.height - overlay.height, 0))

  return { left, top }
}
