import { API_BASE_URL } from '../config';

export type WarmupStatus = 'idle' | 'warming' | 'slow' | 'ready' | 'error';

let status: WarmupStatus = 'idle';
let started = false;
const listeners = new Set<(s: WarmupStatus) => void>();

function notify(next: WarmupStatus) {
  status = next;
  listeners.forEach((fn) => fn(next));
}

export function startBackendWarmup(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  notify('warming');

  const slowTimer = window.setTimeout(() => {
    if (status === 'warming') {
      notify('slow');
    }
  }, 1500);

  fetch(`${API_BASE_URL}/api/health`, { method: 'GET', cache: 'no-store' })
    .then((res) => {
      window.clearTimeout(slowTimer);
      notify(res.ok ? 'ready' : 'error');
    })
    .catch(() => {
      window.clearTimeout(slowTimer);
      notify('error');
    });
}

export function getWarmupStatus(): WarmupStatus {
  return status;
}

export function subscribeWarmup(cb: (s: WarmupStatus) => void): () => void {
  listeners.add(cb);
  cb(status);
  return () => {
    listeners.delete(cb);
  };
}
