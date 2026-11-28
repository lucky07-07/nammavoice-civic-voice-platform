import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '../lib/api'
import { sparkbar } from '../lib/ascii'
import {
  CATEGORY_COLOR,
  CATEGORY_ICON,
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
} from '../types'
import MapView from './MapView'

interface Props {
  capabilities: Capabilities | null
}

export default function AdminDashboard({ capabilities }: Props) {
  const [stats, setStats] = useState<DashboardStats | null>(null)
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
      const [statsValue, complaintsValue, clustersValue] = await Promise.all([
        api.stats(),
        api.complaints({
          category: category || undefined,
          status: status || undefined,
          search: search || undefined,
          exclude_duplicates: hideDuplicates || undefined,
          limit: 200,
        }),
        api.clusters(),
      ])
      setStats(statsValue)
      setComplaints(complaintsValue)
      setClusters(clustersValue)
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof ApiError ? loadError.message : 'Could not load the dashboard.')
    } finally {
      setLoading(false)
    }
  }, [category, status, search, hideDuplicates])

  useEffect(() => {
    void load()
  }, [load])

  const advance = async (complaint: Complaint, next: Status) => {
    try {
      const updated = await api.updateStatus(complaint.id, next, 'Updated from the admin dashboard')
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
        'Confirmed as one physical problem from the admin dashboard',
      )
      setOpenCluster(merged)
      setFlash(
        `Merged ${merged.member_count} reports into ${
          merged.complaints.find((item) => item.id === primaryId)?.ticket_id ?? 'the primary ticket'
        }.`,
      )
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

  const unmergedClusters = useMemo(() => clusters.filter((cluster) => !cluster.merged), [clusters])

  return (
    <div className="space-y-6">
      <KpiRow stats={stats} loading={loading} />

      {error && <div className="card border-brick-500/40 bg-brick-500/10 p-4 text-sm text-brick-300">{error}</div>}
      {flash && !error && (
        <div className="card border-metro-500/30 bg-metro-500/10 p-3 text-xs text-metro-400">{flash}</div>
      )}

      {unmergedClusters.length > 0 && (
        <div className="card border-saffron-500/30 bg-saffron-500/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-saffron-400">
                {unmergedClusters.length} duplicate cluster{unmergedClusters.length === 1 ? '' : 's'} awaiting review
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                Reports of the same category within {capabilities?.duplicate_radius_meters ?? 30} m of each other.
                Merging keeps one job for the department and leaves every citizen ticket traceable.
              </p>
            </div>
          </div>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {unmergedClusters.map((cluster) => (
              <li key={cluster.id}>
                <button
                  type="button"
                  onClick={() => void openClusterById(cluster.id)}
                  className="w-full border border-white/10 bg-ink-980/50 p-3 text-left transition hover:border-saffron-500/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      {CATEGORY_ICON[cluster.category]} {CATEGORY_LABEL[cluster.category]}
                    </span>
                    <span className="chip border-saffron-500/30 bg-saffron-500/10 text-saffron-400">
                      {cluster.member_count} reports
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {cluster.centroid_latitude.toFixed(5)}, {cluster.centroid_longitude.toFixed(5)} ·{' '}
                    {cluster.radius_meters} m radius
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label" htmlFor="filter-category">
              Category
            </label>
            <select
              id="filter-category"
              className="field mt-1.5"
              value={category}
              onChange={(event) => setCategory(event.target.value as Category | '')}
            >
              <option value="">All categories</option>
              {(Object.keys(CATEGORY_LABEL) as Category[]).map((value) => (
                <option key={value} value={value}>
                  {CATEGORY_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="filter-status">
              Status
            </label>
            <select
              id="filter-status"
              className="field mt-1.5"
              value={status}
              onChange={(event) => setStatus(event.target.value as Status | '')}
            >
              <option value="">All statuses</option>
              {STATUS_ORDER.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="filter-search">
              Search
            </label>
            <input
              id="filter-search"
              className="field mt-1.5"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="ticket, place, ward or words"
            />
          </div>
          <div className="flex items-end justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-white/20 bg-ink-980"
                checked={hideDuplicates}
                onChange={(event) => setHideDuplicates(event.target.checked)}
              />
              Hide merged duplicates
            </label>
            <button type="button" className="btn-ghost" onClick={() => void load()}>
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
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
          height="520px"
        />

        <div className="card flex max-h-[520px] flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h3 className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-slate-200">
              -- tickets <span className="ml-1 text-slate-600">[{complaints.length}]</span>
            </h3>
            {loading && <span className="font-mono text-[11px] text-slate-500">loading<span className="animate-blink">_</span></span>}
          </div>
          <ul className="flex-1 divide-y divide-white/5 overflow-y-auto">
            {complaints.map((complaint) => (
              <li key={complaint.id}>
                <button
                  type="button"
                  onClick={() => setSelected(complaint)}
                  className={`w-full px-4 py-3 text-left transition hover:bg-white/5 ${
                    selected?.id === complaint.id ? 'bg-white/5' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-saffron-400">{complaint.ticket_id}</span>
                    <span
                      className="chip border-white/10 text-[10px]"
                      style={{ color: CATEGORY_COLOR[complaint.category] }}
                    >
                      {CATEGORY_ICON[complaint.category]} {CATEGORY_LABEL[complaint.category]}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-300">{complaint.summary_en}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="chip border-rain-500/30 bg-rain-500/10 text-rain-400">
                      {STATUS_LABEL[complaint.status]}
                    </span>
                    <span className="chip border-white/10 bg-white/5 text-slate-400">
                      {LANGUAGE_LABEL[complaint.language]}
                      {complaint.is_code_mixed ? ' + English' : ''}
                    </span>
                    {complaint.cluster_id && (
                      <span className="chip border-saffron-500/30 bg-saffron-500/10 text-saffron-400">clustered</span>
                    )}
                    {complaint.is_duplicate_of && (
                      <span className="chip border-saffron-500/40 bg-amber-500/10 text-saffron-300">duplicate</span>
                    )}
                    {complaint.latitude == null && (
                      <span className="chip border-white/10 bg-white/5 text-slate-500">no coordinates</span>
                    )}
                  </div>
                </button>
              </li>
            ))}
            {!loading && complaints.length === 0 && (
              <li className="px-4 py-8 text-center text-xs text-slate-500">
                No tickets match these filters. Seed demo data with{' '}
                <code className="rounded bg-black/30 px-1">python -m app.seed</code>.
              </li>
            )}
          </ul>
        </div>
      </div>

      {selected && (
        <TicketPanel
          complaint={selected}
          onClose={() => setSelected(null)}
          onAdvance={(next) => void advance(selected, next)}
          onOpenCluster={() => selected.cluster_id && void openClusterById(selected.cluster_id)}
        />
      )}

      {openCluster && (
        <ClusterPanel
          cluster={openCluster}
          onClose={() => setOpenCluster(null)}
          onMerge={(primaryId) => void mergeCluster(openCluster, primaryId)}
        />
      )}

      {stats && <Breakdown stats={stats} />}
    </div>
  )
}

function KpiRow({ stats, loading }: { stats: DashboardStats | null; loading: boolean }) {
  const total = stats?.total ?? 0
  const open = stats ? stats.total - (stats.by_status.resolved ?? 0) : 0
  const cards = [
    { label: 'total tickets', value: total, share: 1, tone: 'text-slate-100', bar: 'text-slate-500' },
    { label: 'open now', value: open, share: total ? open / total : 0, tone: 'text-saffron-400', bar: 'text-saffron-400/70' },
    {
      label: 'resolved',
      value: stats?.by_status.resolved ?? 0,
      share: total ? (stats?.by_status.resolved ?? 0) / total : 0,
      tone: 'text-metro-300',
      bar: 'text-metro-400/70',
    },
    {
      label: 'clusters to review',
      value: stats?.open_clusters ?? 0,
      share: stats ? Math.min(1, (stats.open_clusters ?? 0) / Math.max(1, stats.open_clusters + stats.merged_clusters)) : 0,
      tone: 'text-rain-300',
      bar: 'text-rain-400/70',
    },
    {
      label: 'duplicates folded',
      value: stats?.duplicates_suppressed ?? 0,
      share: total ? (stats?.duplicates_suppressed ?? 0) / total : 0,
      tone: 'text-jacaranda-300',
      bar: 'text-jacaranda-400/70',
    },
    {
      label: 'resolution rate',
      value: stats ? `${Math.round(stats.resolution_rate * 100)}%` : '0%',
      share: stats?.resolution_rate ?? 0,
      tone: 'text-metro-300',
      bar: 'text-metro-400/70',
    },
  ]
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {cards.map((card) => (
        <div key={card.label} className="card p-3">
          <p className="label">{card.label}</p>
          <p className={`mt-1.5 font-mono text-2xl font-bold ${card.tone}`}>
            {loading && !stats ? '--' : card.value}
          </p>
          <pre aria-hidden="true" className={`m-0 mt-1 font-mono text-[10px] leading-none ${card.bar}`}>
            {sparkbar(Math.round(card.share * 100), 100, 12)}
          </pre>
        </div>
      ))}
    </div>
  )
}

function Breakdown({ stats }: { stats: DashboardStats }) {
  const max = Math.max(1, ...Object.values(stats.by_status))
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card p-4">
        <h3 className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-slate-200">-- by status</h3>
        <ul className="mt-3 space-y-2">
          {STATUS_ORDER.map((status) => (
            <li key={status} className="text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">{STATUS_LABEL[status]}</span>
                <span className="font-mono text-slate-400">{stats.by_status[status] ?? 0}</span>
              </div>
              <pre aria-hidden="true" className="m-0 mt-1 font-mono text-[11px] leading-none text-rain-400/70">
                {sparkbar(stats.by_status[status] ?? 0, max, 32)}
              </pre>
            </li>
          ))}
        </ul>
      </div>
      <div className="card p-4">
        <h3 className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-slate-200">-- by department</h3>
        <ul className="mt-3 space-y-3">
          {(Object.keys(DEPARTMENT_LABEL) as Array<keyof typeof DEPARTMENT_LABEL>).map((department) => {
            const category = (Object.keys(CATEGORY_LABEL) as Category[]).find(
              (key) =>
                (key === 'pothole_road_damage' && department === 'road_infrastructure') ||
                (key === 'garbage_overflow' && department === 'sanitation') ||
                (key === 'streetlight_failure' && department === 'electrical'),
            )
            return (
              <li key={department} className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 text-slate-300">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: category ? CATEGORY_COLOR[category] : '#64748b' }}
                  />
                  {DEPARTMENT_LABEL[department]}
                </span>
                <span className="font-mono text-slate-400">{stats.by_department[department] ?? 0}</span>
              </li>
            )
          })}
        </ul>
        <p className="mt-4 border-t border-white/10 pt-3 text-[11px] leading-relaxed text-slate-500">
          Channel for every ticket: {stats.submission_channel}
        </p>
      </div>
    </div>
  )
}

function TicketPanel({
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
  const currentIndex = STATUS_ORDER.indexOf(complaint.status)
  const forward = STATUS_ORDER.slice(currentIndex + 1)

  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm text-saffron-400">{complaint.ticket_id}</span>
            <span className="chip border-white/10 bg-white/5 text-slate-300">
              {CATEGORY_ICON[complaint.category]} {CATEGORY_LABEL[complaint.category]}
            </span>
            <span className="chip border-white/10 bg-white/5 text-slate-300">
              {DEPARTMENT_LABEL[complaint.department]}
            </span>
            <span className="chip border-rain-500/30 bg-rain-500/10 text-rain-400">
              {STATUS_LABEL[complaint.status]}
            </span>
            <span className="chip border-white/10 bg-white/5 text-slate-400">severity {complaint.severity}</span>
          </div>
          <p className="mt-2 max-w-3xl text-sm text-slate-200">{complaint.summary_en}</p>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <dl className="space-y-3 text-xs lg:col-span-2">
          <div>
            <dt className="label">Citizen utterance, verbatim</dt>
            <dd className="mt-1 border border-white/10 bg-ink-980/50 p-2.5 text-slate-200">
              {complaint.raw_transcript}
            </dd>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="label">Place as described</dt>
              <dd className="mt-1 text-slate-200">{complaint.location_text ?? 'Not described in words'}</dd>
            </div>
            <div>
              <dt className="label">Coordinates</dt>
              <dd className="mt-1 text-slate-200">
                {complaint.latitude != null && complaint.longitude != null
                  ? `${complaint.latitude.toFixed(5)}, ${complaint.longitude.toFixed(5)} (${complaint.location_source.replace(/_/g, ' ')})`
                  : 'None recorded'}
              </dd>
            </div>
            <div>
              <dt className="label">Language</dt>
              <dd className="mt-1 text-slate-200">
                {LANGUAGE_LABEL[complaint.language]}
                {complaint.is_code_mixed ? ' + English (code-mixed)' : ''}
              </dd>
            </div>
            <div>
              <dt className="label">Models used</dt>
              <dd className="mt-1 text-slate-200">
                {complaint.stt_model ?? 'typed input'}
                {complaint.agent_model ? ` · ${complaint.agent_model}` : ' · keyword classifier'}
              </dd>
            </div>
          </div>
          {complaint.agent_thinking.length > 0 && (
            <div>
              <dt className="label">Thinking trace kept with the ticket</dt>
              <dd className="mt-1 space-y-1">
                {complaint.agent_thinking.map((step) => (
                  <p key={`${step.step}-${step.kind}`} className="text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-300">{step.label}:</span> {step.detail}
                  </p>
                ))}
              </dd>
            </div>
          )}
        </dl>

        <div className="space-y-3">
          <div>
            <p className="label">Move the status forward</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {forward.length === 0 ? (
                <span className="text-xs text-slate-500">This ticket is resolved. Nothing further to set.</span>
              ) : (
                forward.map((status) => (
                  <button key={status} type="button" className="btn-ghost" onClick={() => onAdvance(status)}>
                    {STATUS_LABEL[status]}
                  </button>
                ))
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Statuses only move forward, so a citizen is never told a ticket went backwards.
            </p>
          </div>

          {complaint.cluster_id && (
            <button type="button" className="btn-primary w-full" onClick={onOpenCluster}>
              Open duplicate cluster
            </button>
          )}

          {complaint.is_duplicate_of && (
            <p className="border border-saffron-500/40 bg-saffron-500/10 p-2.5 text-[11px] text-saffron-300">
              Merged into an earlier ticket for the same problem. It stays visible to the citizen who raised it.
            </p>
          )}

          <div>
            <p className="label">History</p>
            <ol className="mt-2 space-y-1.5">
              {complaint.status_history.map((event, index) => (
                <li key={`${event.status}-${index}`} className="text-[11px] text-slate-400">
                  <span className="text-slate-200">{STATUS_LABEL[event.status]}</span> ·{' '}
                  {new Date(event.at).toLocaleString()} · {event.actor}
                  {event.note && <span className="block text-slate-500">{event.note}</span>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  )
}

function ClusterPanel({
  cluster,
  onClose,
  onMerge,
}: {
  cluster: ClusterDetail
  onClose: () => void
  onMerge: (primaryComplaintId: string) => void
}) {
  const [primaryId, setPrimaryId] = useState(cluster.primary_complaint_id ?? cluster.complaints[0]?.id ?? '')

  useEffect(() => {
    setPrimaryId(cluster.primary_complaint_id ?? cluster.complaints[0]?.id ?? '')
  }, [cluster])

  return (
    <div className="card border-saffron-500/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            Duplicate cluster · {CATEGORY_ICON[cluster.category]} {CATEGORY_LABEL[cluster.category]}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {cluster.member_count} reports within {cluster.radius_meters} m of{' '}
            {cluster.centroid_latitude.toFixed(5)}, {cluster.centroid_longitude.toFixed(5)}
            {cluster.merged && cluster.merged_by ? ` · merged by ${cluster.merged_by}` : ''}
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <MapView
          complaints={cluster.complaints}
          clusters={[cluster]}
          focus={{ latitude: cluster.centroid_latitude, longitude: cluster.centroid_longitude }}
          height="280px"
        />

        <div>
          <p className="label">
            {cluster.merged ? 'Primary ticket the department works from' : 'Choose the ticket to keep as primary'}
          </p>
          <ul className="mt-2 space-y-2">
            {cluster.complaints.map((member) => (
              <li key={member.id}>
                <label
                  className={`flex cursor-pointer items-start gap-2.5 border p-2.5 transition ${
                    primaryId === member.id
                      ? 'border-saffron-500/50 bg-saffron-500/10'
                      : 'border-white/10 bg-ink-980/50 hover:border-white/20'
                  }`}
                >
                  <input
                    type="radio"
                    name="primary-complaint"
                    className="mt-0.5"
                    checked={primaryId === member.id}
                    disabled={cluster.merged}
                    onChange={() => setPrimaryId(member.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-saffron-400">{member.ticket_id}</span>
                      <span className="chip border-rain-500/30 bg-rain-500/10 text-[10px] text-rain-400">
                        {STATUS_LABEL[member.status]}
                      </span>
                      {member.is_duplicate_of && (
                        <span className="chip border-saffron-500/40 bg-amber-500/10 text-[10px] text-saffron-300">
                          duplicate
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">
                        {new Date(member.created_at).toLocaleString()}
                      </span>
                    </span>
                    <span className="mt-1 block text-[11px] text-slate-400">{member.summary_en}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>

          {cluster.merged ? (
            <p className="mt-3 border border-metro-500/30 bg-metro-500/10 p-2.5 text-[11px] text-metro-400">
              Merged{cluster.merged_at ? ` on ${new Date(cluster.merged_at).toLocaleString()}` : ''}. The other
              reports are marked as duplicates of the primary and each citizen can still track their own ticket.
            </p>
          ) : (
            <>
              <button
                type="button"
                className="btn-primary mt-3 w-full"
                disabled={!primaryId}
                onClick={() => onMerge(primaryId)}
              >
                Merge as one problem
              </button>
              <p className="mt-2 text-[11px] text-slate-500">
                Merging is recorded with who did it and when. Nothing is deleted.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
