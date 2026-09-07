const CHINA_TIME_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function chinaDateKey(value) {
  const date = new Date(value === undefined ? Date.now() : value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() + CHINA_TIME_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

function recentCalendarMonthRange(value) {
  const date = new Date(value === undefined ? Date.now() : value);
  const timestamp = Number.isFinite(date.getTime()) ? date.getTime() : Date.now();
  const chinaTime = new Date(timestamp + CHINA_TIME_OFFSET_MS);
  const startDate = new Date(Date.UTC(
    chinaTime.getUTCFullYear(),
    chinaTime.getUTCMonth() - 2,
    1,
  )).toISOString().slice(0, 10);
  return {
    startDate,
    endDate: chinaDateKey(timestamp),
  };
}

function intensity(minutes) {
  const value = Number(minutes || 0);
  if (!value) return 0;
  if (value < 120) return 1;
  if (value < 240) return 2;
  if (value < 480) return 3;
  return 4;
}

function buildHeatmap(daily, startDate, endDate) {
  const byDate = {};
  (daily || []).forEach((item) => {
    byDate[item.date] = Number(item.minutes || 0);
  });
  const startAt = new Date(`${startDate}T12:00:00+08:00`).getTime();
  const endAt = new Date(`${endDate}T12:00:00+08:00`).getTime();
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || startAt > endAt) {
    return [];
  }
  const startWeekday = (new Date(startAt).getUTCDay() + 6) % 7;
  const endWeekday = (new Date(endAt).getUTCDay() + 6) % 7;
  const alignedStart = startAt - startWeekday * DAY_MS;
  const alignedEnd = endAt + (6 - endWeekday) * DAY_MS;
  const weekCount = Math.floor((alignedEnd - alignedStart) / (7 * DAY_MS)) + 1;
  const weeks = [];

  for (let week = 0; week < weekCount; week += 1) {
    const days = [];
    let monthLabel = "";
    for (let day = 0; day < 7; day += 1) {
      const date = chinaDateKey(alignedStart + (week * 7 + day) * DAY_MS);
      const withinRange = date >= startDate && date <= endDate;
      const minutes = withinRange ? Number(byDate[date] || 0) : 0;
      if (!monthLabel && withinRange && date.slice(8, 10) === "01") {
        monthLabel = `${Number(date.slice(5, 7))}月`;
      }
      days.push({
        date,
        minutes,
        level: withinRange ? intensity(minutes) : -1,
        withinRange,
      });
    }
    weeks.push({
      id: `week-${chinaDateKey(alignedStart + week * 7 * DAY_MS)}`,
      days,
      monthLabel,
    });
  }
  return weeks;
}

module.exports = {
  chinaDateKey,
  recentCalendarMonthRange,
  buildHeatmap,
};
