// Typed client for the NammaVoice FastAPI backend.
//
// In development Vite proxies /api to http://127.0.0.1:8000 (see
// vite.config.ts), so nothing here needs to know the port. Set VITE_API_BASE
// to point a build at a deployed API instead.

import type {
  Capabilities,
  Category,
  Cluster,
  ClusterDetail,
  Complaint,
  DashboardStats,
  Language,
  MediaAsset,
  Status,
  TranscriptionResult,
  VoiceChatResponse,
  VolumePoint,
} from '../types'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json()
    const detail = body?.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail.length > 0) {
      // FastAPI validation errors: surface the first message plainly.
      const first = detail[0]
      const where = Array.isArray(first?.loc) ? first.loc.slice(1).join('.') : ''
      return where ? `${where}: ${first?.msg ?? 'invalid value'}` : String(first?.msg ?? 'invalid request')
    }
    return JSON.stringify(body).slice(0, 300)
  } catch {
    return `${response.status} ${response.statusText}`
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(init?.headers ?? {}),
      },
    })
  } catch {
    throw new ApiError(0, 'Could not reach the NammaVoice API. Is the backend running on port 8000?')
  }
  if (!response.ok) throw new ApiError(response.status, await readError(response))
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `?${qs}` : ''
}

export const api = {
  health: () => request<Record<string, unknown>>('/health'),

  capabilities: () => request<Capabilities>('/voice/capabilities'),

  transcribe: (audio: Blob, language?: Language) => {
    const form = new FormData()
    const extension = audio.type.includes('wav') ? 'wav' : audio.type.includes('ogg') ? 'ogg' : 'webm'
    form.append('file', audio, `speech.${extension}`)
    if (language) form.append('language', language)
    return request<TranscriptionResult>('/voice/transcribe', { method: 'POST', body: form })
  },

  chat: (payload: {
    transcript: string
    language?: Language | null
    latitude?: number | null
    longitude?: number | null
    location_source?: 'device_gps' | 'citizen_entered' | 'unknown'
    contact_phone?: string | null
    auto_create?: boolean
  }) => {
    // The API forbids unknown and inconsistent fields, so only send what is
    // actually set: a null coordinate with a source attached is a 422.
    const body: Record<string, unknown> = { transcript: payload.transcript }
    if (payload.language) body.language = payload.language
    if (payload.latitude != null && payload.longitude != null) {
      body.latitude = payload.latitude
      body.longitude = payload.longitude
      body.location_source = payload.location_source ?? 'device_gps'
    }
    if (payload.contact_phone) body.contact_phone = payload.contact_phone
    if (payload.auto_create !== undefined) body.auto_create = payload.auto_create
    return request<VoiceChatResponse>('/voice/chat', { method: 'POST', body: JSON.stringify(body) })
  },

  speak: (text: string, language: Language) =>
    request<{ audio_base64: string; content_type: string; model: string; language: Language }>(
      '/voice/respond',
      { method: 'POST', body: JSON.stringify({ text, language }) },
    ),

  complaints: (filters: {
    category?: Category | ''
    status?: Status | ''
    department?: string
    search?: string
    cluster_id?: string
    exclude_duplicates?: boolean
    limit?: number
  } = {}) => request<Complaint[]>(`/complaints${query(filters)}`),

  complaint: (id: string) => request<Complaint>(`/complaints/${id}`),

  byTicketId: (ticketId: string) => request<Complaint>(`/complaints/ticket/${encodeURIComponent(ticketId)}`),

  stats: () => request<DashboardStats>('/complaints/stats'),

  volume: (months = 8) => request<VolumePoint[]>(`/complaints/stats/volume?months=${months}`),

  attachMedia: (complaintId: string, file: File) => {
    const form = new FormData()
    form.append('file', file, file.name)
    return request<MediaAsset>(`/complaints/${complaintId}/media`, { method: 'POST', body: form })
  },

  /** Where the bytes of an attachment are served from. */
  mediaUrl: (mediaId: string) => `${BASE}/complaints/media/${mediaId}`,

  updateStatus: (id: string, status: Status, note?: string, actor = 'admin') =>
    request<Complaint>(`/complaints/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, note: note ?? null, actor }),
    }),

  clusters: (filters: { merged?: boolean; category?: Category } = {}) =>
    request<Cluster[]>(`/clusters${query(filters)}`),

  cluster: (id: string) => request<ClusterDetail>(`/clusters/${id}`),

  mergeCluster: (id: string, primaryComplaintId: string, note?: string, actor = 'admin') =>
    request<ClusterDetail>(`/clusters/${id}/merge`, {
      method: 'POST',
      body: JSON.stringify({ primary_complaint_id: primaryComplaintId, note: note ?? null, actor }),
    }),
}
