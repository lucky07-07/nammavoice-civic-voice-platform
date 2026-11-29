import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '../lib/api'
import {
  CATEGORY_COLOR,
  CATEGORY_LABEL,
  DEPARTMENT_LABEL,
  LANGUAGE_LABEL,
  STATUS_LABEL,
  STATUS_ORDER,
  type Capabilities,
  type Category,
  type Cluster,
  type ClusterDetail,
  type Complaint,
  type DashboardStats,
  type Status,
  type VolumePoint,
} from '../types'
import MapView from './MapView'

interface Props {
  capabilities: Capabilities | null
}

/**
 * The department desk. Same visual language as the citizen side: figures and
 * records on paper, separated by hairlines, with no panel chrome and one
 * accent. A dashboard is still a document.
 */
export default function AdminDashboard({ capabilities }: Props) {
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [volume, setVolume] = useState<VolumePoint[]>([])
  const [complaints, setComplaints] = useState<Complaint[]>([])
  const [clusters, setClusters] = useState<Cluster[]>([])
  const [selected, setSelected] = useState<Complaint | null>(null)
  const [openCluster, setOpenCluster] = useState<ClusterDetail | null>(null)
  const [category, setCategory] = useState<Category | ''>('')
  const [status, setStatus] = useState<Status | ''>('')
  const [search, setSearch] = useState('')
  const [hideDuplicates, setHideDuplicates] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [statsValue, complaintsValue, clustersValue, volumeValue] = await Promise.all([
        api.stats(),
        api.complaints({
          category: category || undefined,
          status: status || undefined,
          search: search || undefined,
          exclude_duplicates: hideDuplicates || undefined,
          limit: 200,
        }),
        api.clusters(),
        api.volume(8),
      ])
      setStats(statsValue)
      setVolume(volumeValue)
      setComplaints(complaintsValue)
      setClusters(clustersValue)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof ApiError ? loadError.message : 'Could not load the desk.')
    } finally {
      setLoading(false)
    }
  }, [category, status, search, hideDuplicates])

  useEffect(() => {
    void load()
  }, [load])

  const advance = async (complaint: Complaint, next: Status) => {
    try {
      const updated = await api.updateStatus(complaint.id, next, 'Updated from the department desk')
      setSelected(updated)
      setFlash(`${updated.ticket_id} is now ${STATUS_LABEL[updated.status].toLowerCase()}.`)
      await load()
    } catch (statusError) {
      setError(statusError instanceof ApiError ? statusError.message : 'Could not update the status.')
    }
  }

  const mergeCluster = async (cluster: ClusterDetail, primaryId: string) => {
    try {
      const merged = await api.mergeCluster(
        cluster.id,
        primaryId,
        'Confirmed as one physical problem from the department desk',
      )
      setOpenCluster(merged)
      setFlash(`Merged ${merged.member_count} reports into one job.`)
      await load()
    } catch (mergeError) {
      setError(mergeError instanceof ApiError ? mergeError.message : 'Could not merge the cluster.')
    }
  }

  const openClusterById = async (id: string) => {
    try {
      setOpenCluster(await api.cluster(id))
    } catch (clusterError) {
      setError(clusterError instanceof ApiError ? clusterError.message : 'Could not open the cluster.')
    }
  }

  const unmerged = useMemo(() => clusters.filter((cluster) => !cluster.merged), [clusters])
  const radius = capabilities?.duplicate_radius_meters ?? 30

  return (
    <div className="space-y-14">
      <Figures stats={stats} loading={loading} />

      <Attention complaints={complaints} onOpen={setSelected} />

      {error && <p className="text-sm text-clay">{error}</p>}
      {flash && !error && <p className="text-sm text-leaf-200">{flash}</p>}

      {unmerged.length > 0 && (
        <section>
          <p className="label">
            {unmerged.length} cluster{unmerged.length === 1 ? '' : 's'} awaiting a decision
          </p>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">
            Reports of the same category within {radius} m of each other. Merging leaves the department one
            job and every citizen their own ticket.
          </p>
          <ul className="mt-4">
            {unmerged.map((cluster) => (
              <li key={cluster.id} className="rule">
                <button
                  type="button"
                  onClick={() => void openClusterById(cluster.id)}
                  className="group flex w-full flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 text-left"
                >
                  <span className="text-sm text-ink group-hover:text-leaf-200">
                    {CATEGORY_LABEL[cluster.category]}
                  </span>
                  <span className="font-mono text-[13px] text-ink-faint">
                    {cluster.centroid_latitude.toFixed(5)}, {cluster.centroid_longitude.toFixed(5)}
                  </span>
                  <span className="text-sm text-clay">{cluster.member_count} reports</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <Select label="category" value={category} onChange={(value) => setCategory(value as Category | '')}>
            <option value="">all</option>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((value) => (
              <option key={value} value={value}>
                {CATEGORY_LABEL[value]}
              </option>
            ))}
          </Select>
          <Select label="status" value={status} onChange={(value) => setStatus(value as Status | '')}>
            <option value="">all</option>
            {STATUS_ORDER.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABEL[value]}
              </option>
            ))}
          </Select>
          <label className="min-w-[14rem] flex-1">
            <span className="label">search</span>
            <input
              className="field mt-1"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ticket, place, ward or words"
            />
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-leaf-300"
              checked={hideDuplicates}
              onChange={(event) => setHideDuplicates(event.target.checked)}
            />
            hide merged duplicates
          </label>
        </div>
      </section>

      <section className="grid gap-8 lg:grid-cols-2">
        <MapView
          complaints={complaints}
          clusters={clusters}
          selectedId={selected?.id ?? null}
          onSelect={setSelected}
          focus={
            selected?.latitude != null && selected?.longitude != null
              ? { latitude: selected.latitude, longitude: selected.longitude }
              : null
          }
          height="460px"
          interactive
        />

        <div>
          <p className="label">
            {complaints.length} ticket{complaints.length === 1 ? '' : 's'}
            {loading ? ' · loading' : ''}
          </p>
          <ul className="mt-3 max-h-[420px] overflow-y-auto pr-2">
            {complaints.map((complaint) => (
              <li key={complaint.id} className="rule">
                <button
                  type="button"
                  onClick={() => setSelected(complaint)}
                  className={`w-full py-3 text-left transition ${
                    selected?.id === complaint.id ? 'text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <span className="font-mono text-xs text-leaf-300">{complaint.ticket_id}</span>
                    <span className="text-xs" style={{ color: CATEGORY_COLOR[complaint.category] }}>
                      {CATEGORY_LABEL[complaint.category]}
                    </span>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm">{complaint.summary_en}</span>
                  <span className="mt-1 block text-[13px] text-ink-faint">
                    {STATUS_LABEL[complaint.status]} · {LANGUAGE_LABEL[complaint.language]}
                    {complaint.is_code_mixed ? ' + English' : ''}
                    {complaint.cluster_id ? ' · clustered' : ''}
                    {complaint.is_duplicate_of ? ' · duplicate' : ''}
                    {complaint.latitude == null ? ' · no coordinates' : ''}
                  </span>
                </button>
              </li>
            ))}
            {!loading && complaints.length === 0 && (
              <li className="py-8 text-sm text-ink-faint">
                Nothing matches. Seed the demo data with python -m app.seed.
              </li>
            )}
          </ul>
        </div>
      </section>

      {selected && (
        <Ticket
          complaint={selected}
          onClose={() => setSelected(null)}
          onAdvance={(next) => void advance(selected, next)}
          onOpenCluster={() => selected.cluster_id && void openClusterById(selected.cluster_id)}
        />
      )}

      {openCluster && (
        <ClusterPanel
          cluster={openCluster}
          radius={radius}
          onClose={() => setOpenCluster(null)}
          onMerge={(primaryId) => void mergeCluster(openCluster, primaryId)}
        />
      )}

      {stats && <Breakdown stats={stats} volume={volume} />}
    </div>
  )
}

/** The figures, set as figures: large numerals, the label underneath. */
function Figures({ stats, loading }: { stats: DashboardStats | null; loading: boolean }) {
  const open = stats ? stats.total - (stats.by_status.resolved ?? 0) : 0
  const figures = [
    { value: stats?.total ?? 0, label: 'tickets' },
    { value: open, label: 'open' },
    { value: stats?.by_status.resolved ?? 0, label: 'resolved' },
    { value: stats?.open_clusters ?? 0, label: 'clusters to review' },
    { value: stats?.duplicates_suppressed ?? 0, label: 'duplicates folded' },
    { value: stats ? `${Math.round(stats.resolution_rate * 100)}%` : '0%', label: 'resolution rate' },
  ]
  return (
    <section className="grid grid-cols-2 gap-x-8 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
      {figures.map((figure) => (
        <div key={figure.label}>
          <p className="display text-[34px] leading-none">{loading && !stats ? '—' : figure.value}</p>
          <p className="label mt-2">{figure.label}</p>
        </div>
      ))}
    </section>
  )
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: React.ReactNode
}) {
  return (
    <label className="min-w-[10rem]">
      <span className="label">{label}</span>
      <select className="field mt-1" value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  )
}

function Breakdown({ stats, volume }: { stats: DashboardStats; volume: VolumePoint[] }) {
  const max = Math.max(1, ...Object.values(stats.by_status))
  return (
    <div className="space-y-12">
      <section className="grid gap-12 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <CategoryDonut stats={stats} />
        <VolumeChart points={volume} />
      </section>

      <section className="grid gap-12 lg:grid-cols-2">
        <div>
          <p className="label">by status</p>
          <ul className="mt-3">
            {STATUS_ORDER.map((status) => {
              const count = stats.by_status[status] ?? 0
              return (
                <li key={status} className="rule py-2.5">
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <span className="text-ink-muted">{STATUS_LABEL[status]}</span>
                    <span className="font-mono text-ink">{count}</span>
                  </div>
                  {/* A measured line, not a progress bar: it is a quantity. */}
                  <div className="mt-1.5 h-px bg-leaf-300" style={{ width: `${(count / max) * 100}%` }} />
                </li>
              )
            })}
          </ul>
        </div>
        <div>
          <p className="label">by department</p>
          <ul className="mt-3">
            {(Object.keys(DEPARTMENT_LABEL) as Array<keyof typeof DEPARTMENT_LABEL>).map((department) => (
              <li
                key={department}
                className="rule flex items-baseline justify-between gap-4 py-2.5 text-sm"
              >
                <span className="text-ink-muted">{DEPARTMENT_LABEL[department]}</span>
                <span className="font-mono text-ink">{stats.by_department[department] ?? 0}</span>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-[13px] leading-relaxed text-ink-faint">
            Every ticket carries {stats.submission_channel}.
          </p>
        </div>
      </section>
    </div>
  )
}

/**
 * The oldest tickets still waiting, with how long they have waited.
 *
 * The ticket list is ordered newest first, which is the wrong end for a
 * department: this surfaces what has been sitting longest.
 */
function Attention({
  complaints,
  onOpen,
}: {
  complaints: Complaint[]
  onOpen: (complaint: Complaint) => void
}) {
  const waiting = complaints
    .filter((complaint) => complaint.status !== 'resolved' && complaint.is_duplicate_of == null)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .slice(0, 4)

  if (waiting.length === 0) return null
  const now = Date.now()

  return (
    <section>
      <p className="label">waiting longest</p>
      <ul className="mt-3 grid gap-x-10 sm:grid-cols-2">
        {waiting.map((complaint) => {
          const hours = Math.max(0, Math.round((now - new Date(complaint.created_at).getTime()) / 3600000))
          const age = hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`
          return (
            <li key={complaint.id} className="rule">
              <button
                type="button"
                onClick={() => onOpen(complaint)}
                className="group flex w-full items-baseline justify-between gap-4 py-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink group-hover:text-leaf-200">
                    {CATEGORY_LABEL[complaint.category]}
                    <span className="text-ink-faint"> · {complaint.ward ?? 'ward not stated'}</span>
                  </span>
                  <span className="mt-0.5 block font-mono text-[13px] text-ink-faint">
                    {complaint.ticket_id} · {STATUS_LABEL[complaint.status]}
                  </span>
                </span>
                <span
                  className={`shrink-0 font-mono text-sm ${hours >= 72 ? 'text-clay' : 'text-ink-muted'}`}
                  title="Time since the citizen reported it"
                >
                  {age}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Tickets by category, as a ring.
 *
 * Drawn with stroke dash offsets on one circle rather than arc paths: fewer
 * moving parts, and no charting library for three numbers.
 */
function CategoryDonut({ stats }: { stats: DashboardStats }) {
  const [hovered, setHovered] = useState<Category | null>(null)
  const categories = Object.keys(CATEGORY_LABEL) as Category[]
  const total = categories.reduce((sum, category) => sum + (stats.by_category[category] ?? 0), 0)
  const RADIUS = 52
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS

  let offset = 0
  const segments = categories.map((category) => {
    const value = stats.by_category[category] ?? 0
    const share = total > 0 ? value / total : 0
    const segment = {
      category,
      value,
      share,
      dash: share * CIRCUMFERENCE,
      offset,
    }
    offset += share * CIRCUMFERENCE
    return segment
  })

  return (
    <div>
      <p className="label">by category</p>
      <div className="mt-4 flex items-center gap-6">
        <svg viewBox="0 0 140 140" className="h-[140px] w-[140px] shrink-0" role="img" aria-label="Tickets by category">
          <circle cx="70" cy="70" r={RADIUS} fill="none" stroke="#d9d1ba" strokeWidth="14" />
          {segments.map((segment) =>
            segment.value === 0 ? null : (
              <circle
                key={segment.category}
                cx="70"
                cy="70"
                r={RADIUS}
                fill="none"
                stroke={CATEGORY_COLOR[segment.category]}
                // The hovered arc thickens and the rest step back, so the
                // pointer answers "which slice is that?" without a tooltip.
                strokeWidth={hovered === segment.category ? 19 : 14}
                opacity={hovered && hovered !== segment.category ? 0.35 : 1}
                style={{ transition: 'stroke-width 160ms ease, opacity 160ms ease', cursor: 'var(--cursor-ring)' }}
                onMouseEnter={() => setHovered(segment.category)}
                onMouseLeave={() => setHovered(null)}
                // Each segment is one dash of its own length, pushed around
                // the ring by everything before it.
                strokeDasharray={`${segment.dash} ${CIRCUMFERENCE - segment.dash}`}
                strokeDashoffset={-segment.offset}
                transform="rotate(-90 70 70)"
              />
            ),
          )}
          <text x="70" y="68" textAnchor="middle" className="fill-ink" style={{ fontSize: 26, fontWeight: 300 }}>
            {hovered ? (stats.by_category[hovered] ?? 0) : total}
          </text>
          <text x="70" y="84" textAnchor="middle" className="fill-ink-faint" style={{ fontSize: 9, letterSpacing: 1.6 }}>
            {hovered ? CATEGORY_LABEL[hovered].split(' ')[0]?.toUpperCase() : 'TICKETS'}
          </text>
        </svg>

        <ul className="min-w-0 space-y-2 text-sm">
          {segments.map((segment) => (
            <li
              key={segment.category}
              onMouseEnter={() => setHovered(segment.category)}
              onMouseLeave={() => setHovered(null)}
              className={`flex items-baseline gap-2.5 transition-opacity ${
                hovered && hovered !== segment.category ? 'opacity-45' : ''
              }`}
            >
              <span
                className="h-2 w-2 shrink-0 translate-y-[-1px]"
                style={{ background: CATEGORY_COLOR[segment.category] }}
              />
              <span className="min-w-0 flex-1 truncate text-ink-muted">
                {CATEGORY_LABEL[segment.category]}
              </span>
              <span className="font-mono text-ink">{segment.value}</span>
              <span className="w-10 text-right font-mono text-[13px] text-ink-faint">
                {Math.round(segment.share * 100)}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Reports per month, resolved stacked under still-open. */
function VolumeChart({ points }: { points: VolumePoint[] }) {
  const [hovered, setHovered] = useState<string | null>(null)
  if (points.length === 0) return null
  const reading = points.find((point) => point.month === hovered)

  const max = Math.max(1, ...points.map((point) => point.total))
  const HEIGHT = 128
  const BAR = 26
  const GAP = 14
  const width = points.length * (BAR + GAP)

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-4">
        <p className="label">report volume</p>
        <p className="text-[13px] text-ink-faint">
          {reading
            ? `${reading.label}: ${reading.total} reported · ${reading.resolved} resolved · ${reading.open} open`
            : `last ${points.length} months · peak ${max}`}
        </p>
      </div>

      <svg
        viewBox={`0 0 ${width} ${HEIGHT + 24}`}
        className="mt-4 h-[152px] w-full"
        preserveAspectRatio="xMinYMax meet"
        role="img"
        aria-label="Reports per month"
      >
        {/* Baseline, and a hairline at the peak so the heights mean something. */}
        <line x1="0" y1={HEIGHT} x2={width} y2={HEIGHT} stroke="#c6bda3" strokeWidth="1" />
        <line x1="0" y1="2" x2={width} y2="2" stroke="#d9d1ba" strokeWidth="1" strokeDasharray="2 4" />

        {points.map((point, index) => {
          const x = index * (BAR + GAP)
          const totalHeight = (point.total / max) * (HEIGHT - 6)
          const resolvedHeight = (point.resolved / max) * (HEIGHT - 6)
          const openHeight = totalHeight - resolvedHeight
          const dim = hovered !== null && hovered !== point.month
          return (
            <g
              key={point.month}
              onMouseEnter={() => setHovered(point.month)}
              onMouseLeave={() => setHovered(null)}
              opacity={dim ? 0.4 : 1}
              style={{ transition: 'opacity 160ms ease', cursor: 'var(--cursor-ring)' }}
            >
              {/* A full-height hit area, so a short bar is still easy to hit. */}
              <rect x={x - GAP / 2} y={0} width={BAR + GAP} height={HEIGHT} fill="transparent" />
              {point.total === 0 ? (
                <line
                  x1={x}
                  y1={HEIGHT - 1}
                  x2={x + BAR}
                  y2={HEIGHT - 1}
                  stroke="#c6bda3"
                  strokeWidth="2"
                />
              ) : (
                <>
                  <rect x={x} y={HEIGHT - resolvedHeight} width={BAR} height={resolvedHeight} fill="#44683d" />
                  <rect
                    x={x}
                    y={HEIGHT - totalHeight}
                    width={BAR}
                    height={Math.max(0, openHeight)}
                    fill="#b2543a"
                  />
                  <text
                    x={x + BAR / 2}
                    y={HEIGHT - totalHeight - 4}
                    textAnchor="middle"
                    className="fill-ink-faint"
                    style={{ fontSize: 9 }}
                  >
                    {point.total}
                  </text>
                </>
              )}
              <text
                x={x + BAR / 2}
                y={HEIGHT + 15}
                textAnchor="middle"
                className="fill-ink-faint"
                style={{ fontSize: 9, letterSpacing: 0.6 }}
              >
                {point.label}
              </text>
            </g>
          )
        })}
      </svg>

      <p className="mt-2 flex items-center gap-5 text-[13px] text-ink-faint">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2" style={{ background: '#b2543a' }} /> still open
        </span>
        <span className="flex items-center gap-2">
          <span className="h-2 w-2" style={{ background: '#44683d' }} /> resolved
        </span>
      </p>
    </div>
  )
}

function Ticket({
  complaint,
  onClose,
  onAdvance,
  onOpenCluster,
}: {
  complaint: Complaint
  onClose: () => void
  onAdvance: (status: Status) => void
  onOpenCluster: () => void
}) {
  const forward = STATUS_ORDER.slice(STATUS_ORDER.indexOf(complaint.status) + 1)
  return (
    <section className="rule pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <p className="font-mono text-xl text-leaf-300">{complaint.ticket_id}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {CATEGORY_LABEL[complaint.category]} · {DEPARTMENT_LABEL[complaint.department]} ·{' '}
            {STATUS_LABEL[complaint.status]} · severity {complaint.severity}
          </p>
        </div>
        <button type="button" className="link" onClick={onClose}>
          close
        </button>
      </div>

      <p className="mt-6 max-w-2xl text-[15px] leading-relaxed text-ink">{complaint.summary_en}</p>

      <dl className="mt-8 max-w-2xl">
        <Fact label="said, verbatim">{complaint.raw_transcript}</Fact>
        <Fact label="place as described">{complaint.location_text ?? 'Not described in words'}</Fact>
        <Fact label="coordinates">
          {complaint.latitude != null && complaint.longitude != null
            ? `${complaint.latitude.toFixed(5)}, ${complaint.longitude.toFixed(5)} · ${complaint.location_source.replace(/_/g, ' ')}`
            : 'None recorded'}
        </Fact>
        <Fact label="language">
          {LANGUAGE_LABEL[complaint.language]}
          {complaint.is_code_mixed ? ' with English' : ''}
        </Fact>
        <Fact label="heard and decided by">
          {complaint.stt_model ?? 'typed'} · {complaint.agent_model ?? 'keyword classifier'}
        </Fact>
      </dl>

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <span className="label">move to</span>
        {forward.length === 0 ? (
          <span className="text-sm text-ink-faint">resolved — nothing further</span>
        ) : (
          forward.map((status) => (
            <button key={status} type="button" className="link-strong" onClick={() => onAdvance(status)}>
              {STATUS_LABEL[status].toLowerCase()}
            </button>
          ))
        )}
        {complaint.cluster_id && (
          <button type="button" className="link" onClick={onOpenCluster}>
            open cluster
          </button>
        )}
      </div>
      <p className="mt-3 text-[13px] text-ink-faint">
        Status only moves forward, so a citizen is never told a ticket went backwards.
      </p>
    </section>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rule row">
      <dt className="label pt-1">{label}</dt>
      <dd className="max-w-lg flex-1 text-right text-sm leading-relaxed text-ink">{children}</dd>
    </div>
  )
}

function ClusterPanel({
  cluster,
  radius,
  onClose,
  onMerge,
}: {
  cluster: ClusterDetail
  radius: number
  onClose: () => void
  onMerge: (primaryComplaintId: string) => void
}) {
  const [primaryId, setPrimaryId] = useState(cluster.primary_complaint_id ?? cluster.complaints[0]?.id ?? '')

  useEffect(() => {
    setPrimaryId(cluster.primary_complaint_id ?? cluster.complaints[0]?.id ?? '')
  }, [cluster])

  return (
    <section className="rule pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <p className="text-base text-ink">{CATEGORY_LABEL[cluster.category]} cluster</p>
          <p className="mt-1 text-sm text-ink-muted">
            {cluster.member_count} reports within {radius} m
            {cluster.merged && cluster.merged_by ? ` · merged by ${cluster.merged_by}` : ''}
          </p>
        </div>
        <button type="button" className="link" onClick={onClose}>
          close
        </button>
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <MapView
          complaints={cluster.complaints}
          clusters={[cluster]}
          focus={{ latitude: cluster.centroid_latitude, longitude: cluster.centroid_longitude }}
          height="260px"
        />

        <div>
          <p className="label">
            {cluster.merged ? 'the department works from' : 'keep as the primary ticket'}
          </p>
          <ul className="mt-3">
            {cluster.complaints.map((member) => (
              <li key={member.id} className="rule">
                <label className="flex cursor-pointer items-baseline gap-3 py-3">
                  <input
                    type="radio"
                    name="primary-complaint"
                    className="accent-leaf-300"
                    checked={primaryId === member.id}
                    disabled={cluster.merged}
                    onChange={() => setPrimaryId(member.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <span className="font-mono text-xs text-leaf-300">{member.ticket_id}</span>
                      <span className="text-[13px] text-ink-faint">
                        {STATUS_LABEL[member.status]}
                        {member.is_duplicate_of ? ' · duplicate' : ''}
                      </span>
                    </span>
                    <span className="mt-1 block text-sm text-ink-muted">{member.summary_en}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          {cluster.merged ? (
            <p className="mt-4 text-sm leading-relaxed text-ink-muted">
              Merged{cluster.merged_at ? ` on ${new Date(cluster.merged_at).toLocaleString()}` : ''}. The
              others are marked duplicates of the primary; nothing was deleted and each citizen can still
              track their own ticket.
            </p>
          ) : (
            <>
              <button
                type="button"
                className="btn-solid mt-5"
                disabled={!primaryId}
                onClick={() => onMerge(primaryId)}
              >
                merge as one problem
              </button>
              <p className="mt-2 text-[13px] text-ink-faint">
                Recorded with who merged it and when. Nothing is deleted.
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  )
}
