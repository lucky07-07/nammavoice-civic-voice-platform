import { useEffect, useMemo, useState } from 'react'
import { Circle, CircleMarker, MapContainer, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import {
  CATEGORY_COLOR,
  CATEGORY_LABEL,
  STATUS_LABEL,
  type Category,
  type Cluster,
  type Complaint,
} from '../types'

const BENGALURU: [number, number] = [12.9716, 77.5946]

// Standard OpenStreetMap tiles: free, no key, attribution kept. CARTO's
// light basemap serves placeholder tiles without an account, so the palette
// work is done in CSS instead (see .leaflet-tile-pane in index.css), which
// also keeps the map in step with the page if the palette ever changes.
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

/** Severity decides how much room a ticket takes on the map. */
const SEVERITY_RADIUS: Record<string, number> = { low: 6, medium: 8, high: 11 }

interface MapViewProps {
  complaints: Complaint[]
  clusters?: Cluster[]
  selectedId?: string | null
  onSelect?: (complaint: Complaint) => void
  focus?: { latitude: number; longitude: number } | null
  /** Radius circle drawn around the focus point, in metres. */
  focusRadius?: number
  height?: string
  className?: string
  /** Show the legend, the category filters and the live counts. */
  interactive?: boolean
}

/**
 * The map of civic tickets.
 *
 * Everything on it is driven by the data rather than drawn the same size:
 * colour is the category, radius is the severity, a resolved ticket fades
 * back, and a duplicate is drawn hollow. The legend doubles as a filter, and
 * the counts beside it follow whatever is currently shown.
 *
 * Only tickets that actually carry coordinates are plotted. One described in
 * words alone is counted as "not on the map" rather than dropped on a guess.
 */
export default function MapView({
  complaints,
  clusters = [],
  selectedId = null,
  onSelect,
  focus = null,
  focusRadius,
  height = '420px',
  className = '',
  interactive = false,
}: MapViewProps) {
  const [hidden, setHidden] = useState<Set<Category>>(new Set())

  const visible = useMemo(
    () => complaints.filter((complaint) => !hidden.has(complaint.category)),
    [complaints, hidden],
  )
  const located = useMemo(
    () => visible.filter((c) => c.latitude != null && c.longitude != null),
    [visible],
  )
  const unlocated = visible.length - located.length

  const counts = useMemo(() => {
    const result: Record<Category, number> = {
      pothole_road_damage: 0,
      garbage_overflow: 0,
      streetlight_failure: 0,
    }
    for (const complaint of complaints) result[complaint.category] += 1
    return result
  }, [complaints])

  const center = useMemo<[number, number]>(() => {
    if (focus) return [focus.latitude, focus.longitude]
    if (located.length > 0) {
      const lat = located.reduce((sum, c) => sum + (c.latitude ?? 0), 0) / located.length
      const lon = located.reduce((sum, c) => sum + (c.longitude ?? 0), 0) / located.length
      return [lat, lon]
    }
    return BENGALURU
  }, [focus, located])

  const toggle = (category: Category) =>
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })

  return (
    <div className={`relative overflow-hidden border border-ink/[0.12] ${className}`} style={{ height }}>
      <MapContainer center={center} zoom={focus ? 17 : 12} className="h-full w-full" scrollWheelZoom>
        <TileLayer attribution={TILE_ATTRIBUTION} url={TILE_URL} maxZoom={19} />

        <Frame points={located} focus={focus} />

        {/* Duplicate clusters: the 30 m circle that groups the reports. */}
        {clusters.map((cluster) => (
          <Circle
            key={cluster.id}
            center={[cluster.centroid_latitude, cluster.centroid_longitude]}
            radius={cluster.radius_meters}
            pathOptions={{
              color: cluster.merged ? '#44683d' : '#b2543a',
              weight: 1.25,
              dashArray: cluster.merged ? undefined : '4 4',
              fillColor: cluster.merged ? '#44683d' : '#b2543a',
              fillOpacity: 0.08,
            }}
          >
            <Tooltip direction="top" offset={[0, -4]}>
              {cluster.member_count} reports within {cluster.radius_meters} m ·{' '}
              {cluster.merged ? 'merged' : 'awaiting review'}
            </Tooltip>
          </Circle>
        ))}

        {focus && focusRadius ? (
          <Circle
            center={[focus.latitude, focus.longitude]}
            radius={focusRadius}
            pathOptions={{ color: '#7d6aa8', weight: 1.25, fillColor: '#7d6aa8', fillOpacity: 0.1 }}
          />
        ) : null}

        {located.map((complaint) => {
          const isSelected = complaint.id === selectedId
          const isDuplicate = complaint.is_duplicate_of != null
          const isResolved = complaint.status === 'resolved'
          const colour = CATEGORY_COLOR[complaint.category]
          return (
            <CircleMarker
              key={complaint.id}
              center={[complaint.latitude as number, complaint.longitude as number]}
              radius={(SEVERITY_RADIUS[complaint.severity] ?? 8) + (isSelected ? 4 : 0)}
              pathOptions={{
                color: isSelected ? '#23281f' : colour,
                weight: isSelected ? 2.5 : isDuplicate ? 1.5 : 1,
                // Resolved fades back, a duplicate is drawn hollow, and a live
                // ticket is solid: the map says what needs doing.
                fillColor: colour,
                fillOpacity: isResolved ? 0.14 : isDuplicate ? 0.3 : 0.75,
                dashArray: isDuplicate ? '3 3' : undefined,
              }}
              eventHandlers={{ click: () => onSelect?.(complaint) }}
            >
              <Tooltip direction="top" offset={[0, -6]} opacity={1}>
                <span className="font-mono">{complaint.ticket_id}</span> · {STATUS_LABEL[complaint.status]}
              </Tooltip>
              <Popup>
                <div className="space-y-1">
                  <div className="font-mono font-semibold">{complaint.ticket_id}</div>
                  <div className="text-ink-muted">
                    {CATEGORY_LABEL[complaint.category]} · severity {complaint.severity}
                  </div>
                  <div>{STATUS_LABEL[complaint.status]}</div>
                  {complaint.location_text && (
                    <div className="text-ink-faint">As described: {complaint.location_text}</div>
                  )}
                  {isDuplicate && <div className="text-clay">Merged into an earlier ticket</div>}
                </div>
              </Popup>
            </CircleMarker>
          )
        })}
      </MapContainer>

      {/* The legend is also the filter, and the bars follow what it shows. */}
      <div className="pointer-events-auto absolute bottom-2 left-2 z-[400] max-w-[15rem] border border-ink/[0.12] bg-canvas/92 px-2.5 py-2 text-[11px] text-ink-muted backdrop-blur-[2px]">
        <ul className="space-y-1.5">
          {(Object.keys(CATEGORY_LABEL) as Category[]).map((category) => {
            const off = hidden.has(category)
            const count = counts[category]
            const share = complaints.length > 0 ? count / complaints.length : 0
            return (
              <li key={category}>
                <button
                  type="button"
                  disabled={!interactive}
                  onClick={() => toggle(category)}
                  title={interactive ? 'Show or hide this category' : undefined}
                  className={`flex w-full items-center gap-2 text-left transition-opacity ${
                    off ? 'opacity-40' : ''
                  } ${interactive ? 'hover:opacity-100' : 'cursor-default'}`}
                >
                  <span
                    className="h-2 w-2 shrink-0"
                    style={{
                      background: off ? 'transparent' : CATEGORY_COLOR[category],
                      boxShadow: `inset 0 0 0 1px ${CATEGORY_COLOR[category]}`,
                    }}
                  />
                  <span className="flex-1 truncate">{CATEGORY_LABEL[category]}</span>
                  <span className="font-mono">{count}</span>
                </button>
                {interactive && (
                  // A live bar per category: the plot moves with the filter.
                  <span
                    className="mt-1 block h-px"
                    style={{
                      width: `${Math.max(2, share * 100)}%`,
                      background: CATEGORY_COLOR[category],
                      opacity: off ? 0.25 : 0.9,
                    }}
                  />
                )}
              </li>
            )
          })}
        </ul>
        <p className="mt-2 border-t border-ink/[0.12] pt-1.5">
          <span className="font-mono">{located.length}</span> on the map
          {unlocated > 0 && <span className="text-clay"> · {unlocated} described in words only</span>}
        </p>
      </div>
    </div>
  )
}

/**
 * Keeps the view on the data: flies to a focus point when there is one, and
 * otherwise fits every plotted ticket into the frame.
 */
function Frame({
  points,
  focus,
}: {
  points: Complaint[]
  focus: { latitude: number; longitude: number } | null
}) {
  const map = useMap()
  const signature = points.map((point) => point.id).join(',')

  useEffect(() => {
    if (focus) {
      map.flyTo([focus.latitude, focus.longitude], 17, { duration: 0.7 })
      return
    }
    if (points.length === 0) return
    const bounds = points.map(
      (point) => [point.latitude as number, point.longitude as number] as [number, number],
    )
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15, animate: true })
  }, [signature, focus?.latitude, focus?.longitude, map])

  return null
}
