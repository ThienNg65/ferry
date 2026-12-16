export type IndicatorAxis = 'x' | 'y'
export type IndicatorMode = 'bar' | 'pill'

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

export interface PointOffset {
  left: number
  top: number
}

export interface SizeLike {
  width: number
  height: number
}

export interface IndicatorGeometryInput {
  containerRect: RectLike
  targetRect: RectLike | null
  scrollOffset?: PointOffset
  borderOffset?: PointOffset
  containerContentSize?: SizeLike
  axis: IndicatorAxis
  mode: IndicatorMode
  inset?: number
  pillRadius?: string
  previousCrossOffset?: number | null
}

export interface IndicatorGeometry {
  visible: boolean
  offset: number
  size: number
  crossOffset: number
  crossSize: number
  contentWidth: number
  contentHeight: number
  rowChanged: boolean
  transform: string
  clipPath: string
}

export interface BuildIndicatorStyleInput {
  geometry: IndicatorGeometry
  previousGeometry: IndicatorGeometry | null
  axis: IndicatorAxis
  mode: IndicatorMode
  snapPosition: boolean
  snapOpacity: boolean
  preserveMoveTransition?: boolean
}

const ROW_CHANGE_THRESHOLD_PX = 2
const HORIZONTAL_BAR_MOVE_TRANSITION =
  'transform var(--ferry-motion-spring) var(--ferry-motion-ease-spring), width var(--ferry-motion-spring) var(--ferry-motion-ease-spring)'
const VERTICAL_BAR_MOVE_TRANSITION =
  'transform var(--ferry-motion-spring) var(--ferry-motion-ease-spring), height var(--ferry-motion-spring) var(--ferry-motion-ease-spring)'
const PILL_MOVE_TRANSITION = 'clip-path var(--ferry-motion-spring) var(--ferry-motion-ease-spring)'
const OPACITY_ENTER_TRANSITION = 'opacity var(--ferry-motion-fast) var(--ferry-motion-ease-out)'
const OPACITY_EXIT_TRANSITION = 'opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'

export const HIDDEN_INDICATOR_GEOMETRY: IndicatorGeometry = {
  visible: false,
  offset: 0,
  size: 0,
  crossOffset: 0,
  crossSize: 0,
  contentWidth: 0,
  contentHeight: 0,
  rowChanged: false,
  transform: '',
  clipPath: ''
}

function roundSubpixel(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return rounded === 0 ? 0 : rounded
}

