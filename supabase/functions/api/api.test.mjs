// 執行：node --test supabase/functions/api/api.test.mjs scripts/sheets-to-sql.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, ymd, getCurrentWeekRange, getPreviousWeekRange, getQuarterWeeks, quarterOf, quarterByName, nextQuarter } from './time.js';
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
        in: (c, vs) => { rows = rows.filter((r) => vs.includes(r[c])); return q; },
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
const Q4 = { id: 1, name: '2026.Q4', start_date: '2026-10-01', end_date: '2026-12-31' };
const Q1 = { id: 2, name: '2027.Q1', start_date: '2027-01-01', end_date: '2027-03-31' };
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
  quarters: [Q4], quarter_members: q4Roster, daily_checkins, ...overrides
}));
/** 把「今天」固定在某個台北日期（time.js 的 now() = Date.now() + 8h） */
const withToday = async (dateStr, fn) => {
  const real = Date.now;
  Date.now = () => new Date(dateStr + 'T04:00:00Z').getTime();
  try { return await fn(); } finally { Date.now = real; }
};

test('美安週與日曆季度週次：週六～週五，在季度邊界切開', () => {
  for (const d of [ymd(2026, 9, 7), ymd(2026, 9, 3), ymd(2026, 9, 9)]) {
    assert.equal(getCurrentWeekRange(d).weekLabel, '10/3～10/9');
  }
  assert.equal(getPreviousWeekRange(ymd(2026, 9, 7)).weekLabel, '9/26～10/2');
  const q4 = getQuarterWeeks('2026-10-01', '2026-12-31');
  assert.equal(q4.length, 14);
  assert.equal(q4[0].weekLabel, '10/1～10/2');
  assert.equal(q4[1].weekLabel, '10/3～10/9');
  assert.equal(q4[13].weekLabel, '12/26～12/31');
  const q1 = getQuarterWeeks('2027-01-01', '2027-03-31');
  assert.equal(q1[0].weekLabel, '1/1～1/1');
  assert.equal(q1[1].weekLabel, '1/2～1/8');
  assert.equal(q1.at(-1).weekLabel, '3/27～3/31');
  assert.deepEqual(quarterOf('2027-01-01'), { name: '2027.Q1', startStr: '2027-01-01', endStr: '2027-03-31' });
  assert.deepEqual(quarterOf('2026-12-31'), { name: '2026.Q4', startStr: '2026-10-01', endStr: '2026-12-31' });
  assert.equal(quarterOf('2027-05-20').endStr, '2027-06-30');
  assert.deepEqual(quarterByName('2027.Q3'), quarterOf('2027-07-01'));
  assert.equal(quarterByName('2027Q3'), null);
  assert.equal(nextQuarter(quarterOf('2026-11-11')).name, '2027.Q1');
  assert.equal(formatDate(new Date(Date.UTC(2026, 0, 5, 9, 3, 7)), 'yyyy-MM-dd HH:mm:ss'), '2026-01-05 09:03:07');
});

test('週戰報：用該季名冊、排除第 0 組、加總與排行正確', async () => {
  const store = db([
    log('阿湯哥', '2026-10-01', { bv: 300, newCustomer: 1, meetingFirst: 1, newListNames: '小明' }),
    log('阿湯哥', '2026-10-02', { bv: 200, readGoal: true, newListNames: '小明' }),
    log('預備夥伴1', '2026-10-02', { bv: 999 }),
    log('婷婷', '2026-10-05', { bv: 50 }) // 不在這週
  ]);
  const r = await withToday('2026-10-05', () => store.getTeamPerformanceData('week', '10/1～10/2', 'all'));
  assert.equal(r.periodLabel, '第 1 週戰報 (10/1～10/2)');
  assert.equal(r.quarterName, '2026.Q4');
  assert.equal(r.teamSummary.totalMembers, 2);
  assert.equal(r.teamSummary.totalBv, 500);
  assert.equal(r.teamSummary.checkinRate, '50%');
  const tom = r.members.find((m) => m.name === '阿湯哥');
  assert.equal(tom.checkinDays, 2);
  assert.equal(tom.readGoal, 1);
  assert.equal(tom.role, '組長');
  assert.deepEqual(r.quarterRankings.topBv.map((m) => m.value), [500, 50]);
  assert.deepEqual(r.availableGroups, [1, 2]);
  assert.equal(r.availableWeeks.length, 14);
});

