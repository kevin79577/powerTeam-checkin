// 執行：node --test supabase/functions/api/api.test.mjs scripts/sheets-to-sql.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, ymd, getCurrentWeekRange, getPreviousWeekRange, getQuarterWeeks } from './time.js';
import { createStore, col, BOOL_KEYS, COUNT_KEYS, MONEY_KEYS, TEXT_KEYS } from './db.js';

/** 只支援 db.js 讀取路徑用到的查詢方法（PostgREST 風格的鏈式查詢） */
function fakeSb(tables) {
  return {
    from(name) {
      let rows = [...(tables[name] || [])];
      const orders = [];
      const result = () => {
        const sorted = [...rows].sort((a, b) => {
          for (const [c, asc] of orders) {
            if (a[c] !== b[c]) return (a[c] < b[c] ? -1 : 1) * (asc ? 1 : -1);
          }
          return 0;
        });
        return sorted;
      };
      const q = {
        select: () => q,
        order: (c, opt = {}) => { orders.push([c, opt.ascending !== false]); return q; },
        gte: (c, v) => { rows = rows.filter((r) => r[c] >= v); return q; },
        lte: (c, v) => { rows = rows.filter((r) => r[c] <= v); return q; },
        eq: (c, v) => { rows = rows.filter((r) => r[c] === v); return q; },
        range: (a, b) => Promise.resolve({ data: result().slice(a, b + 1), error: null }),
        maybeSingle: () => Promise.resolve({ data: result()[0] || null, error: null }),
        then: (res, rej) => Promise.resolve({ data: result(), error: null }).then(res, rej)
      };
      return q;
    }
  };
}

const people = {
  阿湯哥: { id: 1, name: '阿湯哥', line_uid: 'U1', bound_at: '' },
  婷婷: { id: 2, name: '婷婷', line_uid: 'U2', bound_at: '' },
  預備夥伴1: { id: 3, name: '預備夥伴1', line_uid: null, bound_at: '' }
};
const Q4 = { id: 1, name: '2026.Q4', start_date: '2026-09-26', end_date: '2027-01-01', is_current: true };
const Q1 = { id: 2, name: '2027.Q1', start_date: '2027-01-02', end_date: '2027-04-02', is_current: false };
const rosterRow = (quarterId, name, group_no, role = '組員') =>
  ({ quarter_id: quarterId, member_id: people[name].id, group_no, role, member: people[name] });
const q4Roster = [rosterRow(1, '阿湯哥', 1, '組長'), rosterRow(1, '婷婷', 2), rosterRow(1, '預備夥伴1', 0)];

/** 模擬 PostgREST 回傳的 daily_checkins 列（含 member:members(...) join） */
let nextId = 1;
const log = (name, date, extra = {}) => {
  const m = people[name];
  const r = { id: nextId++, member_id: m.id, member: { name: m.name, line_uid: m.line_uid }, checkin_date: date, submitted_at: '', is_late: false };
  BOOL_KEYS.forEach((k) => { r[col(k)] = !!extra[k]; });
  [...COUNT_KEYS, ...MONEY_KEYS].forEach((k) => { r[col(k)] = extra[k] || 0; });
  TEXT_KEYS.forEach((k) => { r[col(k)] = extra[k] || ''; });
  return r;
};
const db = (daily_checkins, overrides = {}) => createStore(fakeSb({
  quarters: [Q4, Q1], quarter_members: q4Roster, daily_checkins, ...overrides
}));

test('美安週與季度週次：週六～週五', () => {
  for (const d of [ymd(2026, 9, 7), ymd(2026, 9, 3), ymd(2026, 9, 9)]) {
    assert.equal(getCurrentWeekRange(d).weekLabel, '10/3～10/9');
  }
  assert.equal(getPreviousWeekRange(ymd(2026, 9, 7)).weekLabel, '9/26～10/2');
  const q4 = getQuarterWeeks('2026-09-26', '2027-01-01');
  assert.equal(q4.length, 14);
  assert.equal(q4[0].weekLabel, '9/26～10/2');
  assert.equal(q4[13].weekLabel, '12/26～1/1');
  assert.equal(getQuarterWeeks('2027-01-02', '2027-04-02').length, 13);
  assert.equal(formatDate(new Date(Date.UTC(2026, 0, 5, 9, 3, 7)), 'yyyy-MM-dd HH:mm:ss'), '2026-01-05 09:03:07');
});

