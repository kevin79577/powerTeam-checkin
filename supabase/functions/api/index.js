/**
 * index.js
 * Supabase Edge Function 入口，取代 Code.gs 的 doGet / doPost。
 *
 *   GET  ?action=getInitialData|getDateLog|getPersonalSummary|getTeamPerformance|getHistory → LIFF 前端
 *   POST {action:'bind'|'submitDaily'}                                                    → LIFF 前端
 *   POST {action:'admin*', adminKey}                                                      → admin.html 後台
 *   POST 帶 X-Line-Signature                                                       → LINE Webhook
 *
 * 部署時要加 --no-verify-jwt（LINE 與前端都不會帶 Supabase JWT），Webhook 由 LINE 簽章把關。
 */
import { createClient } from 'npm:@supabase/supabase-js@2';
import { CONFIG, loadConfig } from './config.js';
import { createStore } from './db.js';
import { LineService } from './line.js';
import { now, today, getCurrentWeekRange, getPreviousWeekRange, last7DaysRange, quarterOf, quarterByName, nextQuarter } from './time.js';

const env = Deno.env.toObject();
loadConfig(env);
const sb = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const store = createStore(sb);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
});

const liffUrl = (page) => `https://liff.line.me/${CONFIG.LINE.LIFF_ID}?page=${page}`;

/** 個人本週行動總結（原本交給 Gemini 排版，現在直接套同一份模板） */
function buildPersonalSummaryText(memberName, weekRangeStr, stats, logs) {
  const join = (field, sep, fallback) => logs.map((l) => l[field]).filter(Boolean).join(sep) || fallback;
  return `${memberName}｜本週行動總結（${weekRangeStr}）

本周打卡 ${logs.length}/7 天，持續按表操課！

【拓展人脈】
• FB 貼文／限動：${logs.filter((l) => l.fbPost).length}/7
• 陌生朋友／社團留言互動：共 ${stats.strangerChat} 則
• 新增名單：共 ${stats.newList} 位（名單紀錄：${join('newListNames', '、', '無新增')}）

【關係經營】
• 培養信任（潛在人選）：共 ${stats.trust} 位
• 跟進互動（顧客/夥伴）：共 ${stats.follow} 位（跟進紀錄：${join('followUpNames', '、', '持續跟進中')}）
• 排約：共 ${stats.meetingScheduled} 次（一訪: ${stats.meetingFirst}，美安會面: ${stats.meetingMa}）
（會面細節：${join('meetingNotes', '；', '無特別排約')}）

【美安業績】
• 試用包：${stats.samples} 包
• BV 業績：${stats.bv} BV
• 賣票：${stats.tickets} 張
• 展示計劃：${stats.meetingShow} 次
• 新增顧客：${stats.newCustomer} 位
• 顧客回購：${stats.repeatCustomer} 位
• 本月招募累計：${stats.sponsor} 位`;
}

function sumWeeklyStats(logs) {
  const s = (k) => logs.reduce((acc, cur) => acc + (cur[k] || 0), 0);
  return {
    bv: s('bv'), newList: s('newListCount'), trust: s('trustBuilding'), follow: s('followUp'),
    meetingScheduled: s('meetingScheduled'), meetingFirst: s('meetingFirst'), meetingMa: s('meetingMa'),
    meetingShow: s('meetingShow'), samples: s('samples'), tickets: s('tickets'),
    newCustomer: s('newCustomer'), repeatCustomer: s('repeatCustomer'), sponsor: s('sponsor'),
    strangerChat: s('strangerChat')
  };
}

/* ======================= LIFF 前端 API ======================= */