test('換季依日期自動切換：1/1 起用 2027.Q1 名冊；名冊沒建立就不能打卡', async () => {
  const logs = [log('婷婷', '2026-12-30', { bv: 1600 }), log('阿湯哥', '2027-01-01', { bv: 80 })];
  // Q1 名冊還沒建立
  const before = db(logs);
  await withToday('2027-01-01', async () => {
    assert.equal(await before.getMemberByUid('U1'), null);
    await assert.rejects(before.saveDailyLog({ name: '阿湯哥', date: '2027-01-01' }), /2027.Q1 名冊尚未建立/);
    await assert.rejects(before.getTeamPerformanceData('quarter', '', 'all'), /本季（2027.Q1）名冊尚未建立/);
  });
  // 跨季補打卡：12/31 還是用 Q4 名冊
  const writes = [];
  const sbQ4 = fakeSb({ quarters: [Q4], quarter_members: q4Roster, daily_checkins: [] });
  const from = sbQ4.from.bind(sbQ4);
  sbQ4.from = (t) => (t === 'daily_checkins' ? { upsert: (row) => { writes.push(row); return Promise.resolve({ error: null }); } } : from(t));
  assert.equal(await createStore(sbQ4).saveDailyLog({ name: '婷婷', date: '2026-12-31' }), 2);
  assert.equal(writes[0].checkin_date, '2026-12-31');

  // 建好 Q1 名冊：阿湯哥換到第 3 組、婷婷離隊
  const store = db(logs, { quarters: [Q4, Q1], quarter_members: [...q4Roster, rosterRow(2, '阿湯哥', 3, '組員')] });
  await withToday('2027-01-02', async () => {
    assert.equal((await store.getMemberByUid('U1')).group, 3);
    assert.equal(await store.getMemberByUid('U2'), null);
    await assert.rejects(store.saveDailyLog({ name: '婷婷', date: '2027-01-02' }), /不在 2027.Q1 名冊中/);

    const cur = await store.getTeamPerformanceData('week', '1/1～1/1', 'all');
    assert.equal(cur.quarterName, '2027.Q1');
    assert.deepEqual(cur.availableGroups, [3]);
    assert.deepEqual(cur.members.map((m) => [m.name, m.group, m.bv]), [['阿湯哥', 3, 80]]);
    assert.equal(cur.availableWeeks[0], '1/1～1/1');

    // 1/2（週六）的「上週」= Q4 最後一段 12/26～12/31，用 Q4 名冊
    const prev = await store.getTeamPerformanceData('week', 'previous', 'all');
    assert.equal(prev.periodLabel, '第 14 週戰報 (12/26～12/31)');
    assert.deepEqual(prev.availableGroups, [1, 2]);
    assert.deepEqual(prev.members.find((m) => m.name === '婷婷').bv, 1600);
  });

  const mufo = await store.getMufoStats(ymd(2026, 11, 31)); // 12/31 屬於 Q4
  assert.deepEqual(mufo.mufoBv.map((m) => m.name), ['婷婷']);
});

