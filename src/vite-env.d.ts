/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GEOCODIO_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