async function handleGet(params) {
  const action = params.get('action');
  const lineUid = params.get('lineUid') || '';
  const dateStr = params.get('date') || today();

  if (action === 'getAppSettings') {
    return { success: true, teamName: CONFIG.APP.TEAM_NAME };
  }

  if (action === 'getInitialData') {
    const allMembers = await store.getAllMembers();
    const currentMember = allMembers.find((m) => lineUid && m.lineUid === lineUid) || null;
    const boundPerson = currentMember || (lineUid ? await store.getPersonByUid(lineUid) : null);
    const isLeader = boundPerson ? await store.isLeader(boundPerson.id) : false;
    return {
      success: true,
      teamName: CONFIG.APP.TEAM_NAME,
      isBound: !!currentMember,
      isLeader,
      currentMember,
      weekStats: currentMember ? await store.getMemberCurrentWeekStats(currentMember.id) : null,
      todayLog: currentMember ? await store.getDateLog(currentMember.id, dateStr) : null,
      memberList: allMembers.filter((m) => Number(m.group) > 0).map((m) => ({
        name: m.name, group: m.group, role: m.role, isBound: !!m.lineUid
      }))
    };
  }

  if (action === 'getDateLog') {
    const name = params.get('name') || '';
    const member = name ? await store.getMemberByName(name) : await store.getMemberByUid(lineUid);
    if (!member) return { success: false, message: '尚未綁定身分', date: dateStr, log: null };
    return { success: true, date: dateStr, log: await store.getDateLog(member.id, dateStr) };
  }

  if (action === 'getPersonalSummary') {
    const member = await store.getMemberByUid(lineUid);
    if (!member) return { success: false, message: '尚未綁定身分' };
    const r = last7DaysRange();
    const logs = await store.getLogsInRange(r.startStr, r.endStr, member.id);
    return { success: true, summary: buildPersonalSummaryText(member.name, r.weekLabel, sumWeeklyStats(logs), logs) };
  }

  if (action === 'getHistory') {
    const offset = Number(params.get('offset')) || 0;
    const memberId = params.get('memberId') || '';
    const group = params.get('group') || '';
    const startDate = params.get('startDate') || '';
    const endDate = params.get('endDate') || '';

    const currentQ = await store.getCurrentQuarter();
    const currentRoster = currentQ ? (await store.getRoster(currentQ.id)) : [];
    const rosterById = new Map(currentRoster.map((m) => [m.id, m]));

    let memberIds;
    if (!memberId && group && group !== 'all') {
      const gNum = Number(group);
      memberIds = currentRoster.filter((m) => Number(m.group) === gNum).map((m) => m.id);
    }

    const result = await store.getHistory({
      memberId,
      memberIds,
      startDate,
      endDate,
      offset,
      limit: params.get('limit') || 30
    });

    // 第一頁順便給篩選用的成員清單（帶本季組別與身份，含已離隊）、可用組別、預設當週區間
    if (offset === 0) {
      const allMembers = await store.listAllMembers();
      result.members = allMembers.map((m) => {
        const r = rosterById.get(m.id);
        return { id: m.id, name: m.name, group: r ? Number(r.group) : null, role: r ? (r.role || '組員') : '' };
      });
      result.groups = [...new Set(currentRoster.map((m) => Number(m.group)).filter((g) => g > 0))].sort((a, b) => a - b);
      const curWeek = getCurrentWeekRange();
      result.defaultWeek = { startDate: curWeek.startStr, endDate: curWeek.endStr };
      if (currentQ) result.quarter = { name: currentQ.name, startDate: currentQ.startStr, endDate: currentQ.endStr };
    }
    return { success: true, ...result };
  }

  if (action === 'getQuarterExport') {
    return store.getQuarterExport({
      scope: params.get('scope') || 'all',
      group: params.get('group') || '',
      memberId: params.get('memberId') || ''
    });
  }

  if (action === 'getTeamPerformance') {
    const perf = await store.getTeamPerformanceData(
      params.get('period') || 'week',
      params.get('param') || 'current',
      params.get('groupId') || 'all',
      lineUid
    );
    return { ...perf, teamName: CONFIG.APP.TEAM_NAME };
  }

  return { success: false, message: '未知的 Action' };
}

