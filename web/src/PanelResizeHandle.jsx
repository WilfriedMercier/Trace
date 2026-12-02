import { useEffect, useRef, useState } from 'react'

function getSizeLimits(handle, axis, minSize, maxSize) {
  const panel = handle.parentElement
  const container = panel?.parentElement
  if (!panel || !container) return { min: minSize, max: maxSize }

  const panelBounds = panel.getBoundingClientRect()
  const containerBounds = container.getBoundingClientRect()
  const isHorizontal = axis === 'horizontal'
  const minInset =
    Number.parseFloat(
      getComputedStyle(panel).getPropertyValue(
        isHorizontal
          ? '--horizontal-resize-min-left'
          : '--vertical-resize-min-top',
      ),
    ) || 0
  const availableSize = isHorizontal
    ? panelBounds.right - containerBounds.left - minInset
    : panelBounds.bottom - containerBounds.top - minInset
  const cssMaxSize = isHorizontal
    ? Number.POSITIVE_INFINITY
    : Number.parseFloat(getComputedStyle(panel).maxHeight)
  const max = Math.min(
    maxSize,
    availableSize,
    Number.isFinite(cssMaxSize) ? cssMaxSize : Number.POSITIVE_INFINITY,
  )

  return { min: Math.min(minSize, max), max }
}

function clampSize(size, limits) {
  return Math.max(limits.min, Math.min(limits.max, size))
}

export default function PanelResizeHandle({
  axis,
  label,
  minSize,
  maxSize = Number.POSITIVE_INFINITY,
  onResize,
}) {
  const dragRef = useRef(null)
  const handleRef = useRef(null)
  const [measurements, setMeasurements] = useState(null)

  useEffect(() => {
    const handle = handleRef.current
    const panel = handle?.parentElement
    if (!handle || !panel) return undefined

    const updateMeasurements = () => {
      if (!handle.isConnected || !panel.isConnected) return

      const limits = getSizeLimits(handle, axis, minSize, maxSize)
      setMeasurements({
        value: Math.round(
          panel.getBoundingClientRect()[
            axis === 'horizontal' ? 'width' : 'height'
          ],
        ),
        min: Math.round(limits.min),
        max: Math.round(limits.max),
      })
    }

    updateMeasurements()
    const observer = new ResizeObserver(updateMeasurements)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [axis, maxSize, minSize])

  const handlePointerDown = (event) => {
    if (event.button !== 0) return

    const panel = event.currentTarget.parentElement
    if (!panel) return

    event.preventDefault()
    event.stopPropagation()
    const isHorizontal = axis === 'horizontal'
    dragRef.current = {
      pointerId: event.pointerId,
      edge: panel.getBoundingClientRect()[isHorizontal ? 'right' : 'bottom'],
      limits: getSizeLimits(event.currentTarget, axis, minSize, maxSize),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event) => {
    if (dragRef.current?.pointerId !== event.pointerId) return

    event.preventDefault()
    const pointerPosition =
      axis === 'horizontal' ? event.clientX : event.clientY
    onResize(
      clampSize(
        dragRef.current.edge - pointerPosition,
        dragRef.current.limits,
      ),
    )
  }

  const handleKeyDown = (event) => {
    const panel = event.currentTarget.parentElement
    if (!panel) return

    const limits = getSizeLimits(event.currentTarget, axis, minSize, maxSize)
    const isHorizontal = axis === 'horizontal'
    const size = panel.getBoundingClientRect()[isHorizontal ? 'width' : 'height']
    const step = event.shiftKey ? 50 : 20
    let nextSize

    if (
      (isHorizontal && event.key === 'ArrowLeft') ||
      (!isHorizontal && event.key === 'ArrowUp')
    ) {
      nextSize = size + step
    } else if (
      (isHorizontal && event.key === 'ArrowRight') ||
      (!isHorizontal && event.key === 'ArrowDown')
    ) {
      nextSize = size - step
    } else if (event.key === 'Home') {
      nextSize = limits.min
    } else if (event.key === 'End') {
      nextSize = limits.max
    } else {
      return
    }

    event.preventDefault()
    onResize(clampSize(nextSize, limits))
  }

  return (
    <div
      ref={handleRef}
      className={`panel-resize-handle panel-resize-handle-${axis}`}
      role="separator"
      aria-orientation={axis === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={measurements?.value}
      aria-valuemin={measurements?.min ?? minSize}
      aria-valuemax={measurements?.max}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => {
        dragRef.current = null
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
      onKeyDown={handleKeyDown}
    />
  )
}
