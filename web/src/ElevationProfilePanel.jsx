import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildElevationProfile,
  buildLocalGradeProfile,
  summarizeTrack,
} from './elevationProfile.js'
import PanelResizeHandle from './PanelResizeHandle.jsx'

const CHART_MARGIN = { top: 14, right: 16, bottom: 30, left: 48 }
const INITIAL_CHART_SIZE = { width: 1000, height: 190 }
const COMPACT_TOOLTIP_MAX_WIDTH = 600

function formatDistance(distance) {
  return `${(distance / 1000).toFixed(2)} km`
}

function formatDistanceTick(distance, isEnd) {
  const value = (distance / 1000).toFixed(2)
  return isEnd ? `${value} km` : value
}

function formatElevation(elevation) {
  return `${Math.round(elevation)} m`
}

function formatGrade(gradePercent) {
  if (gradePercent === null || !Number.isFinite(gradePercent)) return '—'
  const sign = gradePercent > 0 ? '+' : ''
  return `${sign}${gradePercent.toFixed(1)}%`
}

function getClosestSample(samples, distance) {
  let lower = 0
  let upper = samples.length - 1

  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2)
    if (samples[middle].distance < distance) {
      lower = middle + 1
    } else {
      upper = middle
    }
  }

  if (lower === 0) return 0
  return distance - samples[lower - 1].distance <=
    samples[lower].distance - distance
    ? lower - 1
    : lower
}