async function handleAdmin(body) {
  if (!env.ADMIN_PASSWORD) return { success: false, message: '尚未設定 ADMIN_PASSWORD，後台停用中' };
  if (!safeEqual(body.adminKey || '', env.ADMIN_PASSWORD)) return { success: false, message: '管理密碼錯誤', authError: true };

  if (body.action === 'adminGetState') {
    // 可編輯的季度：已建立名冊的季度 + 本季 + 下一季（日曆季度，依今天日期自動判斷）
    const current = quarterOf(today());
    const saved = await store.listQuarters();
    const names = [...new Set([nextQuarter(current).name, current.name, ...saved.map((q) => q.name)])].sort().reverse();
    const quarterName = quarterByName(body.quarterName) ? body.quarterName : current.name;
    const q = saved.find((x) => x.name === quarterName);
    const [allMembers, leadersMap] = await Promise.all([
      store.listAllMembers(),
      store.listMemberLeadersMap()
    ]);
    return {
      success: true,
      teamName: CONFIG.APP.TEAM_NAME,
      currentName: current.name,
      quarters: names.map((name) => ({ name, ...quarterByName(name), exists: saved.some((x) => x.name === name) })),
      quarterName,
      exists: !!q,
      roster: q ? (await store.getRoster(q.id)).map((m) => ({ id: m.id, name: m.name, group: m.group, role: m.role })) : [],
      members: allMembers.map((m) => ({ ...m, leaderIds: leadersMap[m.id] || [] }))
    };
  }

  if (body.action === 'adminSaveRoster') {
    const roster = Array.isArray(body.roster) ? body.roster : null;
    if (!quarterByName(body.quarterName) || !roster) return { success: false, message: '缺少季度或名冊' };
    const names = new Set();
    for (const r of roster) {
      const name = String(r.name || '').trim();
      const group = Number(r.group);
      if (!name) return { success: false, message: '名冊中有空白姓名' };
      if (names.has(name)) return { success: false, message: `姓名重複：${name}` };
      if (!Number.isInteger(group) || group < 0 || group > 99) return { success: false, message: `${name} 的組別必須是 0～99 的整數` };
      names.add(name);
    }
    await store.saveRoster(body.quarterName, roster);
    return { success: true };
  }

  if (body.action === 'adminUnbindMember') {
    if (!Number(body.memberId)) return { success: false, message: '缺少夥伴' };
    const name = await store.unbindMember(Number(body.memberId));
    return { success: true, name };
  }

  if (body.action === 'adminDeleteMember') {
    if (!Number(body.memberId)) return { success: false, message: '缺少夥伴' };
    const name = await store.deleteMember(Number(body.memberId));
    return { success: true, name };
  }

  if (body.action === 'adminBindMember') {
    if (!Number(body.memberId)) return { success: false, message: '缺少夥伴' };
    const name = await store.adminBindMember(Number(body.memberId), body.lineUid);
    return { success: true, name };
  }

  if (body.action === 'adminSetMemberLeaders') {
    if (!Number(body.memberId)) return { success: false, message: '缺少夥伴' };
    const leaderIds = await store.setMemberLeaders(Number(body.memberId), Array.isArray(body.leaderIds) ? body.leaderIds : []);
    return { success: true, leaderIds };
  }

  if (body.action === 'adminSetTeamName') {
    const teamName = await store.setTeamName(body.teamName);
    CONFIG.APP.TEAM_NAME = teamName;
    return { success: true, teamName };
  }

  return { success: false, message: '未知的後台 Action' };
}

