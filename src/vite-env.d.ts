/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GEOCODIO_API_KEY?: string;
  readonly VITE_REPRESENTATIVES_PROXY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
