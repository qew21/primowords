import { formatStudyDuration, parseStatsData, shortDate } from '../stats-presentation';

describe('statistics language', () => {
  it('keeps local calendar dates when switching languages', () => {
    expect(shortDate('2026-12-31')).toBe('12月31日');
    expect(shortDate('2026-12-31', 'en')).toBe('Dec 31');
    expect(shortDate('2027-01-01', 'zh')).toBe('1月1日');
  });

  it.each([
    [0, '0分钟', '0m'],
    [59, '59秒', '59s'],
    [60, '1分钟', '1m'],
    [3600, '1小时', '1h'],
    [3660, '1小时1分', '1h 1m'],
  ] as const)('formats %i seconds for the active interface language', (seconds, zh, en) => {
    expect(formatStudyDuration(seconds)).toBe(zh);
    expect(formatStudyDuration(seconds, 'en')).toBe(en);
  });

  it('reports malformed data in the active language with the failing field', () => {
    expect(() => parseStatsData({})).toThrow('学习数据不完整（summary）');
    expect(() => parseStatsData({}, 'en')).toThrow('Incomplete statistics (summary)');
  });
});