function safeNumber(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function isFiniteRect(rect: RectLike | null): rect is RectLike {
  return (
    rect !== null &&
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  )
}

export function isSameIndicatorGeometry(a: IndicatorGeometry, b: IndicatorGeometry): boolean {
  return (
    a.visible === b.visible &&
    a.offset === b.offset &&
    a.size === b.size &&
    a.crossOffset === b.crossOffset &&
    a.crossSize === b.crossSize &&
    a.contentWidth === b.contentWidth &&
    a.contentHeight === b.contentHeight &&
    a.transform === b.transform &&
    a.clipPath === b.clipPath
  )
}

export function computeIndicatorGeometry(input: IndicatorGeometryInput): IndicatorGeometry {
  const { containerRect, targetRect, axis, mode } = input
  if (!isFiniteRect(containerRect) || !isFiniteRect(targetRect)) {
    return HIDDEN_INDICATOR_GEOMETRY
  }
  if (targetRect.width <= 0 || targetRect.height <= 0) {
    return HIDDEN_INDICATOR_GEOMETRY
  }

  const scrollLeft = safeNumber(input.scrollOffset?.left)
  const scrollTop = safeNumber(input.scrollOffset?.top)
  const borderLeft = safeNumber(input.borderOffset?.left)
  const borderTop = safeNumber(input.borderOffset?.top)
  const rawInset = Math.max(0, safeNumber(input.inset))

  const relX = targetRect.left - containerRect.left - borderLeft + scrollLeft
  const relY = targetRect.top - containerRect.top - borderTop + scrollTop

  const primaryPos = axis === 'x' ? relX : relY
  const primarySize = axis === 'x' ? targetRect.width : targetRect.height
  const crossPos = axis === 'x' ? relY : relX
  const crossDim = axis === 'x' ? targetRect.height : targetRect.width

  const clampedInset = Math.min(rawInset, primarySize / 2)
  const offset = roundSubpixel(primaryPos + clampedInset)
  const size = roundSubpixel(Math.max(0, primarySize - clampedInset * 2))
  const crossOffset = roundSubpixel(crossPos)
  const crossSize = roundSubpixel(crossDim)

  if (size <= 0) {
    return HIDDEN_INDICATOR_GEOMETRY
  }

  const prevCross = input.previousCrossOffset
  const rowChanged =
    typeof prevCross === 'number' &&
    Number.isFinite(prevCross) &&
    Math.abs(crossOffset - prevCross) > ROW_CHANGE_THRESHOLD_PX

  const contentWidth = roundSubpixel(
    Math.max(0, safeNumber(input.containerContentSize?.width ?? containerRect.width))
  )
  const contentHeight = roundSubpixel(
    Math.max(0, safeNumber(input.containerContentSize?.height ?? containerRect.height))
  )

  if (mode === 'bar') {
    const transform =
      axis === 'x'
        ? `translate3d(${offset}px, 0, 0)`
        : `translate3d(0, ${offset}px, 0)`
    return {
      visible: true,
      offset,
      size,
      crossOffset,
      crossSize,
      contentWidth,
      contentHeight,
      rowChanged,
      transform,
      clipPath: ''
    }
  }

  if (contentWidth <= 0 || contentHeight <= 0) {
    return HIDDEN_INDICATOR_GEOMETRY
  }

  const pillLeft = axis === 'x' ? offset : crossOffset
  const pillWidth = axis === 'x' ? size : crossSize
  const pillTop = axis === 'x' ? crossOffset : offset
  const pillHeight = axis === 'x' ? crossSize : size

  const insetTop = roundSubpixel(Math.max(0, pillTop))
  const insetLeft = roundSubpixel(Math.max(0, pillLeft))
  const insetRight = roundSubpixel(Math.max(0, contentWidth - (pillLeft + pillWidth)))
  const insetBottom = roundSubpixel(Math.max(0, contentHeight - (pillTop + pillHeight)))

  if (insetLeft + insetRight >= contentWidth || insetTop + insetBottom >= contentHeight) {
    return HIDDEN_INDICATOR_GEOMETRY
  }

  const radius = input.pillRadius?.trim()
  const radiusClause = radius ? ` round ${radius}` : ''
  const clipPath = `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px${radiusClause})`

  return {
    visible: true,
    offset,
    size,
    crossOffset,
    crossSize,
    contentWidth,
    contentHeight,
    rowChanged,
    transform: '',
    clipPath
  }
}

export function buildIndicatorStyle(input: BuildIndicatorStyleInput): Record<string, string> {
  const {
    geometry,
    previousGeometry,
    axis,
    mode,
    snapPosition,
    snapOpacity,
    preserveMoveTransition = false
  } = input
  const anchor = geometry.visible ? geometry : previousGeometry
  const style: Record<string, string> = {
    pointerEvents: 'none',
    opacity: geometry.visible ? '1' : '0'
  }

  if (mode === 'bar') {
    if (anchor) {
      if (axis === 'x') {
        style.width = `${anchor.size}px`
      } else {
        style.height = `${anchor.size}px`
      }
      if (anchor.transform) {
        style.transform = anchor.transform
      }
    } else if (axis === 'x') {
      style.width = '0px'
    } else {
      style.height = '0px'
    }
  } else {
    style.top = '0'
    style.left = '0'
    if (anchor && anchor.contentWidth > 0 && anchor.contentHeight > 0) {
      style.width = `${anchor.contentWidth}px`
      style.height = `${anchor.contentHeight}px`
    }
    if (anchor?.clipPath) {
      style.clipPath = anchor.clipPath
    }
  }

  const moveTransition =
    mode === 'bar'
      ? axis === 'x'
        ? HORIZONTAL_BAR_MOVE_TRANSITION
        : VERTICAL_BAR_MOVE_TRANSITION
      : PILL_MOVE_TRANSITION

  if (!geometry.visible) {
    if (snapOpacity) {
      style.transition = 'none'
    } else if (preserveMoveTransition) {
      style.transition = `${moveTransition}, ${OPACITY_EXIT_TRANSITION}`
    } else {
      style.transition = OPACITY_EXIT_TRANSITION
    }
    return style
  }
  if (snapPosition && snapOpacity) {
    style.transition = 'none'
  } else if (snapPosition) {
    style.transition = OPACITY_ENTER_TRANSITION
  } else if (snapOpacity) {
    style.transition = moveTransition
  } else {
    style.transition = `${moveTransition}, ${OPACITY_ENTER_TRANSITION}`
  }

  return style
}
