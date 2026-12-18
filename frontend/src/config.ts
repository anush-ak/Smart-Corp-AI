/**
 * Application-wide configuration for API and WebSocket URLs.
 * Trims trailing slashes and never falls back to localhost in production builds.
 */

const PROD_API_FALLBACK = 'https://smartcorp-ai-backend.onrender.com';
const PROD_WS_FALLBACK = 'wss://smartcorp-ai-backend.onrender.com';
const LOCAL_API_FALLBACK = 'http://localhost:8000';
const LOCAL_WS_FALLBACK = 'ws://localhost:8000';

const isProductionHost =
  typeof window !== 'undefined' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1';

const isProduction = Boolean(import.meta.env.PROD) || isProductionHost;

const normalizeUrl = (value: unknown): string =>
  typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';

const isLocalhostUrl = (url: string): boolean =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url) ||
  /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url);

const envApiUrl = normalizeUrl(import.meta.env.VITE_API_URL);
const envWsUrl = normalizeUrl(import.meta.env.VITE_WS_URL);

export const API_BASE_URL: string = isProduction
  ? (envApiUrl && envApiUrl.startsWith('https://') && !isLocalhostUrl(envApiUrl)
      ? envApiUrl
      : PROD_API_FALLBACK)
  : (envApiUrl || LOCAL_API_FALLBACK);

export const WS_BASE_URL: string = isProduction
  ? (envWsUrl && envWsUrl.startsWith('wss://') && !isLocalhostUrl(envWsUrl)
      ? envWsUrl
      : PROD_WS_FALLBACK)
  : (envWsUrl || LOCAL_WS_FALLBACK);

export const getApiBaseUrl = (): string => API_BASE_URL;
export const getWsBaseUrl = (): string => WS_BASE_URL;
