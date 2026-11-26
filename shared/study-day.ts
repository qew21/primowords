/** A learning day runs from 04:00 Beijing time to the next 03:59:59.999. */
export const STUDY_DAY_BOUNDARY = 'beijing-04' as const;
export type StudyDayBoundary = typeof STUDY_DAY_BOUNDARY;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LABEL_OFFSET = 4 * HOUR; // UTC+8 minus the four-hour rollover.

export function studyDateKey(value: Date | number = Date.now()): string {
  const timestamp = typeof value === 'number' ? value : value.getTime();
  if (!Number.isFinite(timestamp)) throw new Error('学习日期无效，请检查设备时间。');
  return new Date(timestamp + LABEL_OFFSET).toISOString().slice(0, 10);
}

export function studyDayStart(dateKey: string): number {
  const label = Date.parse(`${dateKey}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isFinite(label)
    || new Date(label).toISOString().slice(0, 10) !== dateKey) throw new Error('学习日期格式无效，请检查设备时间。');
  return label - LABEL_OFFSET;
}

export const studyDayEnd = (dateKey: string) => studyDayStart(dateKey) + DAY;
