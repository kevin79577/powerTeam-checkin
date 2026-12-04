/**
 * db.js
 * 取代 SheetService.gs：夥伴身分、季度名冊、每日打卡、週/月/季戰報與 MUFO 統計，資料存 Supabase Postgres。
 * 回傳的物件格式與原本 GAS 版相同，前端與 Flex 卡片不用改。
 *
 * 季度是日曆季度（2027.Q1 = 1/1～3/31），由日期自動決定：getAllMembers() = 今天所屬季度的名冊。
 * 打卡用「打卡日期」所屬季度的名冊；該季名冊沒建立、或人不在名冊裡，就不能打卡。歷史紀錄保留。
 */
import {
  now, ymd, formatDate, today,
  getCurrentWeekRange, getPreviousWeekRange, getQuarterWeeks, quarterOf
} from './time.js';

export const BOOL_KEYS = ['readGoal', 'listenAudio', 'fbPost'];
export const COUNT_KEYS = ['strangerChat', 'newListCount', 'trustBuilding', 'followUp', 'meetingScheduled',
  'meetingFirst', 'meetingMa', 'meetingShow', 'samples', 'tickets', 'newCustomer', 'repeatCustomer', 'sponsor'];
export const MONEY_KEYS = ['bv', 'cashProfit'];
export const TEXT_KEYS = ['newListNames', 'trustBuildingNames', 'followUpNames', 'meetingFirstNames',
  'meetingMaNames', 'meetingNotes'];
const FIELD_KEYS = ['timestamp', 'date', 'isLate', ...BOOL_KEYS, ...COUNT_KEYS, ...MONEY_KEYS, ...TEXT_KEYS];

const COLUMN_OVERRIDES = { timestamp: 'submitted_at', date: 'checkin_date' };
/** JS key → 資料表欄位（camelCase 轉 snake_case） */
export const col = (k) => COLUMN_OVERRIDES[k] || k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

const LOG_SELECT = '*, member:members(name, line_uid)';
const rowToLog = (r) => ({
  ...Object.fromEntries(FIELD_KEYS.map((k) => [k, r[col(k)]])),
  ...Object.fromEntries(MONEY_KEYS.map((k) => [k, Number(r[col(k)]) || 0])), // numeric 可能以字串回傳
  memberId: r.member_id,
  name: r.member?.name || '',
  lineUid: r.member?.line_uid || ''
});
const rowToQuarter = (r) => r && ({ id: r.id, name: r.name, startStr: r.start_date, endStr: r.end_date });
const LINE_UID_RE = /^U[0-9a-f]{32}$/;