test('MUFO：月 BV 取「跨月週次」與「日曆月」較大者，季門檻含招募', async () => {
  const store = db([
    log('阿湯哥', '2026-10-01', { bv: 400 }),            // 10/1～10/2 這週（季度第一週）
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
  // 日期區間＋組別（memberIds）篩選
  const ranged = await store.getHistory({ startDate: '2026-10-02', endDate: '2026-10-03', memberIds: [2] });
  assert.deepEqual(ranged.logs.map((l) => `${l.date} ${l.name}`), ['2026-10-03 婷婷']);
  const emptyGroup = await store.getHistory({ memberIds: [] });
  assert.deepEqual(emptyGroup.logs, []);
});

test('本季匯出：固定本季區間，支援全部組別／指定組別／個人', async () => {
  const store = db([
    log('阿湯哥', '2026-10-05', { bv: 200 }),
    log('婷婷', '2026-10-06', { bv: 300 }),
    log('預備夥伴1', '2026-10-07', { bv: 999 })
  ]);
  await withToday('2026-10-10', async () => {
    const all = await store.getQuarterExport({ scope: 'all' });
    assert.equal(all.quarterName, '2026.Q4');
    assert.deepEqual(all.groups, [1, 2]);
    assert.deepEqual(all.logs.map((l) => [l.name, l.group, l.role]), [['阿湯哥', 1, '組長'], ['婷婷', 2, '組員']]);

    const g2 = await store.getQuarterExport({ scope: 'group', group: '2' });
    assert.deepEqual(g2.groups, [2]);
    assert.deepEqual(g2.logs.map((l) => l.name), ['婷婷']);

    const one = await store.getQuarterExport({ scope: 'member', memberId: '1' });
    assert.deepEqual(one.logs.map((l) => l.name), ['阿湯哥']);
  });
});

test('固定 Leader 與「我的團隊」跨組戰報（含自己、排除第 0 組與離隊下屬）', async () => {
  const store = db([
    log('阿湯哥', '2026-10-05', { bv: 200 }),
    log('婷婷', '2026-10-06', { bv: 300 }),
    log('預備夥伴1', '2026-10-07', { bv: 999 })
  ], {
    members: Object.values(people),
    member_leaders: [
      { member_id: 2, leader_id: 1 }, // 婷婷（第 2 組）的 Leader 是 阿湯哥（第 1 組）
      { member_id: 3, leader_id: 1 }  // 預備夥伴1（第 0 組）也掛在阿湯哥名下，應被排除
    ]
  });
  assert.equal(await store.isLeader(1), true);
  assert.equal(await store.isLeader(2), false);

  await withToday('2026-10-08', async () => {
    const myTeam = await store.getTeamPerformanceData('week', 'current', 'my_team', 'U1');
    assert.equal(myTeam.groupId, 'my_team');
    // 打破組別限制：包含阿湯哥（第 1 組，自己）＋婷婷（第 2 組，下屬），不含預備夥伴1（第 0 組）
    assert.deepEqual(myTeam.members.map((m) => [m.name, m.group, m.bv]), [
      ['阿湯哥', 1, 200],
      ['婷婷', 2, 300]
    ]);
    assert.equal(myTeam.teamSummary.totalBv, 500);
  });
});

test('系統名稱設定：預設 Power Team，讀取資料庫設定值', async () => {
  const defaultStore = db([]);
  assert.equal(await defaultStore.getTeamName(), 'Power Team');

  const customStore = db([], { app_settings: [{ key: 'team_name', value: 'Super Team' }] });
  assert.equal(await customStore.getTeamName(), 'Super Team');

  await assert.rejects(customStore.setTeamName('   '), /不可為空白/);
  await assert.rejects(customStore.setTeamName('a'.repeat(41)), /請勿超過 40/);
});

test('超過 1000 筆會分頁讀完', async () => {
  const many = Array.from({ length: 2500 }, () => log('阿湯哥', '2026-10-01', { bv: 1 }));
  const store = db(many);
  assert.equal((await store.getLogsInRange('2026-10-01', '2026-10-01')).length, 2500);
  assert.equal((await store.getLogsInRange('2026-10-01', '2026-10-01', 2)).length, 0); // 依 member_id 篩選
});