function ProfileMetric({ label, value }) {
  return (
    <div className="elevation-profile-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

export default function ElevationProfilePanel({
  track,
  height,
  onHeightChange,
  onOccupiedHeightChange,
  isDrawingPath = false,
  onPreviousTrack,
  onNextTrack,
  trackList,
  activeTrackId,
  onSelectTrack,
  canUndoDrawingChange = false,
  canRedoDrawingChange = false,
  canSaveDrawing = false,
  drawingError = '',
  drawingMode = 'road',
  onChangeDrawingMode,
  onUndoDrawingChange,
  onRedoDrawingChange,
  onSaveDrawing,
  onExportDrawing,
  onClose,
  isCollapsible = false,
  onCenter,
  onHoverPoint,
}) {
  const chartRef = useRef(null)
  const panelRef = useRef(null)

  // Lets the map controls move above the panel, including its bottom margin.
  useEffect(() => {
    const panel = panelRef.current
    if (!panel || !onOccupiedHeightChange) return undefined
    const report = () => onOccupiedHeightChange(Math.round(panel.getBoundingClientRect().height) + 16)
    report()
    const observer = new ResizeObserver(report)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      onOccupiedHeightChange(0)
    }
  }, [onOccupiedHeightChange])
  const [chartSize, setChartSize] = useState(INITIAL_CHART_SIZE)
  const [hoveredIndex, setHoveredIndex] = useState(null)
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isTrackListOpen, setIsTrackListOpen] = useState(false)
  const [pointerPosition, setPointerPosition] = useState(null)
  const [isTouchInput, setIsTouchInput] = useState(false)
  const profile = useMemo(() => buildElevationProfile(track), [track])
  const localGradeProfile = useMemo(
    () => buildLocalGradeProfile(profile),
    [profile],
  )
  const statistics = useMemo(() => summarizeTrack(track), [track])
  const totalDistance = profile.at(-1)?.distance ?? 0
  const elevationRange = profile.reduce(
    (range, sample) => ({
      min: Math.min(range.min, sample.elevation),
      max: Math.max(range.max, sample.elevation),
    }),
    { min: Infinity, max: -Infinity },
  )
  const elevationSpan =
    profile.length > 0
      ? Math.max(1, elevationRange.max - elevationRange.min)
      : 1
  const elevationPadding = elevationSpan * 0.06
  const minElevation =
    profile.length > 0 ? elevationRange.min - elevationPadding : 0
  const maxElevation =
    profile.length > 0 ? elevationRange.max + elevationPadding : 1
  const plotWidth = Math.max(
    1,
    chartSize.width - CHART_MARGIN.left - CHART_MARGIN.right,
  )
  const plotHeight = Math.max(
    1,
    chartSize.height - CHART_MARGIN.top - CHART_MARGIN.bottom,
  )
  const xDistanceRange = Math.max(totalDistance, 1)

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return undefined

    const updateSize = () => {
      const bounds = chart.getBoundingClientRect()
      if (bounds.width === 0 || bounds.height === 0) return

      setChartSize((currentSize) =>
        Math.abs(currentSize.width - bounds.width) < 1 &&
        Math.abs(currentSize.height - bounds.height) < 1
          ? currentSize
          : { width: bounds.width, height: bounds.height },
      )
    }

    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(chart)
    return () => observer.disconnect()
  }, [])

  const getX = (distance) =>
    CHART_MARGIN.left + (distance / xDistanceRange) * plotWidth
  const getY = (elevation) =>
    CHART_MARGIN.top +
    ((maxElevation - elevation) / (maxElevation - minElevation)) * plotHeight

  const chartPoints = profile.map((sample) => ({
    x: getX(sample.distance),
    y: getY(sample.elevation),
  }))
  const chartSegments = chartPoints.reduce((segments, point, index) => {
    const segmentIndex = profile[index].segmentIndex
    const currentSegment = segments.at(-1)
    if (!currentSegment || currentSegment.segmentIndex !== segmentIndex) {
      segments.push({
        segmentIndex,
        color: profile[index].color,
        points: [point],
      })
    } else {
      currentSegment.points.push(point)
    }
    return segments
  }, [])
  const linePaths = chartSegments.map(
    ({ points }) =>
      points
        .map(
          (point, index) =>
            `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`,
        )
        .join(' '),
  )
  const areaPaths = chartSegments.map(({ points }, index) => {
    const linePath = linePaths[index]
    return points.length > 0
      ? `${linePath} L${points.at(-1).x},${chartSize.height - CHART_MARGIN.bottom} L${points[0].x},${chartSize.height - CHART_MARGIN.bottom} Z`
      : ''
  })
  const hikeTransitions = profile.reduce((transitions, sample, index) => {
    const previous = profile[index - 1]
    if (
      previous?.fileId &&
      sample.fileId &&
      previous.fileId !== sample.fileId
    ) {
      transitions.push({
        fileId: sample.fileId,
        x: chartPoints[index].x,
      })
    }
    return transitions
  }, [])
  const hoveredSample =
    hoveredIndex === null ? null : profile[hoveredIndex]
  const hoveredChartPoint =
    hoveredIndex === null ? null : chartPoints[hoveredIndex]
  const hoveredGrade =
    hoveredSample && localGradeProfile.length > 0
      ? localGradeProfile[
          getClosestSample(localGradeProfile, hoveredSample.distance)
        ].gradePercent
      : 0
  const isCompactTooltip =
    isTouchInput || chartSize.width <= COMPACT_TOOLTIP_MAX_WIDTH
  const showCompactTooltip = isCompactTooltip && hoveredSample !== null
  const trackName =
    track.displayName ||
    track.fileName.replace(/\.(geojson|json|gpx)$/i, '') ||
    track.fileName
  const showTrackList = Boolean(trackList?.length > 1 && onSelectTrack)

  const handlePointerMove = (event) => {
    if (profile.length === 0) return

    const isTouch = event.pointerType === 'touch'
    const svgBounds = event.currentTarget.getBoundingClientRect()
    const containerBounds = chartRef.current.getBoundingClientRect()
    const pointerX = (event.clientX - svgBounds.left) * chartSize.width / svgBounds.width
    const distanceRatio = Math.max(
      0,
      Math.min(
        1,
        (pointerX - CHART_MARGIN.left) / plotWidth,
      ),
    )
    const index = getClosestSample(profile, distanceRatio * totalDistance)
    setIsTouchInput(isTouch)
    setHoveredIndex(index)
    setPointerPosition({
      x: event.clientX - containerBounds.left,
      y: event.clientY - containerBounds.top,
    })
    onHoverPoint(profile[index].coordinates)
  }

  const handlePointerLeave = (event) => {
    if (event?.pointerType === 'touch') return

    setHoveredIndex(null)
    setPointerPosition(null)
    setIsTouchInput(false)
    onHoverPoint(null)
  }

  useEffect(() => {
    if (!isTouchInput) return undefined

    const handleOutsidePointerDown = (event) => {
      if (chartRef.current?.contains(event.target)) return

      setHoveredIndex(null)
      setPointerPosition(null)
      setIsTouchInput(false)
      onHoverPoint(null)
    }

    document.addEventListener('pointerdown', handleOutsidePointerDown, true)
    return () =>
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true)
  }, [isTouchInput, onHoverPoint])

  const tooltipWidth = Math.min(236, Math.max(0, chartSize.width - 16))
  const tooltipAnchorX = hoveredChartPoint?.x ?? pointerPosition?.x ?? 0
  const tooltipLeft =
    tooltipAnchorX > chartSize.width / 2
      ? Math.max(8, tooltipAnchorX - tooltipWidth - 12)
      : Math.min(
          chartSize.width - tooltipWidth - 8,
          Math.max(8, tooltipAnchorX + 12),
        )
  const tooltipTop =
    pointerPosition === null
      ? 0
      : Math.min(
          chartSize.height - 104,
          Math.max(4, pointerPosition.y - 84),
        )

  return (
    <section
      ref={panelRef}
      className={`elevation-profile-panel${isDrawingPath ? ' is-drawing' : ''}${showCompactTooltip ? ' has-compact-tooltip' : ''}${isCollapsible && isCollapsed ? ' is-collapsed' : ''}`}
      style={{
        '--track-color': track.color ?? '#d12f2f',
        ...(height === null
          ? {}
          : { '--elevation-profile-height': `${height}px` }),
      }}
      aria-labelledby="elevation-profile-title"
    >
      {onHeightChange && (
        <PanelResizeHandle
          axis="vertical"
          label="Redimensionner la hauteur du profil d’altitude"
          minSize={isDrawingPath ? 220 : showCompactTooltip ? 220 : 180}
          onResize={onHeightChange}
        />
      )}
      <header className="elevation-profile-header">
        <div className="elevation-profile-heading">
          <h2 id="elevation-profile-title" className={isDrawingPath ? 'sr-only' : undefined}>
            {isDrawingPath ? 'Tracé de randonnée' : 'Profil d’altitude'}
          </h2>
          {!isDrawingPath && showTrackList && (
            <button
              type="button"
              className="elevation-profile-track-name"
              title="Afficher les randonnées du groupe"
              aria-label={`Afficher les randonnées du groupe ${trackName}`}
              aria-expanded={isTrackListOpen}
              onClick={() => setIsTrackListOpen((isOpen) => !isOpen)}
            >
              {trackName}
            </button>
          )}
          {!isDrawingPath && !showTrackList && (
            <span className="elevation-profile-track-name is-static">
              {trackName}
            </span>
          )}
        </div>
        <div className="elevation-profile-header-actions">
          {onPreviousTrack && onNextTrack && (
            <>
              <button
                type="button"
                className="elevation-profile-header-action elevation-profile-navigation"
                aria-label="Profil précédent"
                title="Profil précédent"
                onClick={onPreviousTrack}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
              <button
                type="button"
                className="elevation-profile-header-action elevation-profile-navigation"
                aria-label="Profil suivant"
                title="Profil suivant"
                onClick={onNextTrack}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            </>
          )}
          {isDrawingPath && (
            <button
              type="button"
              role="switch"
              className="elevation-profile-mode"
              aria-checked={drawingMode === 'straight'}
              aria-label="Tracé en ligne droite"
              title={
                drawingMode === 'straight'
                  ? 'Ligne droite (cliquer pour suivre les routes)'
                  : 'Suit les routes (cliquer pour tracer en ligne droite)'
              }
              onClick={() =>
                onChangeDrawingMode?.(
                  drawingMode === 'straight' ? 'road' : 'straight',
                )
              }
            >
              <span className="elevation-profile-mode-thumb" aria-hidden="true" />
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="5" cy="19" r="2" />
                <circle cx="19" cy="5" r="2" />
                <path d="M7 19h6a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h6" />
              </svg>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="5" cy="19" r="2" />
                <circle cx="19" cy="5" r="2" />
                <path d="m6.5 17.5 11-11" />
              </svg>
            </button>
          )}
          {isDrawingPath && (
            <>
              <button
                type="button"
                className="elevation-profile-header-action"
                aria-label="Annuler la dernière modification"
                title="Annuler la dernière modification"
                disabled={!canUndoDrawingChange}
                onClick={onUndoDrawingChange}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m9 14-5-5 5-5M4 9h10a6 6 0 0 1 0 12h-2" />
                </svg>
              </button>
              <button
                type="button"
                className="elevation-profile-header-action"
                aria-label="Rétablir la dernière modification"
                title="Rétablir la dernière modification"
                disabled={!canRedoDrawingChange}
                onClick={onRedoDrawingChange}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12h2" />
                </svg>
              </button>
            </>
          )}
          {isDrawingPath && (
            <>
              <button
                type="button"
                className="elevation-profile-header-action"
                aria-label="Enregistrer la randonnée"
                title="Enregistrer la randonnée"
                disabled={!canSaveDrawing}
                onClick={onSaveDrawing}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 4h12l3 3v13H4V4h1Z" />
                  <path d="M8 4v6h8V4M8 20v-6h8v6" />
                </svg>
              </button>
              <button
                type="button"
                className="elevation-profile-header-action"
                aria-label="Exporter la randonnée"
                title="Exporter la randonnée"
                disabled={!canSaveDrawing}
                onClick={onExportDrawing}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 3v12m0 0 4-4m-4 4-4-4" />
                  <path d="M5 15v5h14v-5" />
                </svg>
              </button>
            </>
          )}
          {isCollapsible && (
            <button
              type="button"
              className="elevation-profile-close elevation-profile-collapse"
              aria-label={
                isCollapsed ? 'Déplier le profil d’altitude' : 'Replier le profil d’altitude'
              }
              aria-expanded={!isCollapsed}
              title={
                isCollapsed ? 'Déplier le profil d’altitude' : 'Replier le profil d’altitude'
              }
              onClick={() => {
                handlePointerLeave()
                setIsCollapsed((collapsed) => !collapsed)
              }}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={isCollapsed ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
              </svg>
            </button>
          )}
          {onClose && (
          <button
            type="button"
            className="elevation-profile-close"
            aria-label={
              isDrawingPath ? 'Quitter le traçage' : 'Fermer le profil d’altitude'
            }
            onClick={() => {
              handlePointerLeave()
              onClose()
            }}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
          )}
        </div>
      </header>
      {showTrackList && isTrackListOpen && (
        <div className="elevation-profile-track-list" role="menu">
          <button
            type="button"
            role="menuitem"
            className={`elevation-profile-track-option${activeTrackId === null ? ' is-active' : ''}`}
            onClick={() => {
              onSelectTrack(null)
              setIsTrackListOpen(false)
            }}
          >
            <span className="elevation-profile-total-dot" aria-hidden="true" />
            Total
          </button>
          {trackList.map((item) => {
            const itemName =
              item.displayName ||
              item.fileName?.replace(/\.(geojson|json|gpx)$/i, '') ||
              item.fileId
            return (
              <button
                key={item.fileId}
                type="button"
                role="menuitem"
                className={`elevation-profile-track-option${activeTrackId === item.fileId ? ' is-active' : ''}`}
                style={{ '--track-color': item.color }}
                onClick={() => {
                  onSelectTrack(item.fileId)
                  setIsTrackListOpen(false)
                }}
              >
                <span className="shared-hike-dot" aria-hidden="true" />
                {itemName}
              </button>
            )
          })}
        </div>
      )}

      {isDrawingPath && (
        <>
          <div
            className="elevation-profile-drawing-stats"
            role="group"
            aria-label="Statistiques du nouveau parcours"
          >
            <ProfileMetric
              label="Distance"
              value={formatDistance(statistics.distance)}
            />
            <ProfileMetric
              label="D+"
              value={formatElevation(statistics.ascent)}
            />
            <ProfileMetric
              label="D−"
              value={formatElevation(statistics.descent)}
            />
            <ProfileMetric
              label="Pente montée"
              value={formatGrade(statistics.averageUphillGrade)}
            />
            <ProfileMetric
              label="Pente descente"
              value={formatGrade(statistics.averageDownhillGrade)}
            />
          </div>
          {drawingError && (
            <p className="elevation-profile-drawing-error" role="status">
              {drawingError}
            </p>
          )}
        </>
      )}

      {showCompactTooltip && (
        <div className="elevation-profile-touch-tooltip" aria-hidden="true">
          <ProfileMetric
            label="Dist."
            value={formatDistance(hoveredSample.distance)}
          />
          <ProfileMetric
            label="Restant"
            value={formatDistance(totalDistance - hoveredSample.distance)}
          />
          <ProfileMetric
            label="Alt."
            value={formatElevation(hoveredSample.elevation)}
          />
          <ProfileMetric
            label="D+ cum."
            value={formatElevation(hoveredSample.ascent)}
          />
          <ProfileMetric
            label="D− cum."
            value={formatElevation(hoveredSample.descent)}
          />
          <ProfileMetric
            label="Pente"
            value={formatGrade(hoveredGrade)}
          />
        </div>
      )}

      <div className="elevation-profile-chart" ref={chartRef}>
        <svg
          className="elevation-profile-svg"
          viewBox={`0 0 ${chartSize.width} ${chartSize.height}`}
          role="img"
          aria-label={`Profil d’altitude sur ${formatDistance(totalDistance)}`}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerMove}
          onPointerLeave={handlePointerLeave}
        >
          {Array.from({ length: 5 }, (_, index) => {
            const ratio = index / 4
            const y = CHART_MARGIN.top + plotHeight * ratio
            const elevation =
              maxElevation - (maxElevation - minElevation) * ratio

            return (
              <g className="elevation-profile-grid" key={`y-${index}`}>
                <line
                  x1={CHART_MARGIN.left}
                  x2={chartSize.width - CHART_MARGIN.right}
                  y1={y}
                  y2={y}
                />
                <text x={CHART_MARGIN.left - 8} y={y + 4} textAnchor="end">
                  {formatElevation(elevation)}
                </text>
              </g>
            )
          })}

          {Array.from({ length: 5 }, (_, index) => {
            const ratio = index / 4
            const x = CHART_MARGIN.left + plotWidth * ratio

            return (
              <g className="elevation-profile-grid" key={`x-${index}`}>
                <line
                  x1={x}
                  x2={x}
                  y1={CHART_MARGIN.top}
                  y2={chartSize.height - CHART_MARGIN.bottom}
                />
                <text
                  x={x}
                  y={chartSize.height - 7}
                  textAnchor={
                    index === 0
                      ? 'start'
                      : index === 3 || index === 4
                        ? 'end'
                        : 'middle'
                  }
                >
                  {formatDistanceTick(totalDistance * ratio, index === 4)}
                </text>
              </g>
            )
          })}

          {areaPaths.map((path, index) => (
            <path
              className="elevation-profile-area"
              d={path}
              key={`area-${chartSegments[index].segmentIndex}`}
              style={
                chartSegments[index].color
                  ? { fill: chartSegments[index].color }
                  : undefined
              }
            />
          ))}
          {linePaths.map((path, index) => (
            <path
              className="elevation-profile-line"
              d={path}
              key={`line-${chartSegments[index].segmentIndex}`}
              style={
                chartSegments[index].color
                  ? { stroke: chartSegments[index].color }
                  : undefined
              }
            />
          ))}
          {hikeTransitions.map(({ fileId, x }) => (
            <g
              className="elevation-profile-transition"
              key={`transition-${fileId}-${x}`}
            >
              <line
                x1={x}
                x2={x}
                y1={CHART_MARGIN.top}
                y2={chartSize.height - CHART_MARGIN.bottom}
              />
              <path
                d={`M${x - 4},${CHART_MARGIN.top} L${x + 4},${CHART_MARGIN.top} L${x},${CHART_MARGIN.top + 6} Z`}
              />
            </g>
          ))}
          {chartPoints.length === 1 && (
            <circle
              className="elevation-profile-waypoint"
              cx={chartPoints[0].x}
              cy={chartPoints[0].y}
              r="4"
            />
          )}
          {hoveredSample && hoveredChartPoint && (
            <g className="elevation-profile-cursor" aria-hidden="true">
              <line
                x1={hoveredChartPoint.x}
                x2={hoveredChartPoint.x}
                y1={CHART_MARGIN.top}
                y2={chartSize.height - CHART_MARGIN.bottom}
              />
              <circle cx={hoveredChartPoint.x} cy={hoveredChartPoint.y} r="5" />
            </g>
          )}
        </svg>

        {hoveredSample && pointerPosition && !isCompactTooltip && (
          <div
            className="elevation-profile-tooltip"
            aria-hidden="true"
            style={{ left: `${tooltipLeft}px`, top: `${tooltipTop}px` }}
          >
            <ProfileMetric
              label="Distance"
              value={formatDistance(hoveredSample.distance)}
            />
            <ProfileMetric
              label="Restant"
              value={formatDistance(totalDistance - hoveredSample.distance)}
            />
            <ProfileMetric
              label="Altitude"
              value={formatElevation(hoveredSample.elevation)}
            />
            <ProfileMetric
              label="D+ cumulé"
              value={formatElevation(hoveredSample.ascent)}
            />
            <ProfileMetric
              label="D− cumulé"
              value={formatElevation(hoveredSample.descent)}
            />
            <ProfileMetric
              label="Pente locale (10 m)"
              value={formatGrade(hoveredGrade)}
            />
          </div>
        )}
      </div>
    </section>
  )
}
