import type { V4ReplayData } from '@/utils/replayV4/types';

const STORAGE_KEY = 'local-replay-v4';
export const LOCAL_REPLAY_READY_EVENT = 'local-replay-ready';

export function saveLocalReplay(replay: V4ReplayData): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(replay));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(LOCAL_REPLAY_READY_EVENT));
    }
  } catch (error) {
    console.warn('[localReplayStore] Unable to persist local replay', error);
  }
}

export function loadLocalReplay(): V4ReplayData | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as V4ReplayData;
    if (!parsed || parsed.version !== '4.0' || !Array.isArray(parsed.events)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hasLocalReplay(): boolean {
  return loadLocalReplay() !== null;
}

export function clearLocalReplay(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}
