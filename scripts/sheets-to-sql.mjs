#!/usr/bin/env node
/**
 * 把 Google 試算表匯出的 CSV 轉成 Supabase 匯入用 SQL。
 *
 * 用法：
 *   node scripts/sheets-to-sql.mjs <Member_Config.csv> <Raw_Daily_Log.csv>
 * 會在目前資料夾產生 seed.sql（含個資，已列入 .gitignore），把內容貼到 Supabase Dashboard → SQL Editor 執行。
 *
 * 欄位依「欄位位置」對應（與原 GAS 程式讀取方式相同），所以表頭名稱新舊不同也沒關係。
 * 重複執行安全：已存在的資料（同姓名 / 同日同人）會略過，不會覆蓋。
 * Member_Config 的小組/角色會成為「2026.Q4」這一季的名冊，並設為目前季度。
 * 打卡紀錄裡出現、但名冊沒有的姓名，只建立夥伴身分、不放進本季名冊（與原本一樣不列入統計，但資料保留）。
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const pad = (n) => String(n).padStart(2, '0');

/** 支援 2026/10/8、2026-10-08、10/8/2026 → '2026-10-08' */
export function parseDate(s) {
  s = String(s || '').trim();
  let m = s.match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
  return null;
}

/** 支援「2026/10/8 下午 9:12:33」「2026/10/8 21:12:33」「... PM」，一律視為台北時間 */
export function parseTimestamp(s) {
  const date = parseDate(s);
  if (!date) return null;
  const t = String(s).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  let h = t ? Number(t[1]) : 0;
  if (/下午|PM/i.test(s) && h < 12) h += 12;
  if (/上午|AM/i.test(s) && h === 12) h = 0;
  return `${date}T${pad(h)}:${t ? t[2] : '00'}:${t && t[3] ? t[3] : '00'}+08:00`;
}

