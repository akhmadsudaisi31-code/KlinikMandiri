export const isProd =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'klinikmandiri.pages.dev' ||
    window.location.hostname === 'satset-rm.pages.dev');

const PROD_API_URL = 'https://my-cloudflare-backend.praktek-mandiri.workers.dev/api';
const DEV_API_URL = import.meta.env.VITE_API_URL || PROD_API_URL;

// Di production, JANGAN gunakan env var, paksa pakai PROD_API_URL
export const API_BASE_URL = isProd ? PROD_API_URL : DEV_API_URL;