async function handlePost(body) {
  if (String(body.action || '').startsWith('admin')) return handleAdmin(body);

  if (body.action === 'bind') {
    const { name, lineUid, date } = body;
    if (!name || !lineUid) return { success: false, message: '缺少姓名或 LINE UID' };
    const result = await store.bindMember(name, lineUid);
    if (result.success) {
      result.weekStats = await store.getMemberCurrentWeekStats(result.id);
      result.todayLog = await store.getDateLog(result.id, date || today());
    }
    return result;
  }

  if (body.action === 'submitDaily') {
    const p = body.payload;
    if (!p || !p.name) return { success: false, message: '無效的打卡資料' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date || ''))) return { success: false, message: '打卡日期格式錯誤' };

    // 補打卡：選過去日期，或今天但已過截止時間
    const todayStr = today();
    p.isLate = p.date < todayStr || (p.date === todayStr && now().getUTCHours() >= CONFIG.RULES.DEADLINE_HOUR);

    if (!p.group || !p.name) {
      const member = await store.getMemberByUid(p.lineUid);
      if (member) {
        p.name = p.name || member.name;
        p.group = p.group || member.group;
        p.role = p.role || member.role;
      }
    }

    const memberId = await store.saveDailyLog(p);
    p.weekStats = await store.getMemberCurrentWeekStats(memberId);
    return {
      success: true,
      isLate: p.isLate,
      weekStats: p.weekStats,
      flexMessage: LineService.buildCheckinFlex(p),
      message: p.isLate ? '補打卡已記錄並標註！' : '今日打卡成功！'
    };
  }

  return { success: false, message: '未知的 Action' };
}

/* ======================= LINE Webhook ======================= */

function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyLineSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(rawBody)));
  const expected = btoa(String.fromCharCode(...mac));
  return safeEqual(expected, signature);
}

const notBoundText = (nameTag, withLink) => withLink
  ? `⚠️ ${nameTag}您尚未完成身分綁定！\n請先點擊下方連結進行身分綁定與打卡：\n👉 ${liffUrl('checkin')}`
  : `⚠️ ${nameTag}您尚未完成身分綁定！\n請先到打卡頁面完成初次綁定與打卡！💪`;

async function replyNotBound(replyToken, userId, groupId, withLink) {
  const displayName = await LineService.getUserDisplayName(userId, groupId);
  const nameTag = displayName ? `【${displayName}】` : '';
  return LineService.replyMessage(replyToken, [{ type: 'text', text: notBoundText(nameTag, withLink) }]);
}

async function senderName(userId) {
  const m = userId ? await store.getMemberByUid(userId) : null;
  return m ? m.name : '';
}

async function handleTextMessage(event) {
  const rawText = (event.message.text || '').trim();
  const userText = rawText.toLowerCase();
  const replyToken = event.replyToken;
  const source = event.source || {};
  const userId = source.userId || '';

  if (['/id', '/groupid', 'id', 'groupid'].includes(userText)) {
    const replyMsg = source.type === 'group'
      ? `📍 此群組 Group ID 為：\n${source.groupId}`
      : `👤 您的 LINE UID 為：\n${userId}`;
    return LineService.replyMessage(replyToken, [{ type: 'text', text: replyMsg }]);
  }

  if (rawText === '/額度' || rawText === '／額度') {
    const q = await LineService.getQuotaInfo();
    const quotaMsg = q.success
      ? `📊【LINE 推播訊息額度報告】\n• 本月上限：${q.totalQuota} 則\n• 目前已用：${q.totalUsage} 則\n• 剩餘可用：${q.remaining} 則\n\n` +
        '💡 備註：群組成員點選選單或機器人被動回覆均為 0 額度消耗，只有機器人主動定時推播才會計入。'
      : `⚠️ 額度查詢失敗：${q.message}`;
    return LineService.replyMessage(replyToken, [{ type: 'text', text: quotaMsg }]);
  }

  if (userText === '/打卡' || rawText === '／打卡' || userText === '打卡') {
    return LineService.replyMessage(replyToken, LineService.buildTodayCheckinMenuFlex(await senderName(userId)));
  }
  if (rawText === '/本週打卡' || rawText === '／本週打卡') {
    return LineService.replyMessage(replyToken, LineService.buildWeeklyCheckinMenuFlex(await senderName(userId)));
  }
  if (userText === '/提醒打卡' || rawText === '／提醒打卡' || userText === '提醒打卡') {
    return LineService.replyMessage(replyToken, LineService.buildReminderMenuFlex(await senderName(userId)));
  }
  if (['/週覆盤', '／週覆盤', '/週復盤', '／週復盤'].includes(rawText)) {
    return LineService.replyMessage(replyToken, LineService.buildWeeklyReviewMenuFlex(await senderName(userId)));
  }
}