/** '1,500' / '$500' / '' → 數字 */
export const num = (s) => {
  const m = String(s ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
const str = (s) => String(s ?? '').trim();
const sql = (v) => v === null ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

export function membersFromRows(rows) {
  const seen = new Set();
  const out = [];
  rows.slice(1).forEach((r, i) => {
    const name = str(r[1]);
    if (!name) return;
    if (seen.has(name)) throw new Error(`Member_Config 第 ${i + 2} 列姓名重複：${name}（資料庫姓名必須唯一，請先在試算表修正）`);
    seen.add(name);
    const g = str(r[2]).match(/\d+/);
    out.push({
      line_uid: str(r[0]) || null,
      name,
      group_no: g ? parseInt(g[0], 10) : 1,
      role: str(r[3]) || '組員',
      bound_at: str(r[0]) ? parseTimestamp(r[4]) : null
    });
  });
  return out;
}

// Raw_Daily_Log 第 A～AD 欄（index 0～29）對應的 daily_checkins 欄位，位置與原 SheetService.saveDailyLog 相同
const COUNT_COLS = { 7: ['stranger_chat', '陌生留言互動數'], 8: ['new_list_count', '新增名單數'], 10: ['trust_building', '潛在人選'],
  11: ['follow_up', '顧客'], 13: ['meeting_scheduled', '排定會面數'], 14: ['meeting_first', '一訪數'], 15: ['meeting_ma', '美安會面數'],
  16: ['meeting_show', '展示計劃數'], 18: ['samples', '送試用包數'], 20: ['tickets', '賣票張數'], 21: ['new_customer', '新增顧客數'],
  22: ['repeat_customer', '顧客回購數'], 24: ['sponsor', '推薦店主數'] };
const MONEY_COLS = { 19: 'bv', 23: 'cash_profit' };
const BOOL_COLS = { 6: 'fb_post', 28: 'read_goal', 29: 'listen_audio' };
const TEXT_COLS = { 9: 'new_list_names', 12: 'follow_up_names', 17: 'meeting_notes',
  25: 'trust_building_names', 26: 'meeting_first_names', 27: 'meeting_ma_names' };

export function logsFromRows(rows) {
  const byKey = new Map(); // 同日同人只留最後一筆（與原本「覆蓋更新」行為一致）
  let skipped = 0;
  let valid = 0;
  rows.slice(1).forEach((r, i) => {
    const checkinDate = parseDate(r[1]);
    const name = str(r[4]);
    if (!checkinDate || !name) { if (r.some((c) => str(c))) skipped++; return; }
    const row = {
      name,
      checkin_date: checkinDate,
      submitted_at: parseTimestamp(r[0]) || `${checkinDate}T00:00:00+08:00`,
      is_late: str(r[2]).includes('補打卡')
    };
    Object.entries(BOOL_COLS).forEach(([c, k]) => { row[k] = num(r[c]) > 0; });
    Object.entries(COUNT_COLS).forEach(([c, [k, label]]) => {
      const v = num(r[c]);
      // 資料庫只收非負整數，與其偷偷四捨五入，不如請使用者回試算表修正
      if (!Number.isInteger(v) || v < 0) throw new Error(`Raw_Daily_Log 第 ${i + 2} 列「${label}」= ${str(r[c])}，必須是 0 以上的整數，請先在試算表修正`);
      row[k] = v;
    });
    Object.entries(MONEY_COLS).forEach(([c, k]) => { row[k] = num(r[c]); });
    Object.entries(TEXT_COLS).forEach(([c, k]) => { row[k] = str(r[c]); });
    valid++;
    byKey.set(`${checkinDate}|${name}`, row);
  });
  return { logs: [...byKey.values()], skipped, duplicates: valid - byKey.size };
}

const TYPED = { checkin_date: 'date', submitted_at: 'timestamptz', bound_at: 'timestamptz' };
const literal = (c, v) => (v !== null && TYPED[c] ? `${sql(v)}::${TYPED[c]}` : sql(v));
const NL = '\n';
const chunked = (rows, fn) => Array.from({ length: Math.ceil(rows.length / 500) }, (_, i) => fn(rows.slice(i * 500, i * 500 + 500))).join(NL);
const valuesOf = (rows, cols) => rows.map((r) => `  (${cols.map((c) => literal(c, r[c])).join(', ')})`).join(',' + NL);

/** 舊試算表對應的季度（原本程式寫死的 2026.Q4：9/26 週六～隔年 1/1 週五，共 14 週） */
export const SEED_QUARTER = { name: '2026.Q4', start: '2026-09-26', end: '2027-01-01' };

/** members: [{ line_uid, name, bound_at, group_no, role }]，group_no 為 null 代表不在本季名冊 */
export function buildSeedSql(members, logs, quarter = SEED_QUARTER) {
  let out = `-- 由 scripts/sheets-to-sql.mjs 產生
begin;

insert into public.quarters (name, start_date, end_date) values (${sql(quarter.name)}, ${sql(quarter.start)}, ${sql(quarter.end)})
on conflict (name) do nothing;
select public.set_current_quarter(id) from public.quarters where name = ${sql(quarter.name)};

`;
  if (members.length) {
    const cols = ['line_uid', 'name', 'bound_at'];
    out += chunked(members, (part) => `insert into public.members (${cols.join(', ')}) values
${valuesOf(part, cols)}
on conflict (name) do nothing;
`) + NL;
    const roster = members.filter((m) => m.group_no !== null);
    const rcols = ['name', 'group_no', 'role'];
    if (roster.length) out += chunked(roster, (part) => `insert into public.quarter_members (quarter_id, member_id, group_no, role)
select q.id, m.id, v.group_no, v.role
from (values
${valuesOf(part, rcols)}
) as v (${rcols.join(', ')})
join public.members m on m.name = v.name
join public.quarters q on q.name = ${sql(quarter.name)}
on conflict (quarter_id, member_id) do nothing;
`) + NL;
  }
  if (logs.length) {
    const cols = Object.keys(logs[0]);
    const dataCols = cols.filter((c) => c !== 'name');
    out += chunked(logs, (part) => `insert into public.daily_checkins (member_id, ${dataCols.join(', ')})
select m.id, ${dataCols.map((c) => 'v.' + c).join(', ')}
from (values
${valuesOf(part, cols)}
) as v (${cols.join(', ')})
join public.members m on m.name = v.name
on conflict (member_id, checkin_date) do nothing;
`) + NL;
  }
  return out + 'commit;' + NL;
}

function main([membersCsv, logsCsv]) {
  if (!membersCsv || !logsCsv) {
    console.error('用法：node scripts/sheets-to-sql.mjs <Member_Config.csv> <Raw_Daily_Log.csv>');
    process.exit(1);
  }
  const members = membersFromRows(parseCsv(fs.readFileSync(membersCsv, 'utf8')));
  const { logs, skipped, duplicates } = logsFromRows(parseCsv(fs.readFileSync(logsCsv, 'utf8')));

  const known = new Set(members.map((m) => m.name));
  const unknownNames = [...new Set(logs.map((l) => l.name))].filter((n) => !known.has(n));
  unknownNames.forEach((name) => members.push({ line_uid: null, name, group_no: null, role: null, bound_at: null }));

  fs.writeFileSync('seed.sql', buildSeedSql(members, logs), 'utf8'); // 不用 stdout：PowerShell 的 > 會存成 UTF-16
  console.error(`✅ 成員 ${members.length - unknownNames.length} 位、打卡紀錄 ${logs.length} 筆` +
    (duplicates ? `（同日同人重複 ${duplicates} 筆，只保留最後一筆）` : '') +
    (skipped ? `，略過缺日期或姓名的列 ${skipped} 筆` : ''));
  if (unknownNames.length) console.error(`⚠️ 名冊沒有但有打卡紀錄的姓名，已建立身分但不放進 ${SEED_QUARTER.name} 名冊（不列入統計）：${unknownNames.join('、')}`);
  console.error('📄 已產生 seed.sql');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
