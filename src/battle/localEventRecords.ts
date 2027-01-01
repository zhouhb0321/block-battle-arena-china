const STORAGE_KEY = 'arena-local-event-records-v1';

export interface LocalEventRecord {
  plays: number;
  wins: number;
  bestScore: number;
  bestLines: number;
  bestTime: number | null;
  lastPlayedAt: number;
}

export type LocalEventRecords = Record<string, LocalEventRecord>;

function emptyRecord(): LocalEventRecord {
  return { plays: 0, wins: 0, bestScore: 0, bestLines: 0, bestTime: null, lastPlayedAt: 0 };
}

export function readLocalEventRecords(): LocalEventRecords {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LocalEventRecords;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function recordLocalEventResult(
  eventId: string,
  result: { won: boolean; score: number; lines: number; time: number },
): LocalEventRecord {
  const all = readLocalEventRecords();
  const current = all[eventId] ?? emptyRecord();
  const next: LocalEventRecord = {
    plays: current.plays + 1,
    wins: current.wins + (result.won ? 1 : 0),
    bestScore: Math.max(current.bestScore, result.score),
    bestLines: Math.max(current.bestLines, result.lines),
    bestTime: result.won
      ? (current.bestTime == null ? result.time : Math.min(current.bestTime, result.time))
      : current.bestTime,
    lastPlayedAt: Date.now(),
  };
  all[eventId] = next;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  return next;
}
