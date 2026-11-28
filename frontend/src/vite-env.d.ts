/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the NammaVoice API. Defaults to /api (proxied in dev). */
  readonly VITE_API_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
