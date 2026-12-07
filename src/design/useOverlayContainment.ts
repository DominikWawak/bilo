/**
 * React hook wrapping `computeOverlayPlacement` (R1 C18) for the two
 * Overlay_Surfaces that are positioned by plain CSS (`.move-popover`,
 * `.section-menu`: `position: absolute; right: 0; top: 100%` relative to a
 * positioned ancestor) rather than by JS-computed caret coordinates
 * (`.slash-menu`, which already goes through `menuPosition` /
 * `computeOverlayPlacement` directly in `TiptapEditor.tsx`).
 *
 * On open, it measures the anchor element's position (the positioned
 * ancestor the overlay is anchored to) and the overlay's own rendered size,
 * then — only when the anchor sits within the overlay's own width of the
 * window's inline edge or its own height of the window's block edge —
 * returns a `fixed`-position style override that keeps the overlay fully
 * inside the window. When no flip is needed it returns `undefined`, so the
 * overlay keeps using its default CSS-anchored position (`right: 0` /
 * `top: 100%`) and nothing shifts for the common case.
 */
import { useLayoutEffect, useState } from 'react'
import { computeOverlayPlacement, type Rect } from './overlayPosition'

export type OverlayContainmentStyle = {
  readonly position: 'fixed'
  readonly top: number
  readonly left: number
  readonly right: 'auto'
}

/**
 * @param open whether the overlay is currently rendered
 * @param anchorRef the positioned ancestor the overlay's CSS anchors to
 * @param overlayRef the overlay element itself, once rendered
 */
export const useOverlayContainment = (
  open: boolean,
  anchorRef: React.RefObject<HTMLElement | null>,
  overlayRef: React.RefObject<HTMLElement | null>,
): OverlayContainmentStyle | undefined => {
  const [style, setStyle] = useState<OverlayContainmentStyle | undefined>(undefined)

  useLayoutEffect(() => {
    if (!open) {
      setStyle(undefined)
      return
    }
    const anchorEl = anchorRef.current
    const overlayEl = overlayRef.current
    if (!anchorEl || !overlayEl) return

    const anchorBox = anchorEl.getBoundingClientRect()
    const overlayBox = overlayEl.getBoundingClientRect()
    const anchor: Rect = {
      top: anchorBox.top,
      left: anchorBox.left,
      right: anchorBox.right,
      bottom: anchorBox.bottom,
      width: anchorBox.width,
      height: anchorBox.height,
    }
    const windowSize = { width: window.innerWidth, height: window.innerHeight }

    const nearInlineEdge =
      anchor.left <= overlayBox.width || windowSize.width - anchor.right <= overlayBox.width
    const nearBlockEdge =
      anchor.top <= overlayBox.height || windowSize.height - anchor.bottom <= overlayBox.height

    if (!nearInlineEdge && !nearBlockEdge) {
      setStyle(undefined)
      return
    }

    const placement = computeOverlayPlacement(
      anchor,
      { width: overlayBox.width, height: overlayBox.height },
      windowSize,
      { inlineAnchor: 'end', blockAnchor: 'end' },
    )
    setStyle({ position: 'fixed', top: placement.top, left: placement.left, right: 'auto' })
    // Re-measure only when the overlay opens/closes or its anchor moves; the
    // refs themselves are stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return style
}