/** PostgREST 單次最多回 1000 筆，季報會超過，所以分頁讀完 */
async function selectAll(buildQuery) {
  const PAGE = 1000;
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

const sumBy = (arr, fn) => arr.reduce((acc, x) => acc + (fn(x) || 0), 0);
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export function createStore(sb) {
  return {
    /* ---------- 系統設定 ---------- */

    /** 取得系統／戰隊名稱（預設 'Power Team'） */
    async getTeamName() {
      try {
        const row = check(await sb.from('app_settings').select('value').eq('key', 'team_name').maybeSingle());
        const val = row && typeof row.value === 'string' ? row.value.trim() : '';
        return val || 'Power Team';
      } catch {
        return 'Power Team';
      }
    },

    /** 更新系統／戰隊名稱 */
    async setTeamName(name) {
      const clean = String(name || '').trim();
      if (!clean) throw new Error('系統名稱不可為空白');
      if (clean.length > 40) throw new Error('系統名稱請勿超過 40 個字');
      const { error } = await sb.from('app_settings').upsert({
        key: 'team_name',
        value: clean,
        updated_at: new Date().toISOString()
      });
      if (error) throw new Error(error.message);
      return clean;
    },

    /* ---------- 季度 ---------- */

    /** 今天所屬季度（名冊沒建立則 null） */
    async getCurrentQuarter() {
      return this.getQuarterForDate(today());
    },

    /** 包含某日期的季度（沒有則 null） */
    async getQuarterForDate(dateStr) {
      return rowToQuarter(check(await sb.from('quarters').select('*').lte('start_date', dateStr).gte('end_date', dateStr).maybeSingle()));
    },

    async listQuarters() {
      return check(await sb.from('quarters').select('*').order('start_date', { ascending: false })).map(rowToQuarter);
    },

    async requireCurrentQuarter() {
      const q = await this.getCurrentQuarter();
      if (!q) throw new Error(`本季（${quarterOf(today()).name}）名冊尚未建立，請管理員到後台建立`);
      return q;
    },

    /* ---------- 名冊與身分 ---------- */

    /** 某季名冊：[{ id, name, lineUid, boundAt, group, role }] */
    async getRoster(quarterId) {
      const rows = check(await sb.from('quarter_members')
        .select('group_no, role, member:members(id, name, line_uid, bound_at)')
        .eq('quarter_id', quarterId).order('member_id'));
      return rows.map((r) => ({
        id: r.member.id,
        name: r.member.name,
        lineUid: r.member.line_uid || '',
        boundAt: r.member.bound_at || '',
        group: r.group_no,
        role: r.role || '組員'
      }));
    },

    /** 目前季度名冊（沒有目前季度時回傳空陣列） */
    async getAllMembers() {
      const q = await this.getCurrentQuarter();
      return q ? this.getRoster(q.id) : [];
    },

    async getMemberByUid(lineUid) {
      if (!lineUid) return null;
      return (await this.getAllMembers()).find((m) => m.lineUid === lineUid) || null;
    },

    async getMemberByName(name) {
      const n = String(name || '').trim();
      if (!n) return null;
      return (await this.getAllMembers()).find((m) => m.name === n) || null;
    },

    /** 所有曾經存在的夥伴（含已離隊），依姓名排序 */
    async listAllMembers() {
      return (await selectAll(() => sb.from('members').select('id, name, line_uid, bound_at').order('name')))
        .map((r) => ({ id: r.id, name: r.name, isBound: !!r.line_uid, boundAt: r.bound_at || '' }));
    },

    async bindMember(name, lineUid) {
      if (!lineUid) return { success: false, message: '綁定失敗：缺少識別碼，請重試' };
      const uid = String(lineUid).trim();
      const target = await this.getMemberByName(name);
      if (!target) {
        const q = await this.getCurrentQuarter();
        return { success: false, message: q ? '找不到此姓名（不在本季名冊），請聯繫組長確認' : `本季（${quarterOf(today()).name}）名冊尚未建立，請聯繫管理員` };
      }
      // 防止冒名覆蓋別人已綁定的身分
      if (target.lineUid && target.lineUid !== uid) {
        return { success: false, message: '該夥伴姓名已被其他帳號綁定，若有疑問請聯繫組長' };
      }

      // 一個 UID 只對應一位夥伴：先清掉此 UID 在其他人身上的舊綁定
      check(await sb.from('members').update({ line_uid: null, bound_at: null }).eq('line_uid', uid).neq('id', target.id));
      check(await sb.from('members').update({ line_uid: uid, bound_at: new Date().toISOString() }).eq('id', target.id));

      return { success: true, id: target.id, name: target.name, group: Number(target.group), role: String(target.role) };
    },

    /* ---------- 後台 ---------- */

    /** roster: [{ name, group, role }]，整份覆寫；季度不存在就建立，新姓名自動建立夥伴 */
    async saveRoster(quarterName, roster) {
      check(await sb.rpc('save_quarter_roster', {
        p_quarter: quarterName,
        p_roster: roster.map((r) => ({ name: String(r.name || '').trim(), group_no: Number(r.group), role: r.role || '組員' }))
      }));
    },

    /** 解除 LINE 綁定（換手機／換帳號時用），回傳被解除的姓名；打卡紀錄不受影響 */
    async unbindMember(memberId) {
      const rows = check(await sb.from('members').update({ line_uid: null, bound_at: null }).eq('id', memberId).select('name'));
      if (!rows || rows.length === 0) throw new Error('找不到此夥伴');
      return rows[0].name;
    },

    /** 刪除夥伴（同時從各季名冊移除）；有打卡紀錄就拒絕，保留歷史 */
    async deleteMember(memberId) {
      const { count, error } = await sb.from('daily_checkins').select('id', { count: 'exact', head: true }).eq('member_id', memberId);
      if (error) throw new Error(error.message);
      if (count > 0) throw new Error(`這位夥伴有 ${count} 筆打卡紀錄，不能刪除（要停用請在名冊按 ✕ 離隊）`);
      const rows = check(await sb.from('members').delete().eq('id', memberId).select('name'));
      if (!rows || rows.length === 0) throw new Error('找不到此夥伴');
      return rows[0].name;
    },

    /** 後台手動綁定：填入 LINE UID（夥伴在 LINE 傳 /id 可查到）；已被別人綁定就拒絕 */
    async adminBindMember(memberId, lineUid) {
      const uid = String(lineUid || '').trim();
      if (!LINE_UID_RE.test(uid)) throw new Error('LINE UID 格式錯誤，應為 U 開頭加 32 碼英數字');
      const owner = check(await sb.from('members').select('id, name').eq('line_uid', uid).maybeSingle());
      if (owner && owner.id !== memberId) throw new Error(`這個 LINE 帳號已綁定「${owner.name}」，請先解除`);
      const rows = check(await sb.from('members').update({ line_uid: uid, bound_at: new Date().toISOString() }).eq('id', memberId).select('name'));
      if (!rows || rows.length === 0) throw new Error('找不到此夥伴');
      return rows[0].name;
    },

    /* ---------- Leader 固定關聯（跨季、跨組） ---------- */

    /** 依 LINE UID 查 members 表（不限是否在本季名冊） */
    async getPersonByUid(lineUid) {
      if (!lineUid) return null;
      return check(await sb.from('members').select('id, name, line_uid').eq('line_uid', lineUid).maybeSingle());
    },

    /** 讀取所有夥伴的 Leader 關聯：{ [memberId]: [leaderId, ...] } */
    async listMemberLeadersMap() {
      const rows = await selectAll(() => sb.from('member_leaders').select('member_id, leader_id').order('leader_id'));
      const map = {};
      rows.forEach((r) => {
        if (!map[r.member_id]) map[r.member_id] = [];
        map[r.member_id].push(Number(r.leader_id));
      });
      return map;
    },

    /** 設定某位夥伴的 Leader 清單（整組覆蓋；不可包含自己） */
    async setMemberLeaders(memberId, leaderIds) {
      const mid = Number(memberId);
      if (!mid) throw new Error('缺少夥伴');
      const cleanIds = [...new Set((leaderIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0 && id !== mid))];
      const { error: delErr } = await sb.from('member_leaders').delete().eq('member_id', mid);
      if (delErr) throw new Error(delErr.message);
      if (cleanIds.length > 0) {
        const { error: insErr } = await sb.from('member_leaders').insert(cleanIds.map((lid) => ({ member_id: mid, leader_id: lid })));
        if (insErr) throw new Error(insErr.message);
      }
      return cleanIds;
    },

    /** 判斷某位人員是否被設為任何人的 Leader */
    async isLeader(memberId) {
      if (!memberId) return false;
      const rows = check(await sb.from('member_leaders').select('member_id').eq('leader_id', Number(memberId)).range(0, 0));
      return rows.length > 0;
    },

    /** 取得某位 Leader 名下所有夥伴的 member_id */
    async getLeaderSubordinateIds(leaderId) {
      if (!leaderId) return [];
      const rows = await selectAll(() => sb.from('member_leaders').select('member_id').eq('leader_id', Number(leaderId)));
      return rows.map((r) => Number(r.member_id));
    },

    /* ---------- 打卡 ---------- */

    /** 寫入打卡；同日同人已有紀錄則覆蓋。回傳成員 id */
    async saveDailyLog(p) {
      const quarter = await this.getQuarterForDate(p.date);
      if (!quarter) throw new Error(`${quarterOf(p.date).name} 名冊尚未建立，無法打卡，請聯繫管理員`);
      const name = String(p.name || '').trim();
      const member = (await this.getRoster(quarter.id)).find((m) => m.name === name);
      if (!member) throw new Error(`「${name}」不在 ${quarter.name} 名冊中，無法打卡這一天`);

      const row = {
        member_id: member.id,
        checkin_date: p.date,
        is_late: !!p.isLate,
        submitted_at: new Date().toISOString()
      };
      BOOL_KEYS.forEach((k) => { row[col(k)] = !!p[k]; });
      COUNT_KEYS.forEach((k) => {
        const v = Number(p[k] || 0);
        if (!Number.isInteger(v) || v < 0) throw new Error(`欄位 ${k} 必須是 0 以上的整數`);
        row[col(k)] = v;
      });
      MONEY_KEYS.forEach((k) => { row[col(k)] = Number(p[k] || 0) || 0; });
      TEXT_KEYS.forEach((k) => { row[col(k)] = String(p[k] || ''); });

      const { error } = await sb.from('daily_checkins').upsert(row, { onConflict: 'member_id,checkin_date' });
      if (error) throw new Error(error.message);
      return member.id;
    },

    async getLogsInRange(startDateStr, endDateStr, memberId) {
      const rows = await selectAll(() => {
        let q = sb.from('daily_checkins').select(LOG_SELECT).gte('checkin_date', startDateStr).lte('checkin_date', endDateStr);
        if (memberId) q = q.eq('member_id', memberId);
        return q.order('id');
      });
      return rows.map(rowToLog);
    },

    /** 某夥伴在指定日期的打卡（沒有則 null） */
    async getDateLog(memberId, dateStr) {
      return (await this.getLogsInRange(dateStr, dateStr, memberId))[0] || null;
    },

    async getMemberCurrentWeekStats(memberId, targetWeekRange) {
      if (!memberId) return null;
      const weekRange = targetWeekRange || getCurrentWeekRange();
      const logs = await this.getLogsInRange(weekRange.startStr, weekRange.endStr, memberId);
      const s = (k) => sumBy(logs, (c) => c[k]);
      return {
        weekLabel: weekRange.weekLabel,
        readGoal: sumBy(logs, (c) => (c.readGoal ? 1 : 0)),
        listenAudio: sumBy(logs, (c) => (c.listenAudio ? 1 : 0)),
        newListCount: s('newListCount'),
        trustBuilding: s('trustBuilding'),
        followUp: s('followUp'),
        meetingScheduled: s('meetingScheduled'),
        meetingFirst: s('meetingFirst'),
        meetingMa: s('meetingMa'),
        meetingShow: s('meetingShow'),
        meetingTotal: s('meetingFirst') + s('meetingMa'),
        newCustomer: s('newCustomer'),
        repeatCustomer: s('repeatCustomer'),
        cashProfit: s('cashProfit'),
        bv: s('bv'),
        tickets: s('tickets'),
        sponsor: s('sponsor')
      };
    },

    /** 歷史打卡紀錄：日期由新到舊，可依日期區間、組別、單一成員篩選，分頁載入 */
    async getHistory({ memberId, memberIds, startDate, endDate, offset = 0, limit = 30 } = {}) {
      const lim = Math.min(Math.max(Number(limit) || 30, 1), 100);
      const off = Math.max(Number(offset) || 0, 0);
      if (Array.isArray(memberIds) && memberIds.length === 0) {
        return { logs: [], hasMore: false, nextOffset: off };
      }
      let q = sb.from('daily_checkins').select(LOG_SELECT);
      if (memberId) q = q.eq('member_id', Number(memberId));
      else if (Array.isArray(memberIds)) q = q.in('member_id', memberIds.map(Number));
      if (startDate) q = q.gte('checkin_date', startDate);
      if (endDate) q = q.lte('checkin_date', endDate);
      const rows = check(await q.order('checkin_date', { ascending: false }).order('id', { ascending: false }).range(off, off + lim));
      return { logs: rows.slice(0, lim).map(rowToLog), hasMore: rows.length > lim, nextOffset: off + lim };
    },

    /** 本季打卡紀錄匯出資料（固定本季區間，可選全部組別／指定組別／指定個人） */
    async getQuarterExport({ scope = 'all', group = '', memberId = '' } = {}) {
      const current = await this.requireCurrentQuarter();
      const roster = (await this.getRoster(current.id)).filter((m) => Number(m.group) > 0);
      const groups = [...new Set(roster.map((m) => Number(m.group)))].sort((a, b) => a - b);

      let targetMembers = roster;
      let queryMemberId = null;

      if (scope === 'member' && memberId) {
        queryMemberId = Number(memberId);
        const found = roster.find((m) => m.id === queryMemberId);
        if (found) {
          targetMembers = [found];
        } else {
          const all = await this.listAllMembers();
          const legacy = all.find((m) => m.id === queryMemberId);
          targetMembers = legacy ? [{ id: legacy.id, name: legacy.name, group: 0, role: '' }] : [];
        }
      } else if (scope === 'group' && group) {
        const gNum = Number(group);
        targetMembers = roster.filter((m) => Number(m.group) === gNum);
      }

      const memberInfoById = new Map(targetMembers.map((m) => [m.id, m]));
      const memberInfoByName = new Map(targetMembers.map((m) => [m.name, m]));

      let logs = [];
      if (queryMemberId) {
        logs = await this.getLogsInRange(current.startStr, current.endStr, queryMemberId);
      } else if (targetMembers.length > 0) {
        const allLogs = await this.getLogsInRange(current.startStr, current.endStr);
        logs = allLogs.filter((l) => memberInfoByName.has(l.name));
      }

      const enrichedLogs = logs.map((l) => {
        const info = memberInfoByName.get(l.name) || memberInfoById.get(queryMemberId);
        return {
          ...l,
          group: info ? Number(info.group) : 0,
          role: info ? (info.role || '') : ''
        };
      });

      return {
        success: true,
        quarterName: current.name,
        startDate: current.startStr,
        endDate: current.endStr,
        scope,
        groups: scope === 'group' && group ? [Number(group)] : groups,
        members: targetMembers.map((m) => ({ id: m.id, name: m.name, group: Number(m.group), role: m.role || '組員' })),
        logs: enrichedLogs
      };
    },

    /** 核心 API：跨隊伍、跨時間維度（週/月/季）之團隊戰況（支援 groupId='my_team' 檢視 Leader 團隊） */
    async getTeamPerformanceData(period, param, groupId, lineUid = '') {
      const n = now();
      const current = await this.requireCurrentQuarter();
      const currentWeeks = getQuarterWeeks(current.startStr, current.endStr);

      let startDateStr = '';
      let endDateStr = '';
      let periodLabel = '';

      if (period === 'month') {
        const year = n.getUTCFullYear();
        const month = n.getUTCMonth();
        const firstDay = ymd(year, month, 1);
        const lastDay = ymd(year, month + 1, 0);
        startDateStr = formatDate(firstDay, 'yyyy-MM-dd');
        endDateStr = formatDate(lastDay, 'yyyy-MM-dd');
        periodLabel = `${month + 1} 月份戰報 (${formatDate(firstDay, 'M/d')}～${formatDate(lastDay, 'M/d')})`;
      } else if (period === 'quarter') {
        startDateStr = current.startStr;
        endDateStr = current.endStr;
        periodLabel = `${current.name} 季度總戰報 (${startDateStr}～${endDateStr})`;
      } else {
        const paramStr = (typeof param === 'string') ? param.trim() : '';
        const q4Weeks = currentWeeks;
        /** 包含某日期的那一週（已在季度邊界切開） */
        const weekOf = (dateStr) => {
          const q = quarterOf(dateStr);
          return getQuarterWeeks(q.startStr, q.endStr).find((w) => w.startStr <= dateStr && dateStr <= w.endStr);
        };
        if (paramStr === 'previous' || paramStr === 'last') {
          const w = weekOf(getPreviousWeekRange(n).startStr);
          startDateStr = w.startStr;
          endDateStr = w.endStr;
          periodLabel = `第 ${w.weekNum} 週戰報 (${w.weekLabel})`;
        } else if (paramStr && paramStr !== 'current') {
          const matchedWeek = q4Weeks.find((w) => w.weekLabel === paramStr);
          if (matchedWeek) {
            startDateStr = matchedWeek.startStr;
            endDateStr = matchedWeek.endStr;
            periodLabel = `第 ${matchedWeek.weekNum} 週戰報 (${matchedWeek.weekLabel})`;
          } else {
            periodLabel = `戰報 (${paramStr})`;
            const parts = paramStr.split('～');
            if (parts.length === 2) {
              const y = n.getUTCFullYear();
              const p0 = parts[0].trim().split('/');
              const p1 = parts[1].trim().split('/');
              if (p0.length === 2 && p1.length === 2) {
                startDateStr = formatDate(ymd(y, parseInt(p0[0], 10) - 1, parseInt(p0[1], 10)), 'yyyy-MM-dd');
                endDateStr = formatDate(ymd(y, parseInt(p1[0], 10) - 1, parseInt(p1[1], 10)), 'yyyy-MM-dd');
              }
            }
          }
        }

        if (!startDateStr || !endDateStr) {
          const w = weekOf(today());
          startDateStr = w.startStr;
          endDateStr = w.endStr;
          periodLabel = `本週戰報 (${w.weekLabel})`;
        }
      }

      // 名冊與「本季」範圍：週報用該週所屬季度（例如換季後看上一季最後一週），月報與季報用目前季度
      const periodQuarter = (period === 'month' || period === 'quarter') ? current : ((await this.getQuarterForDate(startDateStr)) || current);
      const allMembers = await this.getRoster(periodQuarter.id);

      // 全體時排除第 0 組預備名額
      const availableGroups = [...new Set(
        allMembers.map((m) => Number(m.group)).filter((g) => g > 0)
      )].sort((a, b) => a - b);
      const isMyTeam = groupId === 'my_team';
      const targetGroup = isMyTeam ? 'my_team' : ((groupId && groupId !== 'all') ? Number(groupId) : 'all');

      let filteredMembers;
      if (isMyTeam) {
        const leader = lineUid ? await this.getPersonByUid(lineUid) : null;
        if (!leader) {
          filteredMembers = [];
        } else {
          const subIds = await this.getLeaderSubordinateIds(leader.id);
          const teamIdSet = new Set([leader.id, ...subIds]);
          // 僅保留該期在正式名冊內（排除第 0 組預備名額）的 Leader 本人與下屬夥伴
          filteredMembers = allMembers.filter((m) => Number(m.group) > 0 && teamIdSet.has(m.id));
        }
      } else {
        filteredMembers = targetGroup === 'all'
          ? allMembers.filter((m) => Number(m.group) > 0)
          : allMembers.filter((m) => Number(m.group) === targetGroup);
      }

      const logs = await this.getLogsInRange(startDateStr, endDateStr);

      const memberMap = {};
      filteredMembers.forEach((m) => {
        memberMap[m.name] = {
          name: m.name, group: m.group, role: m.role,
          checkinDates: new Set(), fbPostDays: 0, strangerChat: 0,
          newListCount: 0, newListNames: [], trustBuilding: 0, followUp: 0, followUpNames: [],
          meetingScheduled: 0, meetingFirst: 0, meetingFirstNames: [], meetingMa: 0, meetingMaNames: [],
          meetingShow: 0, meetingNotes: [], samples: 0, bv: 0, tickets: 0,
          newCustomer: 0, repeatCustomer: 0, cashProfit: 0, sponsor: 0,
          readGoalDays: 0, listenAudioDays: 0
        };
      });

      const pushUnique = (arr, v) => { if (v && !arr.includes(v)) arr.push(v); };
      logs.forEach((l) => {
        const m = memberMap[l.name];
        if (!m) return;
        m.checkinDates.add(l.date);
        if (l.fbPost) m.fbPostDays += 1;
        if (l.readGoal) m.readGoalDays += 1;
        if (l.listenAudio) m.listenAudioDays += 1;
        m.strangerChat += l.strangerChat;
        m.newListCount += l.newListCount;
        pushUnique(m.newListNames, l.newListNames);
        m.trustBuilding += l.trustBuilding;
        m.followUp += l.followUp;
        pushUnique(m.followUpNames, l.followUpNames);
        m.meetingScheduled += l.meetingScheduled;
        m.meetingFirst += l.meetingFirst;
        pushUnique(m.meetingFirstNames, l.meetingFirstNames);
        m.meetingMa += l.meetingMa;
        pushUnique(m.meetingMaNames, l.meetingMaNames);
        m.meetingShow += l.meetingShow;
        pushUnique(m.meetingNotes, l.meetingNotes);
        m.samples += l.samples;
        m.bv += l.bv;
        m.tickets += l.tickets;
        m.newCustomer += l.newCustomer;
        m.repeatCustomer += l.repeatCustomer;
        m.cashProfit += l.cashProfit;
        m.sponsor += l.sponsor;
      });

      const membersResult = Object.values(memberMap).map((m) => ({
        name: m.name,
        group: m.group,
        role: m.role,
        checkinDays: m.checkinDates.size,
        totalMeetings: m.meetingScheduled + m.meetingFirst + m.meetingMa + m.meetingShow,
        meetings: {
          scheduled: m.meetingScheduled,
          first: m.meetingFirst,
          firstNames: m.meetingFirstNames.join('、'),
          ma: m.meetingMa,
          maNames: m.meetingMaNames.join('、'),
          show: m.meetingShow,
          notes: m.meetingNotes.join('、')
        },
        meetingFirstNames: m.meetingFirstNames.join('、'),
        meetingMaNames: m.meetingMaNames.join('、'),
        bv: m.bv,
        sponsor: m.sponsor,
        newListCount: m.newListCount,
        newListNames: m.newListNames.join('、'),
        trustBuilding: m.trustBuilding,
        followUp: m.followUp,
        followUpNames: m.followUpNames.join('、'),
        samples: m.samples,
        tickets: m.tickets,
        newCustomer: m.newCustomer,
        repeatCustomer: m.repeatCustomer,
        cashProfit: m.cashProfit,
        fbPostDays: m.fbPostDays,
        strangerChat: m.strangerChat,
        readGoal: m.readGoalDays,
        listenAudio: m.listenAudioDays
      }));

      const activeMembers = membersResult.filter((m) => m.checkinDays > 0).length;
      const totalMembers = membersResult.length;
      const checkinRate = totalMembers > 0 ? Math.round((activeMembers / totalMembers) * 100) : 0;

      const top3 = (arr, valueFn, cmp) => [...arr].filter((m) => valueFn(m) > 0).sort(cmp || ((a, b) => valueFn(b) - valueFn(a))).slice(0, 3);
      const buyers = (m) => m.newCustomer + m.repeatCustomer;

      // 本季榮譽榜（全季累計）
      let quarterRankings = null;
      try {
        const qLogs = (period === 'quarter') ? logs : await this.getLogsInRange(periodQuarter.startStr, periodQuarter.endStr);
        const qMemberMap = {};
        filteredMembers.forEach((m) => {
          qMemberMap[m.name] = { name: m.name, group: m.group, bv: 0, buyers: 0, profit: 0, tickets: 0, sponsor: 0 };
        });
        qLogs.forEach((l) => {
          const qm = qMemberMap[l.name];
          if (!qm) return;
          qm.bv += Number(l.bv) || 0;
          qm.buyers += (Number(l.newCustomer) || 0) + (Number(l.repeatCustomer) || 0);
          qm.profit += Number(l.cashProfit) || 0;
          qm.tickets += Number(l.tickets) || 0;
          qm.sponsor += Number(l.sponsor) || 0;
        });
        const qMembers = Object.values(qMemberMap);
        quarterRankings = {
          topBv: top3(qMembers, (m) => m.bv).map((m) => ({ name: m.name, group: m.group, value: m.bv, sub: `${m.bv.toLocaleString()} BV` })),
          topRetail: top3(qMembers, (m) => m.buyers, (a, b) => (b.buyers - a.buyers) || (b.profit - a.profit))
            .map((m) => ({ name: m.name, group: m.group, value: m.buyers, sub: `${m.buyers} 位顧客` })),
          topTickets: top3(qMembers, (m) => m.tickets).map((m) => ({ name: m.name, group: m.group, value: m.tickets, sub: `${m.tickets} 張票` })),
          topSponsors: top3(qMembers, (m) => m.sponsor).map((m) => ({ name: m.name, group: m.group, value: m.sponsor, sub: `${m.sponsor} 位夥伴` }))
        };
      } catch (e) {
        console.log('[getTeamPerformanceData] 計算 quarterRankings 異常: ' + e);
      }

      return {
        success: true,
        period,
        periodLabel,
        startDate: startDateStr,
        endDate: endDateStr,
        groupId: targetGroup,
        availableGroups,
        quarterName: current.name,
        availableWeeks: currentWeeks.map((w) => w.weekLabel),
        teamSummary: {
          totalBv: sumBy(membersResult, (m) => m.bv),
          totalBuyers: sumBy(membersResult, buyers),
          totalRetailProfit: sumBy(membersResult, (m) => m.cashProfit),
          totalTickets: sumBy(membersResult, (m) => m.tickets),
          totalShows: sumBy(membersResult, (m) => m.meetings.show),
          totalSponsors: sumBy(membersResult, (m) => m.sponsor),
          totalMeetings: sumBy(membersResult, (m) => m.totalMeetings),
          totalNewList: sumBy(membersResult, (m) => m.newListCount),
          activeMembers,
          totalMembers,
          checkinRate: `${checkinRate}%`
        },
        rankings: {
          topBv: top3(membersResult, (m) => m.bv).map((m) => ({ name: m.name, group: m.group, value: m.bv, sub: `${m.bv.toLocaleString()} BV` })),
          topRetail: top3(membersResult, buyers, (a, b) => (buyers(b) - buyers(a)) || (b.cashProfit - a.cashProfit))
            .map((m) => ({ name: m.name, group: m.group, value: buyers(m), sub: `${buyers(m)} 位顧客` })),
          topTickets: top3(membersResult, (m) => m.tickets).map((m) => ({ name: m.name, group: m.group, value: m.tickets, sub: `${m.tickets} 張票` })),
          topSponsors: top3(membersResult, (m) => m.sponsor).map((m) => ({ name: m.name, group: m.group, value: m.sponsor, sub: `${m.sponsor} 位夥伴` })),
          topMeetings: top3(membersResult, (m) => m.totalMeetings).map((m) => ({ name: m.name, group: m.group, value: m.totalMeetings, sub: `${m.totalMeetings} 場會面` })),
          topNewList: top3(membersResult, (m) => m.newListCount).map((m) => ({ name: m.name, group: m.group, value: m.newListCount, sub: `${m.newListCount} 位名單` }))
        },
        quarterRankings,
        members: membersResult
      };
    },

    /**
     * MUFO 榮譽榜（原 getMufoStatsFromQ4Sheet），以 refDate 所屬季度計算。原 2026.Q4 工作表本來就是對打卡紀錄做 SUMIFS，
     * 所以這裡直接從 daily_checkins 算出同樣的兩種口徑再取大值：
     * - 月 BV：①週次起始或結束日落在當月的週加總（原 Q4 表口徑）②當月日曆加總，取大者
     * - 月MUFO：月 BV >= 500；MUFO(BV)：季 BV >= 1500；MUFO：季 BV >= 1500 且招募 >= 2
     */
    async getMufoStats(refDate) {
      const d = refDate ? new Date(refDate) : now();
      const monthKey = formatDate(d, 'yyyy-MM');
      const monthStart = `${monthKey}-01`;
      const monthEnd = formatDate(ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, 0), 'yyyy-MM-dd');
      const quarter = (await this.getQuarterForDate(formatDate(d, 'yyyy-MM-dd'))) || (await this.requireCurrentQuarter());
      const q4Weeks = getQuarterWeeks(quarter.startStr, quarter.endStr);

      const statsByMember = {};
      (await this.getRoster(quarter.id)).forEach((m) => {
        if (Number(m.group) > 0) {
          statsByMember[m.name] = { name: m.name, group: Number(m.group), monthBv: 0, weekMonthBv: 0, calMonthBv: 0, quarterBv: 0, quarterSponsor: 0 };
        }
      });

      const monthWeeks = q4Weeks.filter((w) => w.startStr.startsWith(monthKey) || w.endStr.startsWith(monthKey));
      const qLogs = await this.getLogsInRange(q4Weeks[0].startStr, q4Weeks[q4Weeks.length - 1].endStr);
      qLogs.forEach((l) => {
        const s = statsByMember[l.name];
        if (!s) return;
        s.quarterBv += l.bv;
        s.quarterSponsor += l.sponsor;
        if (monthWeeks.some((w) => l.date >= w.startStr && l.date <= w.endStr)) s.weekMonthBv += l.bv;
      });
      (await this.getLogsInRange(monthStart, monthEnd)).forEach((l) => {
        const s = statsByMember[l.name];
        if (s) s.calMonthBv += l.bv;
      });

      const memberList = Object.values(statsByMember);
      memberList.forEach((m) => { m.monthBv = Math.max(m.weekMonthBv, m.calMonthBv); });

      const monthMufo = memberList.filter((m) => m.monthBv >= 500).sort((a, b) => b.monthBv - a.monthBv)
        .map((m) => ({ name: m.name, group: m.group, bv: m.monthBv }));
      const mufo = memberList.filter((m) => m.quarterBv >= 1500 && m.quarterSponsor >= 2).sort((a, b) => b.quarterBv - a.quarterBv)
        .map((m) => ({ name: m.name, group: m.group, bv: m.quarterBv, sponsor: m.quarterSponsor }));
      const mufoNameSet = new Set(mufo.map((m) => m.name));
      const mufoBv = memberList.filter((m) => m.quarterBv >= 1500).sort((a, b) => b.quarterBv - a.quarterBv)
        .map((m) => ({ name: m.name, group: m.group, bv: m.quarterBv, sponsor: m.quarterSponsor, isFullMufo: mufoNameSet.has(m.name) }));

      return { monthMufo, mufoBv, mufo, memberStats: statsByMember };
    }
  };
}