const collectNames = (logs, field) => {
  const set = new Set();
  logs.forEach((l) => {
    if (l[field]) String(l[field]).split(/[,，、\s]+/).forEach((n) => { if (n.trim()) set.add(n.trim()); });
  });
  return Array.from(set).join('、');
};

async function handlePostback(data, replyToken, userId, source) {
  if (!data) return;
  const params = Object.fromEntries(new URLSearchParams(data));
  const action = params.action;
  const todayStr = today();
  const groupId = source.groupId || '';
  const reply = (messages) => LineService.replyMessage(replyToken, messages);
  const text = (t) => reply([{ type: 'text', text: t }]);

  if (action === 'send_today_checkin_card') {
    const member = await store.getMemberByUid(userId);
    if (!member) return replyNotBound(replyToken, userId, groupId, true);
    const myLog = await store.getDateLog(member.id, todayStr);
    if (!myLog) {
      return text(`【${member.name}】您今天 (${todayStr}) 尚未完成行動打卡喔！\n請點擊下方連結立即打卡，打完後就能隨時送出卡片囉！🎯\n👉 ${liffUrl('checkin')}`);
    }
    myLog.group = member.group;
    myLog.weekStats = await store.getMemberCurrentWeekStats(member.id);
    return reply(LineService.buildCheckinFlex(myLog));
  }

  if (action === 'send_weekly_checkin_card') {
    const member = await store.getMemberByUid(userId);
    if (!member) return replyNotBound(replyToken, userId, groupId, true);
    const day = now().getUTCDay();
    const weekRange = (day === 6 || day === 0) ? getPreviousWeekRange(now()) : getCurrentWeekRange(now());
    const logs = await store.getLogsInRange(weekRange.startStr, weekRange.endStr, member.id);
    if (logs.length === 0) {
      return text(`【${member.name}】您在該週（${weekRange.weekLabel}）尚未有任何打卡記錄喔！\n請先點擊下方連結進行打卡累積數據後，再來送出本週打卡！🎯\n👉 ${liffUrl('checkin')}`);
    }
    const ws = await store.getMemberCurrentWeekStats(member.id, weekRange);
    return reply(LineService.buildCheckinFlex({
      isWeekly: true,
      name: member.name,
      group: member.group,
      date: ws.weekLabel,
      statusBadge: '【本週打卡】',
      readGoal: ws.readGoal,
      listenAudio: ws.listenAudio,
      newListCount: ws.newListCount,
      newListNames: collectNames(logs, 'newListNames'),
      trustBuilding: ws.trustBuilding,
      trustBuildingNames: collectNames(logs, 'trustBuildingNames'),
      followUp: ws.followUp,
      followUpNames: collectNames(logs, 'followUpNames'),
      meetingScheduled: ws.meetingScheduled,
      meetingFirst: ws.meetingFirst,
      meetingFirstNames: collectNames(logs, 'meetingFirstNames'),
      meetingMa: ws.meetingMa,
      meetingMaNames: collectNames(logs, 'meetingMaNames'),
      meetingShow: ws.meetingShow,
      newCustomer: ws.newCustomer,
      repeatCustomer: ws.repeatCustomer,
      cashProfit: ws.cashProfit,
      bv: ws.bv,
      tickets: ws.tickets,
      sponsor: ws.sponsor,
      meetingNotes: logs.map((l) => l.meetingNotes).filter(Boolean).join('；')
    }));
  }

  if (action === 'show_personal_weekly_summary') {
    const member = await store.getMemberByUid(userId);
    if (!member) return replyNotBound(replyToken, userId, groupId, false);
    const r = last7DaysRange();
    const logs = await store.getLogsInRange(r.startStr, r.endStr, member.id);
    return reply(LineService.buildPersonalSummaryFlex(member, r.weekLabel, sumWeeklyStats(logs)));
  }

  if (action === 'remind_group_pending') {
    const member = await store.getMemberByUid(userId);
    const gNum = member ? Number(member.group) : 0;
    if (!member || gNum <= 0) return replyNotBound(replyToken, userId, groupId, false);
    const groupMembers = (await store.getAllMembers()).filter((m) => Number(m.group) === gNum);
    const checkedInNames = new Set((await store.getLogsInRange(todayStr, todayStr)).map((l) => l.name));
    const pendings = groupMembers.filter((m) => !checkedInNames.has(m.name)).map((m) => m.name);
    if (pendings.length === 0) {
      return text(`🎉【第 ${gNum} 小組全員到齊】\n本組所有夥伴今日已 100% 完成打卡！太強大了，持續保持！💪🔥`);
    }
    return reply(LineService.buildReminderFlexCard(gNum, pendings));
  }

  if (action === 'send_goal_card') {
    return reply(LineService.buildMorningAspirationFlex(todayStr));
  }

  if (action === 'execute_weekly_review') {
    try {
      // 週覆盤採計剛結束的上一週（上週六～本週五）
      const weekData = await store.getTeamPerformanceData('week', 'previous', 'all');
      let honors = {};
      try {
        // 用週戰報實際的結束日（季度邊界會切開，例如 12/26～12/31 算 Q4、12 月）
        const mufo = await store.getMufoStats(new Date(weekData.endDate + 'T00:00:00Z'));
        honors = { monthMufo: mufo.monthMufo, mufoBv: mufo.mufoBv, mufo: mufo.mufo };
      } catch (e) {
        console.log('[execute_weekly_review] 取得 MUFO 榮譽異常: ' + e);
      }
      const zeroCheckinMembers = (weekData.members || [])
        .filter((m) => Number(m.group) > 0 && !m.checkinDays)
        .map((m) => ({ name: m.name, group: m.group }));
      return reply(LineService.buildWeeklyReportFlex({
        weekLabel: [weekData.startDate, weekData.endDate].map((d) => d.slice(5).split('-').map(Number).join('/')).join('～'),
        periodLabel: weekData.periodLabel,
        teamSummary: weekData.teamSummary,
        rankings: weekData.rankings,
        quarterRankings: weekData.quarterRankings,
        zeroCheckinMembers,
        honors
      }));
    } catch (err) {
      console.log(`[execute_weekly_review 異常]: ${err}`);
      return text(`⚠️ 產生本週覆盤卡片異常：${err.message || err}`);
    }
  }
}

