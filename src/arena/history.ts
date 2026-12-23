import { z } from 'zod';
import { events, formats, schedule } from './engine';

export const historyKey = 'block-battle:arena:v1';
const resultSchema = z.object({
  id: z.string().min(1).max(80),
  date: z.number().int().positive().max(8.64e15),
  format: z.enum(formats),
  event: z.enum(events),
  scores: z.array(z.number().int().min(0).max(1_000_000)).max(3),
}).refine(r => r.scores.length === schedule(r.event, r.format).length);

export type Result = z.infer<typeof resultSchema>;
interface History {
  results: Result[];
  warning: string;
}

export function readHistory(): History {
  try {
    const value = localStorage.getItem(historyKey);
    const saved = value === null ? [] : JSON.parse(value);
    return { results: z.array(resultSchema).max(30).parse(saved), warning: '' };
  } catch {
    return { results: [], warning: '无法读取本机战绩，原数据未改动。本次成绩仅在当前页面可见。' };
  }
}

export function saveResult(history: History, result: Result): History {
  const latest = readHistory();
  // Keep this tab's unsaved matches after a quota failure, without overwriting
  // matches completed in other tabs between this page's load and settlement.
  const results = [result, ...latest.results, ...(history.warning || latest.warning ? history.results : [])]
    .filter((item, i, all) => all.findIndex(r => r.id === item.id) === i)
    .sort((a, b) => b.date - a.date).slice(0, 30);
  if (latest.warning) return { results, warning: latest.warning };
  try {
    localStorage.setItem(historyKey, JSON.stringify(results));
    return { results, warning: '' };
  } catch {
    return { results, warning: '无法保存战绩，请检查浏览器存储权限和剩余空间。本次成绩仅在当前页面可见。' };
  }
}
