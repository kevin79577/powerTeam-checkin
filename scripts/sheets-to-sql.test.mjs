import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseDate, parseTimestamp, num, membersFromRows, logsFromRows, buildSeedSql } from './sheets-to-sql.mjs';

test('CSV：引號、逗號、換行、BOM', () => {
  assert.deepEqual(parseCsv('﻿a,"b,1","c ""q""\nline2"\r\nx,,z\n'), [['a', 'b,1', 'c "q"\nline2'], ['x', '', 'z']]);
});

test('日期與時間格式', () => {
  assert.equal(parseDate('2026/10/8'), '2026-10-08');
  assert.equal(parseDate('10/8/2026'), '2026-10-08');
  assert.equal(parseTimestamp('2026/10/8 下午 9:12:33'), '2026-10-08T21:12:33+08:00');
  assert.equal(parseTimestamp('2026/10/8 上午 12:05:00'), '2026-10-08T00:05:00+08:00');
  assert.equal(parseTimestamp('2026-10-08 21:12'), '2026-10-08T21:12:00+08:00');
  assert.equal(num('1,500'), 1500);
  assert.equal(num(''), 0);
});

test('名冊：姓名重複直接報錯', () => {
  const rows = [['h'], ['U1', '阿湯哥', '第1組', '組長', '2026/10/1 10:00:00'], ['', '婷婷', '', '', '']];
  assert.deepEqual(membersFromRows(rows).map((m) => [m.line_uid, m.group_no, m.role]), [['U1', 1, '組長'], [null, 1, '組員']]);
  assert.throws(() => membersFromRows([['h'], ['', 'A'], ['', 'A']]), /姓名重複/);
});

test('打卡紀錄：依欄位位置對應、同日同人保留最後一筆', () => {
  const row = (name, status, bv) => {
    const r = Array(30).fill('');
    Object.assign(r, { 0: '2026/10/8 21:00:00', 1: '2026/10/8', 2: status, 4: name, 5: '2', 19: bv, 28: '1' });
    return r;
  };
  const { logs, duplicates } = logsFromRows([['h'], row('A', '正常打卡', '100'), row('A', '【補打卡】', '1,200'), Array(30).fill('')]);
  assert.equal(logs.length, 1);
  assert.equal(duplicates, 1);
  assert.equal(logs[0].bv, 1200);
  assert.equal(logs[0].is_late, true);
  assert.equal(logs[0].read_goal, true);
  assert.equal(logs[0].fb_post, false);
  assert.equal(logs[0].checkin_date, '2026-10-08');
});

test('打卡紀錄：次數不是非負整數就報錯，不偷改資料', () => {
  const r = Array(30).fill('');
  Object.assign(r, { 1: '2026/10/8', 4: 'A', 8: '1.5' });
  assert.throws(() => logsFromRows([['h'], r]), /第 2 列「新增名單數」= 1.5/);
});

test('seed.sql：打卡透過姓名 join 成 member_id，日期有型別轉換', () => {
  const sql = buildSeedSql(
    [{ line_uid: null, name: "O'Neil", group_no: 1, role: '組員', bound_at: null }],
    [{ name: "O'Neil", checkin_date: '2026-10-08', submitted_at: '2026-10-08T21:00:00+08:00', is_late: false, bv: 10 }]
  );
  assert.match(sql, /'O''Neil'/);
  assert.ok(sql.includes("'2026-10-08'::date, '2026-10-08T21:00:00+08:00'::timestamptz"));
  assert.ok(sql.includes('join public.members m on m.name = v.name'));
  assert.ok(sql.startsWith('-- ') && sql.includes('begin;') && sql.endsWith('commit;\n'));
});
