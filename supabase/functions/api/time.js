/**
 * time.js
 * 取代 GAS 的 Session.getScriptTimeZone() / Utilities.formatDate()。
 *
 * 做法：把「台北牆上時間」存進 Date 的 UTC 欄位，之後一律用 getUTC* 讀取。
 * 這樣不管執行環境是 UTC（Supabase）還是台北（本機測試），結果都一樣。
 * shortcut: 固定 +8 小時，台灣沒有夏令時間所以成立；若要支援其他時區再改用 Intl。
 */

export const DAY = 24 * 60 * 60 * 1000;
const TAIPEI_OFFSET = 8 * 60 * 60 * 1000;

/** 現在的台北時間（存在 UTC 欄位裡） */
export function now() {
  return new Date(Date.now() + TAIPEI_OFFSET);
}

/** 建立台北日期（對應 GAS 的 new Date(y, m, d)，m 從 0 開始） */
export function ymd(y, m, d) {
  return new Date(Date.UTC(y, m, d));
}

const pad = (n) => String(n).padStart(2, '0');

/** 支援 yyyy、MM、M、dd、d、HH、mm、ss */
export function formatDate(date, pattern) {
  const t = {
    yyyy: String(date.getUTCFullYear()),
    MM: pad(date.getUTCMonth() + 1),
    M: String(date.getUTCMonth() + 1),
    dd: pad(date.getUTCDate()),
    d: String(date.getUTCDate()),
    HH: pad(date.getUTCHours()),
    mm: pad(date.getUTCMinutes()),
    ss: pad(date.getUTCSeconds())
  };
  return pattern.replace(/yyyy|MM|M|dd|d|HH|mm|ss/g, (k) => t[k]);
}

export const today = () => formatDate(now(), 'yyyy-MM-dd');

/** 美安週（週六～下週五） */
export function getCurrentWeekRange(refDate) {
  const d = refDate ? new Date(refDate) : now();
  const daysSinceSat = (d.getUTCDay() + 1) % 7;
  const satDate = ymd(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceSat);
  const friDate = new Date(satDate.getTime() + 6 * DAY);
  return {
    satDate,
    friDate,
    startStr: formatDate(satDate, 'yyyy-MM-dd'),
    endStr: formatDate(friDate, 'yyyy-MM-dd'),
    weekLabel: `${formatDate(satDate, 'M/d')}～${formatDate(friDate, 'M/d')}`
  };
}

/** 剛結束的上一美安週 */
export function getPreviousWeekRange(refDate) {
  const cur = getCurrentWeekRange(refDate);
  return getCurrentWeekRange(new Date(cur.satDate.getTime() - 7 * DAY));
}

/** 依季度起訖日（'yyyy-MM-dd'，週六～週五）切出每一週 */
export function getQuarterWeeks(startStr, endStr) {
  const weeks = [];
  const end = new Date(endStr + 'T00:00:00Z').getTime();
  let curSat = new Date(startStr + 'T00:00:00Z');
  for (let w = 1; curSat.getTime() <= end; w++) {
    const curFri = new Date(curSat.getTime() + 6 * DAY);
    weeks.push({
      weekNum: w,
      weekLabel: `${formatDate(curSat, 'M/d')}～${formatDate(curFri, 'M/d')}`,
      startStr: formatDate(curSat, 'yyyy-MM-dd'),
      endStr: formatDate(curFri, 'yyyy-MM-dd')
    });
    curSat = new Date(curSat.getTime() + 7 * DAY);
  }
  return weeks;
}

/** 過去 7 天（7 天前～昨天），個人本週總結用 */
export function last7DaysRange() {
  const n = now();
  const startDate = new Date(n.getTime() - 7 * DAY);
  const endDate = new Date(n.getTime() - DAY);
  return {
    startStr: formatDate(startDate, 'yyyy-MM-dd'),
    endStr: formatDate(endDate, 'yyyy-MM-dd'),
    weekLabel: `${formatDate(startDate, 'M/d')}～${formatDate(endDate, 'M/d')}`
  };
}