async function handleLineWebhook(events) {
  for (const event of events) {
    try {
      const source = event.source || {};
      if (event.type === 'postback') {
        await handlePostback(event.postback?.data || '', event.replyToken, source.userId || '', source);
      } else if (event.type === 'message' && event.message.type === 'text') {
        await handleTextMessage(event);
      }
    } catch (e) {
      console.log(`[Webhook] 事件處理失敗: ${e}`);
    }
  }
}

/* ======================= 路由 ======================= */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  try {
    CONFIG.APP.TEAM_NAME = await store.getTeamName();
    const url = new URL(req.url);

    if (req.method === 'GET') return json(await handleGet(url.searchParams));
    if (req.method !== 'POST') return json({ success: false, message: 'Method Not Allowed' }, 405);

    const rawBody = await req.text();

    const lineSig = req.headers.get('x-line-signature');
    if (lineSig !== null) {
      if (!(await verifyLineSignature(rawBody, lineSig, CONFIG.LINE.CHANNEL_SECRET))) {
        return new Response('Invalid signature', { status: 401 });
      }
      await handleLineWebhook(JSON.parse(rawBody).events || []);
      return new Response('OK');
    }

    return json(await handlePost(rawBody ? JSON.parse(rawBody) : {}));
  } catch (err) {
    console.log('[api] ' + (err.stack || err));
    return json({ success: false, error: String(err), message: String(err.message || err) });
  }
});
