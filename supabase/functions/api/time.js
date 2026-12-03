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

/** 依季度起訖日（'yyyy-MM-dd'）切出每一週：週六～週五，但在季度邊界切開（例如 10/1～10/2、12/26～12/31） */
export function getQuarterWeeks(startStr, endStr) {
  const weeks = [];
  const start = new Date(startStr + 'T00:00:00Z');
  const end = new Date(endStr + 'T00:00:00Z');
  let curSat = getCurrentWeekRange(start).satDate;
  for (let w = 1; curSat <= end; w++) {
    const s = curSat < start ? start : curSat;
    const fri = new Date(curSat.getTime() + 6 * DAY);
    const e = fri > end ? end : fri;
    weeks.push({
      weekNum: w,
      weekLabel: `${formatDate(s, 'M/d')}～${formatDate(e, 'M/d')}`,
      startStr: formatDate(s, 'yyyy-MM-dd'),
      endStr: formatDate(e, 'yyyy-MM-dd')
    });
    curSat = new Date(curSat.getTime() + 7 * DAY);
  }
  return weeks;
}

/** 日曆季度：quarterOf('2027-01-01') → { name: '2027.Q1', startStr: '2027-01-01', endStr: '2027-03-31' } */
export function quarterOf(dateStr) {
  const y = Number(dateStr.slice(0, 4));
  const q = Math.floor((Number(dateStr.slice(5, 7)) - 1) / 3);
  return {
    name: `${y}.Q${q + 1}`,
    startStr: formatDate(ymd(y, q * 3, 1), 'yyyy-MM-dd'),
    endStr: formatDate(ymd(y, q * 3 + 3, 0), 'yyyy-MM-dd')
  };
}

/** 'yyyy.Qn' → 同 quarterOf 的格式；格式不對回傳 null */
export function quarterByName(name) {
  const m = /^(\d{4})\.Q([1-4])$/.exec(String(name || ''));
  return m ? quarterOf(`${m[1]}-${String((m[2] - 1) * 3 + 1).padStart(2, '0')}-01`) : null;
}

/** 下一季 */
export const nextQuarter = (q) => quarterOf(formatDate(new Date(new Date(q.endStr + 'T00:00:00Z').getTime() + DAY), 'yyyy-MM-dd'));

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
