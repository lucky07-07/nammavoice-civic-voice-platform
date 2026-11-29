// Types mirroring the FastAPI schemas in backend/app/schemas.py.
// Kept narrow on purpose: the three categories, four languages and five
// statuses are the whole vocabulary of the product.

export type Category = 'pothole_road_damage' | 'garbage_overflow' | 'streetlight_failure'
export type Department = 'road_infrastructure' | 'sanitation' | 'electrical'
export type Language = 'kn' | 'te' | 'hi' | 'en'
export type Severity = 'low' | 'medium' | 'high'

export type Status =
  | 'draft_created'
  | 'submitted_successfully'
  | 'acknowledgement_received'
  | 'under_review'
  | 'resolved'

export type LocationSource = 'device_gps' | 'citizen_entered' | 'seeded_demo_data' | 'unknown'

export interface ThinkingStep {
  step: number
  kind: 'reasoning' | 'tool_call' | 'tool_result' | 'answer' | 'error'
  label: string
  detail: string
}

export interface StatusEvent {
  status: Status
  at: string
  note: string | null
  actor: string
}

export interface DraftComplaint {
  category: Category | null
  department: Department | null
  severity: Severity
  summary_en: string
  location_text: string | null
  language: Language
  is_code_mixed: boolean
  missing_fields: string[]
  confidence: number
}

export type MediaKind = 'image' | 'video'

export interface MediaAsset {
  id: string
  complaint_id: string
  kind: MediaKind
  content_type: string
  byte_size: number
  original_filename: string | null
  /** Coordinates read from the file itself, never applied to the ticket. */
  exif_latitude: number | null
  exif_longitude: number | null
  captured_at: string | null
  created_at: string
}

export interface VolumePoint {
  month: string
  label: string
  total: number
  resolved: number
  open: number
}

export interface Complaint {
  id: string
  ticket_id: string
  category: Category
  department: Department
  severity: Severity
  language: Language
  is_code_mixed: boolean
  raw_transcript: string
  summary_en: string
  latitude: number | null
  longitude: number | null
  location_source: LocationSource
  location_text: string | null
  ward: string | null
  status: Status
  status_history: StatusEvent[]
  submission_channel: string
  cluster_id: string | null
  is_duplicate_of: string | null
  stt_model: string | null
  agent_model: string | null
  agent_thinking: ThinkingStep[]
  contact_phone: string | null
  created_at: string
  updated_at: string
  media: MediaAsset[]
}

export interface DuplicateMatch {
  complaint_id: string
  ticket_id: string
  distance_meters: number
  status: Status
  created_at: string
  summary_en: string
}

export interface VoiceChatResponse {
  reply_text: string
  reply_language: Language
  draft: DraftComplaint
  thinking: ThinkingStep[]
  complaint: Complaint | null
  duplicate_cluster_id: string | null
  duplicates: DuplicateMatch[]
  needs_more_info: boolean
  agent_model: string | null
  agent_available: boolean
  notice: string | null
}

export interface TranscriptionResult {
  transcript: string
  language: Language
  is_code_mixed: boolean
  duration_seconds: number | null
  model: string
  provider: 'bodhan-indic-transcribe' | 'client-web-speech'
}

export interface Cluster {
  id: string
  category: Category
  department: Department
  centroid_latitude: number
  centroid_longitude: number
  radius_meters: number
  member_count: number
  primary_complaint_id: string | null
  merged: boolean
  merged_at: string | null
  merged_by: string | null
  created_at: string
}

export interface ClusterDetail extends Cluster {
  complaints: Complaint[]
}

export interface DashboardStats {
  total: number
  by_status: Record<Status, number>
  by_category: Record<Category, number>
  by_department: Record<Department, number>
  open_clusters: number
  merged_clusters: number
  duplicates_suppressed: number
  resolution_rate: number
  submission_channel: string
}

export interface Capabilities {
  stt: { enabled: boolean; model: string }
  tts: { enabled: boolean; model: string }
  agent: { enabled: boolean; model: string; thinking: boolean }
  database: { backend: string }
  submission_channel: string
  duplicate_radius_meters: number
  languages: Language[]
  code_mixed_supported: boolean
}

// ---------------------------------------------------------------------
// Display labels. English plus the three Indian languages the app speaks.
// ---------------------------------------------------------------------
export const CATEGORY_LABEL: Record<Category, string> = {
  pothole_road_damage: 'Pothole / road damage',
  garbage_overflow: 'Garbage overflow',
  streetlight_failure: 'Streetlight failure',
}

export const DEPARTMENT_LABEL: Record<Department, string> = {
  road_infrastructure: 'Road infrastructure',
  sanitation: 'Sanitation',
  electrical: 'Electrical',
}

export const STATUS_LABEL: Record<Status, string> = {
  draft_created: 'Draft created',
  submitted_successfully: 'Submitted successfully',
  acknowledgement_received: 'Acknowledgement received',
  under_review: 'Under review',
  resolved: 'Resolved',
}

export const STATUS_ORDER: Status[] = [
  'draft_created',
  'submitted_successfully',
  'acknowledgement_received',
  'under_review',
  'resolved',
]

export const LANGUAGE_LABEL: Record<Language, string> = {
  kn: 'ಕನ್ನಡ',
  te: 'తెలుగు',
  hi: 'हिंदी',
  en: 'English',
}

export const CATEGORY_COLOR: Record<Category, string> = {
  pothole_road_damage: '#b2543a', // gulmohar clay
  garbage_overflow: '#44683d', // leaf
  streetlight_failure: '#7d6aa8', // jacaranda
}