test('週戰報：用該季名冊、排除第 0 組、加總與排行正確', async () => {
  const store = db([
    log('阿湯哥', '2026-09-27', { bv: 300, newCustomer: 1, meetingFirst: 1, newListNames: '小明' }),
    log('阿湯哥', '2026-09-28', { bv: 200, readGoal: true, newListNames: '小明' }),
    log('預備夥伴1', '2026-09-28', { bv: 999 }),
    log('婷婷', '2026-10-05', { bv: 50 }) // 不在這週
  ]);
  const r = await store.getTeamPerformanceData('week', '9/26～10/2', 'all');
  assert.equal(r.periodLabel, '第 1 週戰報 (9/26～10/2)');
  assert.equal(r.quarterName, '2026.Q4');
  assert.equal(r.teamSummary.totalMembers, 2);
  assert.equal(r.teamSummary.totalBv, 500);
  assert.equal(r.teamSummary.checkinRate, '50%');
  const tom = r.members.find((m) => m.name === '阿湯哥');
  assert.equal(tom.checkinDays, 2);
  assert.equal(tom.readGoal, 1);
  assert.equal(tom.role, '組長');
  assert.deepEqual(r.quarterRankings.topBv.map((m) => m.value), [500, 50]);
  assert.equal(r.availableWeeks.length, 14);
});

test('換季後：目前名冊換成新季，離隊者不能打卡；舊季週報與 MUFO 仍用舊季名冊', async () => {
  const store = db([
    log('婷婷', '2026-10-01', { bv: 1600 }),
    log('阿湯哥', '2027-01-03', { bv: 80 })
  ], {
    quarters: [{ ...Q4, is_current: false }, { ...Q1, is_current: true }],
    quarter_members: [...q4Roster, rosterRow(2, '阿湯哥', 3, '組員')] // Q1：阿湯哥換到第 3 組、婷婷離隊
  });

  assert.equal((await store.getMemberByUid('U1')).group, 3);
  assert.equal(await store.getMemberByUid('U2'), null);
  await assert.rejects(store.saveDailyLog({ name: '婷婷', date: '2027-01-03' }), /不在本季名冊/);

  const cur = await store.getTeamPerformanceData('week', '1/2～1/8', 'all');
  assert.equal(cur.quarterName, '2027.Q1');
  assert.deepEqual(cur.members.map((m) => [m.name, m.group, m.bv]), [['阿湯哥', 3, 80]]);
  assert.equal(cur.availableWeeks[0], '1/2～1/8');

  const mufo = await store.getMufoStats(ymd(2026, 9, 2)); // 10/2 屬於 Q4
  assert.deepEqual(mufo.mufoBv.map((m) => m.name), ['婷婷']);
});

test('MUFO：月 BV 取「跨月週次」與「日曆月」較大者，季門檻含招募', async () => {
  const store = db([
    log('阿湯哥', '2026-09-27', { bv: 400 }),            // 9/26～10/2 這週結束在 10 月，算進 10 月
    log('阿湯哥', '2026-10-01', { bv: 200, sponsor: 2 }),
    log('阿湯哥', '2026-10-20', { bv: 100 }),             // 10/17～10/23 週，日曆月與週次都算
    log('阿湯哥', '2026-12-01', { bv: 900 }),             // 不算 10 月，但算季
    log('婷婷', '2026-10-01', { bv: 1600 })
  ]);
  const r = await store.getMufoStats(ymd(2026, 9, 2));
  assert.equal(r.memberStats['阿湯哥'].monthBv, 700);
  assert.deepEqual(r.monthMufo.map((m) => m.name), ['婷婷', '阿湯哥']);
  assert.deepEqual(r.mufo.map((m) => m.name), ['阿湯哥']);
  assert.deepEqual(r.mufoBv.map((m) => [m.name, m.isFullMufo]), [['阿湯哥', true], ['婷婷', false]]);
});

test('歷史紀錄：日期由新到舊、分頁、依成員篩選', async () => {
  const store = db([
    log('阿湯哥', '2026-10-01'),
    log('婷婷', '2026-10-03'),
    log('阿湯哥', '2026-10-03'),
    log('阿湯哥', '2026-10-02')
  ]);
  const p1 = await store.getHistory({ limit: 3 });
  assert.deepEqual(p1.logs.map((l) => `${l.date} ${l.name}`), ['2026-10-03 阿湯哥', '2026-10-03 婷婷', '2026-10-02 阿湯哥']);
  assert.equal(p1.hasMore, true);
  const p2 = await store.getHistory({ limit: 3, offset: p1.nextOffset });
  assert.deepEqual(p2.logs.map((l) => l.date), ['2026-10-01']);
  assert.equal(p2.hasMore, false);
  const tom = await store.getHistory({ memberId: '1' });
  assert.deepEqual(tom.logs.map((l) => l.date), ['2026-10-03', '2026-10-02', '2026-10-01']);
});

test('超過 1000 筆會分頁讀完', async () => {
  const many = Array.from({ length: 2500 }, () => log('阿湯哥', '2026-10-01', { bv: 1 }));
  const store = db(many);
  assert.equal((await store.getLogsInRange('2026-10-01', '2026-10-01')).length, 2500);
  assert.equal((await store.getLogsInRange('2026-10-01', '2026-10-01', 2)).length, 0); // 依 member_id 篩選
});
