import { useEffect, useMemo } from 'react'
import { Circle, CircleMarker, MapContainer, Popup, TileLayer, Tooltip, useMap } from 'react-leaflet'
import {
  CATEGORY_COLOR,
  CATEGORY_ICON,
  CATEGORY_LABEL,
  STATUS_LABEL,
  type Cluster,
  type Complaint,
} from '../types'

const BENGALURU: [number, number] = [12.9716, 77.5946]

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
}

/**
 * Leaflet + OpenStreetMap map of civic tickets.
 *
 * Only tickets that actually carry coordinates are plotted. A ticket reported
 * in words alone is listed as "not on the map" rather than being dropped on a
 * guessed landmark.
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
}: MapViewProps) {
  const located = useMemo(
    () => complaints.filter((c) => c.latitude != null && c.longitude != null),
    [complaints],
  )
  const unlocated = complaints.length - located.length

  const center = useMemo<[number, number]>(() => {
    if (focus) return [focus.latitude, focus.longitude]
    if (located.length > 0) {
      const lat = located.reduce((sum, c) => sum + (c.latitude ?? 0), 0) / located.length
      const lon = located.reduce((sum, c) => sum + (c.longitude ?? 0), 0) / located.length
      return [lat, lon]
    }
    return BENGALURU
  }, [focus, located])

  return (
    <div className={`relative overflow-hidden border border-white/10 ${className}`} style={{ height }}>
      <MapContainer center={center} zoom={focus ? 17 : 12} className="h-full w-full" scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
        />

        <Recenter center={center} zoom={focus ? 17 : undefined} />

        {/* Duplicate clusters: the 30 m circle that groups the reports. */}
        {clusters.map((cluster) => (
          <Circle
            key={cluster.id}
            center={[cluster.centroid_latitude, cluster.centroid_longitude]}
            radius={cluster.radius_meters}
            pathOptions={{
              color: cluster.merged ? '#22c55e' : '#f59f1a',
              weight: 1.5,
              dashArray: cluster.merged ? undefined : '5 4',
              fillColor: cluster.merged ? '#22c55e' : '#f59f1a',
              fillOpacity: 0.1,
            }}
          >
            <Tooltip direction="top" offset={[0, -4]}>
              {cluster.member_count} reports within {cluster.radius_meters} m ·{' '}
              {cluster.merged ? 'merged' : 'awaiting review'}
            </Tooltip>
          </Circle>
        ))}

        {/* The point the citizen just shared, with its accuracy radius. */}
        {focus && focusRadius ? (
          <Circle
            center={[focus.latitude, focus.longitude]}
            radius={focusRadius}
            pathOptions={{ color: '#60a5fa', weight: 1.5, fillColor: '#60a5fa', fillOpacity: 0.12 }}
          />
        ) : null}

        {located.map((complaint) => {
          const isSelected = complaint.id === selectedId
          const isDuplicate = complaint.is_duplicate_of != null
          return (
            <CircleMarker
              key={complaint.id}
              center={[complaint.latitude as number, complaint.longitude as number]}
              radius={isSelected ? 11 : 7}
              pathOptions={{
                color: isSelected ? '#ffffff' : CATEGORY_COLOR[complaint.category],
                weight: isSelected ? 3 : 2,
                fillColor: CATEGORY_COLOR[complaint.category],
                fillOpacity: complaint.status === 'resolved' ? 0.25 : isDuplicate ? 0.45 : 0.85,
              }}
              eventHandlers={{ click: () => onSelect?.(complaint) }}
            >
              <Popup>
                <div className="space-y-1">
                  <div className="font-semibold">
                    {CATEGORY_ICON[complaint.category]} {complaint.ticket_id}
                  </div>
                  <div className="text-slate-300">{CATEGORY_LABEL[complaint.category]}</div>
                  <div>{STATUS_LABEL[complaint.status]}</div>
                  {complaint.location_text && (
                    <div className="text-slate-400">As described: {complaint.location_text}</div>
                  )}
                  {isDuplicate && <div className="text-saffron-300">Marked duplicate after cluster merge</div>}
                </div>
              </Popup>
            </CircleMarker>
          )
        })}
      </MapContainer>

      <div className="pointer-events-none absolute bottom-2 left-2 z-[400] border border-white/10 bg-ink-980/85 px-2.5 py-1.5 text-[10px] text-slate-300">
        <div className="flex items-center gap-3">
          {(Object.keys(CATEGORY_LABEL) as Array<keyof typeof CATEGORY_LABEL>).map((category) => (
            <span key={category} className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLOR[category] }} />
              {CATEGORY_LABEL[category]}
            </span>
          ))}
        </div>
        {unlocated > 0 && (
          <div className="mt-1 text-saffron-300">
            {unlocated} ticket{unlocated === 1 ? '' : 's'} described in words only, not on the map
          </div>
        )}
      </div>
    </div>
  )
}

/** Keeps the view in step with the selected ticket without remounting the map. */
function Recenter({ center, zoom }: { center: [number, number]; zoom?: number }) {
  const map = useMap()
  useEffect(() => {
    map.flyTo(center, zoom ?? map.getZoom(), { duration: 0.6 })
  }, [center[0], center[1], zoom, map])
  return null
}
