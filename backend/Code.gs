/**
 * Code.gs
 * Power Team Helper - GAS 主控制器 (Webhook / REST API / LIFF 後端入口)
 */

/**
 * 處理 GET 請求 (LIFF 初始化資料讀取)
 */
function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = params.action;

  let result = {};

  try {
    if (action === 'getInitialData') {
      const lineUid = params.lineUid || '';
      const allMembers = SheetService.getAllMembers();
      const currentMember = SheetService.getMemberByUid(lineUid);
      const weekStats = currentMember ? SheetService.getMemberCurrentWeekStats(currentMember.name) : null;
      let todayLog = null;
      if (currentMember) {
        const timeZone = Session.getScriptTimeZone();
        const targetDate = params.date || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
        const todayLogs = SheetService.getLogsInRange(targetDate, targetDate).filter(l => l.name === currentMember.name);
        if (todayLogs.length > 0) {
          todayLog = todayLogs[todayLogs.length - 1];
        }
      }

      result = {
        success: true,
        isBound: !!currentMember,
        currentMember: currentMember,
        weekStats: weekStats,
        todayLog: todayLog,
        memberList: allMembers.filter(m => Number(m.group) > 0).map(m => ({
          name: m.name,
          group: m.group,
          role: m.role,
          isBound: !!m.lineUid
        }))
      };
    } else if (action === 'getDateLog') {
      // 依指定日期讀取該夥伴的打卡紀錄（切換日期時自動導入或清空）
      const lineUid = params.lineUid || '';
      const reqName = params.name || '';
      const timeZone = Session.getScriptTimeZone();
      const dateStr = params.date || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');

      let memberName = reqName;
      if (!memberName && lineUid) {
        const member = SheetService.getMemberByUid(lineUid);
        if (member) memberName = member.name;
      }

      if (!memberName) {
        result = { success: false, message: '尚未綁定身分', date: dateStr, log: null };
      } else {
        const dateLogs = SheetService.getLogsInRange(dateStr, dateStr).filter(l => l.name === memberName);
        const dateLog = dateLogs.length > 0 ? dateLogs[dateLogs.length - 1] : null;
        result = {
          success: true,
          date: dateStr,
          log: dateLog
        };
      }
    } else if (action === 'getPersonalSummary') {
      // 夥伴點擊按鈕一鍵取得個人本週總結
      const lineUid = params.lineUid || '';
      const member = SheetService.getMemberByUid(lineUid);
      if (!member) {
        result = { success: false, message: '尚未綁定身分' };
      } else {
        const timeZone = Session.getScriptTimeZone();
        const now = new Date();
        const endDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const startStr = Utilities.formatDate(startDate, timeZone, 'yyyy-MM-dd');
        const endStr = Utilities.formatDate(endDate, timeZone, 'yyyy-MM-dd');
        const weekLabel = `${Utilities.formatDate(startDate, timeZone, 'M/d')}～${Utilities.formatDate(endDate, timeZone, 'M/d')}`;

        const logs = SheetService.getLogsInRange(startStr, endStr).filter(l => l.name === member.name);
        const stats = {
          bv: logs.reduce((acc, cur) => acc + cur.bv, 0),
          newList: logs.reduce((acc, cur) => acc + cur.newListCount, 0),
          trust: logs.reduce((acc, cur) => acc + cur.trustBuilding, 0),
          follow: logs.reduce((acc, cur) => acc + cur.followUp, 0),
          meetingScheduled: logs.reduce((acc, cur) => acc + cur.meetingScheduled, 0),
          meetingFirst: logs.reduce((acc, cur) => acc + cur.meetingFirst, 0),
          meetingMa: logs.reduce((acc, cur) => acc + cur.meetingMa, 0),
          meetingShow: logs.reduce((acc, cur) => acc + cur.meetingShow, 0),
          samples: logs.reduce((acc, cur) => acc + cur.samples, 0),
          tickets: logs.reduce((acc, cur) => acc + cur.tickets, 0),
          newCustomer: logs.reduce((acc, cur) => acc + cur.newCustomer, 0),
          repeatCustomer: logs.reduce((acc, cur) => acc + cur.repeatCustomer, 0),
          sponsor: logs.reduce((acc, cur) => acc + cur.sponsor, 0),
          strangerChat: logs.reduce((acc, cur) => acc + cur.strangerChat, 0)
        };

        const summaryText = GeminiService.generatePersonalWeeklySummary(member.name, weekLabel, stats, logs);
        result = { success: true, summary: summaryText };
      }
    } else if (action === 'getTeamPerformance') {
      const period = params.period || 'week';
      const param = params.param || 'current';
      const groupId = params.groupId || 'all';
      result = SheetService.getTeamPerformanceData(period, param, groupId);
    } else {
      // 預設情境（夥伴點開 LIFF）：直接渲染手機打卡 HTML 介面！
      let htmlOutput = null;
      const candidates = ['index', 'index.html', 'Index', 'Index.html'];

      for (let i = 0; i < candidates.length; i++) {
        try {
          htmlOutput = HtmlService.createHtmlOutputFromFile(candidates[i]);
          break;
        } catch (e) {}
      }

      if (!htmlOutput) {
        throw new Error('找不到 HTML 檔案，請確認 GAS 左側檔案名稱是否為 index');
      }

      let targetPage = (params && params.page ? String(params.page) : '').toLowerCase();
      if (!targetPage && params && params['liff.state']) {
        try {
          const stateStr = decodeURIComponent(String(params['liff.state']));
          if (stateStr.includes('page=leaderboard') || stateStr.includes('page=report') || stateStr.includes('page=team')) {
            targetPage = 'leaderboard';
          } else if (stateStr.includes('page=checkin')) {
            targetPage = 'checkin';
          }
        } catch (e) {}
      }

      const pageTitle = (targetPage === 'leaderboard' || targetPage === 'report' || targetPage === 'team')
        ? 'Power Team 團隊戰報'
        : 'Power Team 每日行動打卡';

      return htmlOutput
        .setTitle(pageTitle)
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }
  } catch (err) {
    result = { success: false, error: err.toString() };
    return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 處理 POST 請求 (身分綁定 / LIFF 打卡提交 / LINE Webhook)
 */
function doPost(e) {
  let result = {};

  try {
    const postData = e.postData && e.postData.contents ? JSON.parse(e.postData.contents) : {};

    // 1. 若為 LINE 官方帳號 Webhook 事件
    if (postData.events && Array.isArray(postData.events)) {
      handleLineWebhook(postData.events);
      return ContentService.createTextOutput('OK').setMimeType(ContentService.MimeType.TEXT);
    }

    // 2. LIFF 身分綁定 Action
    if (postData.action === 'bind') {
      const { name, lineUid, date } = postData;
      if (!name || !lineUid) {
        result = { success: false, message: '缺少姓名或 LINE UID' };
      } else {
        result = SheetService.bindMember(name, lineUid);
        if (result.success) {
          result.weekStats = SheetService.getMemberCurrentWeekStats(name);
          const timeZone = Session.getScriptTimeZone();
          const targetDate = date || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
          const dateLogs = SheetService.getLogsInRange(targetDate, targetDate).filter(l => l.name === name);
          result.todayLog = dateLogs.length > 0 ? dateLogs[dateLogs.length - 1] : null;
        }
      }
    }
    // 3. LIFF 每日打卡提交 Action
    else if (postData.action === 'submitDaily') {
      const p = postData.payload;
      if (!p || !p.name) {
        result = { success: false, message: '無效的打卡資料' };
      } else {
        const timeZone = Session.getScriptTimeZone();
        const todayStr = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
        const currentHour = new Date().getHours();

        // 判斷是否為「補打卡」：
        // 1. 選擇的日期早於今天
        // 2. 選擇今天，但提交時間已超過晚上 23:00
        const isPastDate = p.date < todayStr;
        const isLateToday = (p.date === todayStr && currentHour >= CONFIG.RULES.DEADLINE_HOUR);
        p.isLate = isPastDate || isLateToday;

        // 確保身分與小組資訊齊全
        if (!p.group || !p.name) {
          const member = SheetService.getMemberByUid(p.lineUid);
          if (member) {
            p.name = p.name || member.name;
            p.group = p.group || member.group;
            p.role = p.role || member.role;
          }
        }

        // 寫入 Google 試算表
        SheetService.saveDailyLog(p);
        p.weekStats = SheetService.getMemberCurrentWeekStats(p.name);
        const flexMessage = LineService.buildCheckinFlex(p);

        // 依需求：已取消打卡後主動 push 到所有群組的功能 (保持 0 額度消耗)

        result = {
          success: true,
          isLate: p.isLate,
          weekStats: p.weekStats,
          flexMessage: flexMessage,
          message: p.isLate ? '補打卡已記錄並標註！' : '今日打卡成功！'
        };
      }
    } else {
      result = { success: false, message: '未知的 Action' };
    }
  } catch (err) {
    result = { success: false, error: err.toString() };
  }

  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 處理 LINE Webhook 特殊指令 (如選單喚出、獲取群組 Group ID、Tag 機器人回應)
 */
function handleLineWebhook(events) {
  Logger.log(`[Webhook] 收到 ${events.length} 個事件`);

  events.forEach((event, idx) => {
    Logger.log(`[Webhook 事件 #${idx + 1}] Type: ${event.type}`);

    // A. 處理 postback 事件（使用者點擊選單按鈕，完全不丟出個人文字！）
    if (event.type === 'postback') {
      const data = event.postback ? event.postback.data : '';
      const replyToken = event.replyToken;
      const source = event.source || {};
      const userId = source.userId || '';
      Logger.log(`[Webhook Postback] data=${data}, userId=${userId}`);
      handlePostbackAction(data, replyToken, userId, source);
      return;
    }

    // B. 處理文字訊息事件
    if (event.type === 'message' && event.message.type === 'text') {
      const rawText = (event.message.text || '').trim();
      const userText = rawText.toLowerCase();
      const replyToken = event.replyToken;
      const source = event.source || {};
      const userId = source.userId || '';
      const isGroup = source.type === 'group';

      Logger.log(`[Webhook 訊息] 來自=${source.type}, 文字=「${rawText}」, replyToken=${replyToken ? '有' : '無'}`);

      // 檢查是否 Tag 了機器人 (支援官方 mention.mentionees 或文字帶 @)
      const isMentioned = !!(
        (event.message.mention && event.message.mention.mentionees && event.message.mention.mentionees.some(m => m.isSelf)) ||
        rawText.includes('@')
      );

      // 1. 指令：輸入 /id 或 /groupid，Bot 回覆當前群組或使用者 ID（用於測試群與設定）
      if (userText === '/id' || userText === '/groupid' || userText === 'id' || userText === 'groupid') {
        let replyMsg = '';
        if (isGroup) {
          replyMsg = `📍 此群組 Group ID 為：\n${source.groupId}\n\n（請複製此 ID 填入 System_Config 工作表中）`;
        } else {
          replyMsg = `👤 您的 LINE UID 為：\n${userId}`;
        }
        LineService.replyMessage(replyToken, [{ type: 'text', text: replyMsg }]);
        return;
      }

      // 2. 指令：只有輸入 /額度，Bot 才回覆本月推播剩餘量（唯一指令）
      if (rawText === '/額度' || rawText === '／額度') {
        const q = LineService.getQuotaInfo();
        let quotaMsg = '';
        if (q.success) {
          quotaMsg = `📊【LINE 推播訊息額度報告】\n` +
            `• 本月上限：${q.totalQuota} 則\n` +
            `• 目前已用：${q.totalUsage} 則\n` +
            `• 剩餘可用：${q.remaining} 則\n\n` +
            `💡 備註：群組成員點選選單或機器人被動回覆均為 0 額度消耗，只有機器人主動定時推播才會計入。`;
        } else {
          quotaMsg = `⚠️ 額度查詢失敗：${q.message}`;
        }
        LineService.replyMessage(replyToken, [{ type: 'text', text: quotaMsg }]);
        return;
      }

      // 3. 指令：輸入 /打卡，Bot 回覆「今日打卡」選單（單一按鈕）
      if (userText === '/打卡' || rawText === '／打卡' || userText === '打卡') {
        let senderName = '';
        if (userId) {
          const m = SheetService.getMemberByUid(userId);
          if (m) senderName = m.name;
        }
        const checkinMenuFlex = LineService.buildTodayCheckinMenuFlex(senderName);
        const res = LineService.replyMessage(replyToken, checkinMenuFlex);
        Logger.log(`[/打卡 彈出選單結果]: ${res ? '成功 ✅' : '失敗 ❌'}`);
        return;
      }

      // 3-2. 指令：輸入 /本週打卡，Bot 回覆「本週打卡」選單（單一按鈕）
      if (rawText === '/本週打卡' || rawText === '／本週打卡') {
        let senderName = '';
        if (userId) {
          const m = SheetService.getMemberByUid(userId);
          if (m) senderName = m.name;
        }
        const weeklyMenuFlex = LineService.buildWeeklyCheckinMenuFlex(senderName);
        const res = LineService.replyMessage(replyToken, weeklyMenuFlex);
        Logger.log(`[/本週打卡 彈出選單結果]: ${res ? '成功 ✅' : '失敗 ❌'}`);
        return;
      }

      // 4. 指令：輸入 /提醒打卡，Bot 回覆「提醒打卡」選單（單一按鈕）
      if (userText === '/提醒打卡' || rawText === '／提醒打卡' || userText === '提醒打卡') {
        let senderName = '';
        if (userId) {
          const m = SheetService.getMemberByUid(userId);
          if (m) senderName = m.name;
        }
        const reminderMenuFlex = LineService.buildReminderMenuFlex(senderName);
        const res = LineService.replyMessage(replyToken, reminderMenuFlex);
        Logger.log(`[/提醒打卡 彈出選單結果]: ${res ? '成功 ✅' : '失敗 ❌'}`);
        return;
      }

      // 5. 指令：只有輸入 /週覆盤 或 /週復盤，Bot 才回覆「週覆盤」選單（單一按鈕）
      const isWeeklyReviewCmd = (rawText === '/週覆盤' || rawText === '／週覆盤' || rawText === '/週復盤' || rawText === '／週復盤');
      if (isWeeklyReviewCmd) {
        let senderName = '';
        if (userId) {
          const m = SheetService.getMemberByUid(userId);
          if (m) senderName = m.name;
        }
        const reviewMenuFlex = LineService.buildWeeklyReviewMenuFlex(senderName);
        const res = LineService.replyMessage(replyToken, reviewMenuFlex);
        Logger.log(`[/週覆盤 彈出選單結果]: ${res ? '成功 ✅' : '失敗 ❌'}`);
        return;
      }
    }
  });
}

/**
 * ⚡ 處理 Postback 行動指令（使用者點擊按鈕，完全不產生聊天室文字）
 */
function handlePostbackAction(data, replyToken, userId, source) {
  if (!data) return;

  const params = {};
  data.split('&').forEach(part => {
    const [k, v] = part.split('=');
    if (k) params[k] = decodeURIComponent(v || '');
  });

  const action = params.action;
  const timeZone = Session.getScriptTimeZone();
  const todayStr = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
  const groupId = (source && source.groupId) ? source.groupId : '';

  // 1. 🔥 丟出個人今日打卡 Flex 卡片
  if (action === 'send_today_checkin_card') {
    const member = SheetService.getMemberByUid(userId);
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '2011770495-NCS3BRFa';
    const checkinUrl = `https://liff.line.me/${liffId}?page=checkin`;

    if (!member) {
      const displayName = LineService.getUserDisplayName(userId, groupId);
      const nameTag = displayName ? `【${displayName}】` : '';
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `⚠️ ${nameTag}您尚未完成身分綁定！\n請先點擊下方連結進行身分綁定與打卡：\n👉 ${checkinUrl}`
      }]);
      return;
    }

    const todayLogs = SheetService.getLogsInRange(todayStr, todayStr);
    const myLogs = todayLogs.filter(l => l.name === member.name);

    if (!myLogs || myLogs.length === 0) {
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `【${member.name}】您今天 (${todayStr}) 尚未完成行動打卡喔！\n請點擊下方連結立即打卡，打完後就能隨時送出卡片囉！🎯\n👉 ${checkinUrl}`
      }]);
      return;
    }

    const myLog = myLogs[myLogs.length - 1];
    myLog.weekStats = SheetService.getMemberCurrentWeekStats(member.name);
    const checkinFlex = LineService.buildCheckinFlex(myLog);
    LineService.replyMessage(replyToken, checkinFlex);
    return;
  }

  // 1-2. 📊 丟出個人本週打卡 Flex 卡片
  if (action === 'send_weekly_checkin_card') {
    const member = SheetService.getMemberByUid(userId);
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '2011770495-NCS3BRFa';
    const checkinUrl = `https://liff.line.me/${liffId}?page=checkin`;

    if (!member) {
      const displayName = LineService.getUserDisplayName(userId, groupId);
      const nameTag = displayName ? `【${displayName}】` : '';
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `⚠️ ${nameTag}您尚未完成身分綁定！\n請先點擊下方連結進行身分綁定與打卡：\n👉 ${checkinUrl}`
      }]);
      return;
    }

    const now = new Date();
    const dayOfWeek = now.getDay(); // 0: 週日, 1~5: 週一~週五, 6: 週六
    const isWeekend = (dayOfWeek === 6 || dayOfWeek === 0);
    const weekRange = isWeekend
      ? SheetService.getPreviousWeekRange(now)
      : SheetService.getCurrentWeekRange(now);

    const logs = SheetService.getLogsInRange(weekRange.startStr, weekRange.endStr)
      .filter(l => l.name === member.name);

    if (!logs || logs.length === 0) {
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `【${member.name}】您在該週（${weekRange.weekLabel}）尚未有任何打卡記錄喔！\n請先點擊下方連結進行打卡累積數據後，再來送出本週打卡！🎯\n👉 ${checkinUrl}`
      }]);
      return;
    }

    const weekStats = SheetService.getMemberCurrentWeekStats(member.name, weekRange);

    // 彙總質性名單（去重整理）
    const collectNames = (field) => {
      const set = new Set();
      logs.forEach(l => {
        if (l[field]) {
          String(l[field]).split(/[,，、\s]+/).forEach(n => {
            const trimmed = n.trim();
            if (trimmed) set.add(trimmed);
          });
        }
      });
      return Array.from(set).join('、');
    };

    const weeklyPayload = {
      isWeekly: true,
      name: member.name,
      group: member.group,
      date: weekStats.weekLabel,
      statusBadge: '【本週打卡】',
      readGoal: weekStats.readGoal,
      listenAudio: weekStats.listenAudio,
      newListCount: weekStats.newListCount,
      newListNames: collectNames('newListNames'),
      trustBuilding: weekStats.trustBuilding,
      trustBuildingNames: collectNames('trustBuildingNames'),
      followUp: weekStats.followUp,
      followUpNames: collectNames('followUpNames'),
      meetingScheduled: weekStats.meetingScheduled,
      meetingFirst: weekStats.meetingFirst,
      meetingFirstNames: collectNames('meetingFirstNames'),
      meetingMa: weekStats.meetingMa,
      meetingMaNames: collectNames('meetingMaNames'),
      meetingShow: weekStats.meetingShow,
      newCustomer: weekStats.newCustomer,
      repeatCustomer: weekStats.repeatCustomer,
      cashProfit: weekStats.cashProfit,
      bv: weekStats.bv,
      tickets: weekStats.tickets,
      sponsor: weekStats.sponsor,
      meetingNotes: logs.map(l => l.meetingNotes).filter(Boolean).join('；')
    };

    const weeklyFlex = LineService.buildCheckinFlex(weeklyPayload);
    LineService.replyMessage(replyToken, weeklyFlex);
    return;
  }

  // 2. 📊 列出個人本週總成績
  if (action === 'show_personal_weekly_summary') {
    const member = SheetService.getMemberByUid(userId);
    if (!member) {
      const displayName = LineService.getUserDisplayName(userId, groupId);
      const nameTag = displayName ? `【${displayName}】` : '';
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `⚠️ ${nameTag}您尚未完成身分綁定！\n請先到打卡頁面完成初次綁定與打卡！💪`
      }]);
      return;
    }

    const now = new Date();
    const endDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startStr = Utilities.formatDate(startDate, timeZone, 'yyyy-MM-dd');
    const endStr = Utilities.formatDate(endDate, timeZone, 'yyyy-MM-dd');
    const weekLabel = `${Utilities.formatDate(startDate, timeZone, 'M/d')}～${Utilities.formatDate(endDate, timeZone, 'M/d')}`;

    const logs = SheetService.getLogsInRange(startStr, endStr).filter(l => l.name === member.name);
    const stats = {
      bv: logs.reduce((acc, cur) => acc + (cur.bv || 0), 0),
      newList: logs.reduce((acc, cur) => acc + (cur.newListCount || 0), 0),
      trust: logs.reduce((acc, cur) => acc + (cur.trustBuilding || 0), 0),
      follow: logs.reduce((acc, cur) => acc + (cur.followUp || 0), 0),
      meetingScheduled: logs.reduce((acc, cur) => acc + (cur.meetingScheduled || 0), 0),
      meetingFirst: logs.reduce((acc, cur) => acc + (cur.meetingFirst || 0), 0),
      meetingMa: logs.reduce((acc, cur) => acc + (cur.meetingMa || 0), 0),
      meetingShow: logs.reduce((acc, cur) => acc + (cur.meetingShow || 0), 0),
      samples: logs.reduce((acc, cur) => acc + (cur.samples || 0), 0),
      tickets: logs.reduce((acc, cur) => acc + (cur.tickets || 0), 0),
      newCustomer: logs.reduce((acc, cur) => acc + (cur.newCustomer || 0), 0),
      repeatCustomer: logs.reduce((acc, cur) => acc + (cur.repeatCustomer || 0), 0),
      sponsor: logs.reduce((acc, cur) => acc + (cur.sponsor || 0), 0),
      strangerChat: logs.reduce((acc, cur) => acc + (cur.strangerChat || 0), 0)
    };

    const summaryFlex = LineService.buildPersonalSummaryFlex(member, weekLabel, stats);
    LineService.replyMessage(replyToken, summaryFlex);
    return;
  }

  // 3. ⏰ 執行使用者該組提醒今日未打卡的人
  if (action === 'remind_group_pending') {
    const member = SheetService.getMemberByUid(userId);
    const gNum = member ? Number(member.group) : 0;

    if (!member || gNum <= 0) {
      const displayName = LineService.getUserDisplayName(userId, groupId);
      const nameTag = displayName ? `【${displayName}】` : '';
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `⚠️ ${nameTag}您尚未完成身分綁定！\n請先到打卡頁面完成初次綁定與打卡！💪`
      }]);
      return;
    }

    const allMembers = SheetService.getAllMembers();
    const groupMembers = allMembers.filter(m => Number(m.group) === gNum);
    const logsToday = SheetService.getLogsInRange(todayStr, todayStr);
    const checkedInNames = new Set(logsToday.map(l => l.name));

    const pendings = groupMembers.filter(m => !checkedInNames.has(m.name)).map(m => m.name);

    if (pendings.length === 0) {
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `🎉【第 ${gNum} 小組全員到齊】\n本組所有夥伴今日已 100% 完成打卡！太強大了，持續保持！💪🔥`
      }]);
      return;
    }

    const reminderFlex = LineService.buildReminderFlexCard(gNum, pendings);
    LineService.replyMessage(replyToken, reminderFlex);
    return;
  }

  // 4. ☀️ 丟出目標宣言 Flex 卡片
  if (action === 'send_goal_card') {
    const goalFlex = LineService.buildMorningAspirationFlex(todayStr);
    LineService.replyMessage(replyToken, goalFlex);
    return;
  }

  // 5. 🏆 執行週覆盤 (丟出週覆盤卡片 - 結算上一週戰績)
  if (action === 'execute_weekly_review') {
    try {
      const now = new Date();
      // 依需求：週覆盤數據採計剛結束的上一週（上週六～本週五）
      const prevWeek = SheetService.getPreviousWeekRange(now);
      const weekLabel = prevWeek.weekLabel;
      const weekData = SheetService.getTeamPerformanceData('week', weekLabel, 'all');

      if (!weekData || !weekData.success) {
        LineService.replyMessage(replyToken, [{
          type: 'text',
          text: `⚠️ 讀取上週 (${weekLabel}) 覆盤數據失敗：${weekData ? weekData.message : '請檢查試算表連線'}`
        }]);
        return;
      }

      // 計算 MUFO 榮譽榜（以上一週結算日為基準）
      let honors = {};
      try {
        const mufoStats = SheetService.getMufoStatsFromQ4Sheet(prevWeek.friDate);
        honors = {
          monthMufo: mufoStats.monthMufo,
          mufoBv: mufoStats.mufoBv,
          mufo: mufoStats.mufo
        };
      } catch (e) {
        Logger.log('[execute_weekly_review] 取得 MUFO 榮譽異常: ' + e.toString());
      }

      // 計算全週未打卡名冊 (排除第 0 組)
      const zeroCheckinMembers = (weekData.members || [])
        .filter(m => Number(m.group) > 0 && (!m.checkinDays || m.checkinDays === 0))
        .map(m => ({ name: m.name, group: m.group }));

      const reportData = {
        weekLabel: weekLabel,
        periodLabel: weekData.periodLabel,
        teamSummary: weekData.teamSummary,
        rankings: weekData.rankings,
        quarterRankings: weekData.quarterRankings,
        zeroCheckinMembers: zeroCheckinMembers,
        honors: honors
      };

      const reviewFlex = LineService.buildWeeklyReportFlex(reportData);
      const replyRes = LineService.replyMessage(replyToken, reviewFlex);
      Logger.log(`[execute_weekly_review 回覆結果]: ${replyRes ? '成功 ✅' : '失敗 ❌'}`);
    } catch (err) {
      Logger.log(`[execute_weekly_review 異常]: ${err.toString()}`);
      LineService.replyMessage(replyToken, [{
        type: 'text',
        text: `⚠️ 產生本週覆盤卡片異常：${err.message || err.toString()}`
      }]);
    }
    return;
  }
}

/**
 * 🛠️ 一鍵測試與授權函式 (首次設定必跑)
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」，即可完成 Google 權限授權並驗證 LINE Token！
 */
function testAuth() {
  Logger.log('=== 開始執行權限與連線檢測 ===');
  
  // 1. 檢測 Google 試算表存取權限
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    Logger.log(`✅ 1. 試算表存取正常：${ss.getName()}`);
  } catch (e) {
    Logger.log(`❌ 1. 試算表存取失敗：${e.toString()}`);
  }

  // 2. 檢測 LINE Token 是否正確
  const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
  if (!token || token.startsWith('YOUR_')) {
    Logger.log('❌ 2. 請先至 Config.gs 填入正確的 LINE CHANNEL_ACCESS_TOKEN！');
    return;
  }

  try {
    const infoUrl = 'https://api.line.me/v2/bot/info';
    const resp = UrlFetchApp.fetch(infoUrl, {
      method: 'get',
      headers: { 'Authorization': 'Bearer ' + token },
      muteHttpExceptions: true
    });
    
    const code = resp.getResponseCode();
    if (code === 200) {
      const botInfo = JSON.parse(resp.getContentText());
      Logger.log(`✅ 2. LINE Token 驗證成功！機器人名稱：${botInfo.displayName} (ID: ${botInfo.basicId})`);
    } else {
      Logger.log(`❌ 2. LINE Token 驗證失敗 (HTTP ${code})：${resp.getContentText()}`);
    }
  } catch (e) {
    Logger.log(`❌ 2. 連線 LINE 發生異常：${e.toString()}`);
  }

  Logger.log('=== 檢測完成 ===');
}

/**
 * 🛠️ 測試功能 1：手動發送測試打卡卡片到「30 人大群組」
 * 在上方函式選單選擇「testSendToMainGroup」點擊執行，直接查看詳細 Log 與 LINE API 回傳結果！
 */
function testSendToMainGroup() {
  Logger.log('=== [測試] 開始發送打卡卡片至大群組 ===');
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
  
  Logger.log(`📌 大群組 ID (MAIN_GROUP_ID): ${mainGroupId}`);
  if (!mainGroupId || mainGroupId.startsWith('YOUR_')) {
    Logger.log('❌ 大群組 ID 尚未填寫或仍為預設值，請先確認設定！');
    return;
  }
  
  const testPayload = {
    name: '茂彰 (測試推播)',
    group: 2,
    date: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'),
    isLate: false,
    newListCount: 1,
    newListNames: '測試名單',
    trustBuilding: 3,
    trustBuildingNames: '測試對象',
    followUp: 3,
    followUpNames: '測試顧客',
    meetingScheduled: 1,
    meetingFirst: 1,
    meetingMa: 1,
    meetingNotes: '測試會面',
    tickets: 1,
    newCustomer: 1,
    repeatCustomer: 0,
    cashProfit: 500,
    bv: 50,
    meetingShow: 1,
    weekStats: {
      newListCount: 5,
      trustBuilding: 10,
      followUp: 5,
      meetingScheduled: 3,
      meetingFirst: 2,
      meetingMa: 2,
      meetingTotal: 4,
      tickets: 2,
      newCustomer: 2,
      repeatCustomer: 1,
      cashProfit: 1500,
      bv: 120,
      meetingShow: 1
    }
  };
  
  const flexMsg = LineService.buildCheckinFlex(testPayload);
  
  const url = 'https://api.line.me/v2/bot/message/push';
  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'Authorization': 'Bearer ' + token },
    payload: JSON.stringify({
      to: mainGroupId,
      messages: [flexMsg]
    }),
    muteHttpExceptions: true
  };
  
  try {
    const response = UrlFetchApp.fetch(url, options);
    const code = response.getResponseCode();
    const text = response.getContentText();
    Logger.log(`📡 LINE API 回應代碼 (HTTP Status): ${code}`);
    if (code === 200) {
      Logger.log('🎉 ✅ 【大群組推播成功！】請打開 LINE 30 人大群組確認是否有收到卡片！');
    } else {
      Logger.log(`❌ 【大群組推播失敗！】HTTP ${code}: ${text}`);
      if (code === 400) {
        Logger.log('💡 失敗原因可能是：機器人未加入此大群組，或者群組 ID 格式錯誤。');
      } else if (code === 429) {
        Logger.log('💡 失敗原因可能是：本月免費推播額度已用完。');
      }
    }
  } catch (err) {
    Logger.log(`❌ 發生異常：${err.toString()}`);
  }
  Logger.log('=== [測試結束] ===');
}

/**
 * 🛠️ 測試功能 2：手動發送測試打卡卡片到「小組群」（預設第 2 組）
 * 在上方函式選單選擇「testSendToSubGroup」點擊執行！
 */
function testSendToSubGroup() {
  Logger.log('=== [測試] 開始發送打卡卡片至小組群 ===');
  const groupNum = 2; // 預設檢測第 2 組
  const subGroupId = CONFIG.LINE.GROUP_IDS[groupNum] || CONFIG.LINE.GROUP_IDS[String(groupNum)];
  const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
  
  Logger.log(`📌 第 ${groupNum} 小組群 ID: ${subGroupId}`);
  if (!subGroupId || subGroupId.startsWith('YOUR_')) {
    Logger.log(`❌ 第 ${groupNum} 小組群 ID 尚未填寫，請先確認設定！`);
    return;
  }
  
  const testPayload = {
    name: '茂彰 (測試推播)',
    group: groupNum,
    date: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'),
    isLate: false,
    newListCount: 1,
    newListNames: '測試名單',
    trustBuilding: 3,
    trustBuildingNames: '測試對象',
    followUp: 3,
    followUpNames: '測試顧客',
    meetingScheduled: 1,
    meetingFirst: 1,
    meetingMa: 1,
    meetingNotes: '測試會面',
    tickets: 1,
    newCustomer: 1,
    repeatCustomer: 0,
    cashProfit: 500,
    bv: 50,
    meetingShow: 1,
    weekStats: {
      newListCount: 5,
      trustBuilding: 10,
      followUp: 5,
      meetingScheduled: 3,
      meetingFirst: 2,
      meetingMa: 2,
      meetingTotal: 4,
      tickets: 2,
      newCustomer: 2,
      repeatCustomer: 1,
      cashProfit: 1500,
      bv: 120,
      meetingShow: 1
    }
  };
  
  const flexMsg = LineService.buildCheckinFlex(testPayload);
  
  const url = 'https://api.line.me/v2/bot/message/push';
  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'Authorization': 'Bearer ' + token },
    payload: JSON.stringify({
      to: subGroupId,
      messages: [flexMsg]
    }),
    muteHttpExceptions: true
  };
  
  try {
    const response = UrlFetchApp.fetch(url, options);
    const code = response.getResponseCode();
    const text = response.getContentText();
    Logger.log(`📡 LINE API 回應代碼 (HTTP Status): ${code}`);
    if (code === 200) {
      Logger.log(`🎉 ✅ 【第 ${groupNum} 小組群推播成功！】請打開 LINE 第 ${groupNum} 小組群確認！`);
    } else {
      Logger.log(`❌ 【小組群推播失敗！】HTTP ${code}: ${text}`);
      if (code === 400) {
        Logger.log('💡 失敗原因可能是：機器人未加入此小組群，或者群組 ID 格式錯誤。');
      } else if (code === 429) {
        Logger.log('💡 失敗原因可能是：本月免費推播額度已用完。');
      }
    }
  } catch (err) {
    Logger.log(`❌ 發生異常：${err.toString()}`);
  }
  Logger.log('=== [測試結束] ===');
}

/**
 * 🛠️ 測試功能 3：重發試算表最新一筆打卡紀錄到大群與小組群
 * 在上方函式選單選擇「testResendLastCheckin」點擊執行！
 */
function testResendLastCheckin() {
  Logger.log('=== [測試] 開始重發試算表最新一筆打卡紀錄 ===');
  const sheet = SheetService.getSheet(CONFIG.SHEETS.DAILY_LOG);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    Logger.log('❌ 試算表 Raw_Daily_Log 尚無任何打卡紀錄！');
    return;
  }
  
  const row = sheet.getRange(lastRow, 1, 1, 26).getValues()[0];
  const payload = {
    date: row[1] instanceof Date ? Utilities.formatDate(row[1], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(row[1]).substring(0, 10),
    isLate: String(row[2]).includes('補打卡'),
    lineUid: String(row[3] || ''),
    name: String(row[4] || ''),
    group: Number(row[5] || 1),
    fbPost: Number(row[6] || 0) === 1,
    strangerChat: Number(row[7] || 0),
    newListCount: Number(row[8] || 0),
    newListNames: String(row[9] || ''),
    trustBuilding: Number(row[10] || 0),
    followUp: Number(row[11] || 0),
    followUpNames: String(row[12] || ''),
    meetingScheduled: Number(row[13] || 0),
    meetingFirst: Number(row[14] || 0),
    meetingMa: Number(row[15] || 0),
    meetingShow: Number(row[16] || 0),
    meetingNotes: String(row[17] || ''),
    samples: Number(row[18] || 0),
    bv: Number(row[19] || 0),
    tickets: Number(row[20] || 0),
    newCustomer: Number(row[21] || 0),
    repeatCustomer: Number(row[22] || 0),
    cashProfit: Number(row[23] || 0),
    sponsor: Number(row[24] || 0),
    trustBuildingNames: String(row[25] || '')
  };
  
  Logger.log(`📌 抓取到最新打卡人員：${payload.name} (第 ${payload.group} 組, 日期 ${payload.date})`);
  payload.weekStats = SheetService.getMemberCurrentWeekStats(payload.name);
  LineService.notifyCheckinBothGroups(payload);
  Logger.log('=== [重發指令執行完成，請檢視上方推播日誌] ===');
}

/**
 * 🛠️ 一鍵在試算表（Raw_Daily_Log, 2026.Q4, Member_Config）第一列寫入中文欄位名稱
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」，即可瞬間完成表頭建立與美化！
 */
function setupAllSheetHeaders() {
  return SheetService.setupAllSheetHeaders();
}

/**
  * 🌟 一鍵生成 2026.Q4 全季 14 週完整結構與動態公式
  * 在 GAS 編輯器上方選擇此函式並點擊「執行」，整季每一週起訖日與動態公式立即自動生成完畢！
  */
function setupFullQuarter2026Q4() {
  return SheetService.setupFullQuarter2026Q4();
}

/**
 * ========================================================
 * 📱 供前端 HTML (google.script.run) 直接呼叫的原生 API 函式
 * （速度極快、免設定 Web App URL、完全無跨網域 CORS 問題）
 * ========================================================
 */

function apiGetInitialData(lineUid, targetDate) {
  try {
    const allMembers = SheetService.getAllMembers();
    const currentMember = SheetService.getMemberByUid(lineUid);
    const weekStats = currentMember ? SheetService.getMemberCurrentWeekStats(currentMember.name) : null;
    let todayLog = null;
    if (currentMember) {
      const timeZone = Session.getScriptTimeZone();
      const dateStr = targetDate || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
      const todayLogs = SheetService.getLogsInRange(dateStr, dateStr).filter(l => l.name === currentMember.name);
      if (todayLogs.length > 0) {
        todayLog = todayLogs[todayLogs.length - 1];
      }
    }
    return {
      success: true,
      isBound: !!currentMember,
      currentMember: currentMember,
      weekStats: weekStats,
      todayLog: todayLog,
      memberList: allMembers.filter(m => Number(m.group) > 0).map(m => ({
        name: m.name,
        group: m.group,
        role: m.role,
        isBound: !!m.lineUid
      }))
    };
  } catch (err) {
    return { success: false, error: err.toString() };
  }
}

function apiGetDateLog(lineUid, name, dateStr) {
  try {
    const timeZone = Session.getScriptTimeZone();
    const targetDate = dateStr || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
    let memberName = name || '';
    if (!memberName && lineUid) {
      const member = SheetService.getMemberByUid(lineUid);
      if (member) memberName = member.name;
    }
    if (!memberName) {
      return { success: false, message: '尚未綁定身分', date: targetDate, log: null };
    }
    const dateLogs = SheetService.getLogsInRange(targetDate, targetDate).filter(l => l.name === memberName);
    const dateLog = dateLogs.length > 0 ? dateLogs[dateLogs.length - 1] : null;
    return {
      success: true,
      date: targetDate,
      log: dateLog
    };
  } catch (err) {
    return { success: false, message: err.toString(), date: dateStr, log: null };
  }
}

function apiBindMember(name, lineUid, targetDate) {
  try {
    const res = SheetService.bindMember(name, lineUid);
    if (res.success) {
      res.weekStats = SheetService.getMemberCurrentWeekStats(name);
      const timeZone = Session.getScriptTimeZone();
      const dateStr = targetDate || Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
      const dateLogs = SheetService.getLogsInRange(dateStr, dateStr).filter(l => l.name === name);
      res.todayLog = dateLogs.length > 0 ? dateLogs[dateLogs.length - 1] : null;
    }
    return res;
  } catch (err) {
    return { success: false, message: err.toString() };
  }
}

function apiGetMemberWeekStats(name) {
  try {
    const stats = SheetService.getMemberCurrentWeekStats(name);
    return { success: true, stats: stats };
  } catch (err) {
    return { success: false, message: err.toString() };
  }
}

function apiSubmitDaily(p) {
  try {
    const timeZone = Session.getScriptTimeZone();
    const todayStr = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
    const currentHour = new Date().getHours();

    const isPastDate = p.date < todayStr;
    const isLateToday = (p.date === todayStr && currentHour >= CONFIG.RULES.DEADLINE_HOUR);
    p.isLate = isPastDate || isLateToday;

    // 確保身分與小組資訊齊全
    if (!p.group || !p.name) {
      const member = SheetService.getMemberByUid(p.lineUid);
      if (member) {
        p.name = p.name || member.name;
        p.group = p.group || member.group;
        p.role = p.role || member.role;
      }
    }

    SheetService.saveDailyLog(p);
    p.weekStats = SheetService.getMemberCurrentWeekStats(p.name);
    
    // 生成精美 Flex Message 卡片供前端個人身分發送
    const flexMessage = LineService.buildCheckinFlex(p);

    // 依需求：已取消打卡後主動 push 到所有群組的功能 (保持 0 額度消耗)

    return {
      success: true,
      isLate: p.isLate,
      weekStats: p.weekStats,
      flexMessage: flexMessage,
      message: p.isLate ? '補打卡已記錄並加註標籤！' : '今日打卡成功！'
    };
  } catch (err) {
    return { success: false, message: err.toString() };
  }
}

function apiGetPersonalSummary(lineUid) {
  try {
    const member = SheetService.getMemberByUid(lineUid);
    if (!member) return { success: false, message: '尚未綁定身分' };

    const timeZone = Session.getScriptTimeZone();
    const now = new Date();
    const endDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startStr = Utilities.formatDate(startDate, timeZone, 'yyyy-MM-dd');
    const endStr = Utilities.formatDate(endDate, timeZone, 'yyyy-MM-dd');
    const weekLabel = `${Utilities.formatDate(startDate, timeZone, 'M/d')}～${Utilities.formatDate(endDate, timeZone, 'M/d')}`;

    const logs = SheetService.getLogsInRange(startStr, endStr).filter(l => l.name === member.name);
    const stats = {
      bv: logs.reduce((acc, cur) => acc + cur.bv, 0),
      newList: logs.reduce((acc, cur) => acc + cur.newListCount, 0),
      trust: logs.reduce((acc, cur) => acc + cur.trustBuilding, 0),
      follow: logs.reduce((acc, cur) => acc + cur.followUp, 0),
      meetingScheduled: logs.reduce((acc, cur) => acc + cur.meetingScheduled, 0),
      meetingFirst: logs.reduce((acc, cur) => acc + cur.meetingFirst, 0),
      meetingMa: logs.reduce((acc, cur) => acc + cur.meetingMa, 0),
      meetingShow: logs.reduce((acc, cur) => acc + cur.meetingShow, 0),
      samples: logs.reduce((acc, cur) => acc + cur.samples, 0),
      tickets: logs.reduce((acc, cur) => acc + cur.tickets, 0),
      newCustomer: logs.reduce((acc, cur) => acc + cur.newCustomer, 0),
      repeatCustomer: logs.reduce((acc, cur) => acc + cur.repeatCustomer, 0),
      sponsor: logs.reduce((acc, cur) => acc + cur.sponsor, 0),
      strangerChat: logs.reduce((acc, cur) => acc + cur.strangerChat, 0)
    };

    const summaryText = GeminiService.generatePersonalWeeklySummary(member.name, weekLabel, stats, logs);
    return { success: true, summary: summaryText };
  } catch (err) {
    return { success: false, message: err.toString() };
  }
}

function apiGetTeamPerformance(period, param, groupId) {
  try {
    return SheetService.getTeamPerformanceData(period, param, groupId);
  } catch (err) {
    return { success: false, message: err.toString() };
  }
}

/**
 * 🛠️ 一鍵在 LINE 官方帳號建立「每日打卡 ｜ 團隊戰報」圖文選單 (Rich Menu)
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」即可！
 */
function setupBotRichMenu() {
  Logger.log('=== [Rich Menu] 開始自動建立圖文選單 ===');
  try {
    const menuId = LineService.createPowerTeamRichMenu();
    Logger.log(`🎉 選單物件已成功建立！Rich Menu ID: ${menuId}`);
    Logger.log('💡 提示：');
    Logger.log('1. 您可以直接在 LINE Official Account Manager (https://manager.line.biz/) 視覺化建立圖文選單。');
    Logger.log('2. 亦可將專案產出的 2500x843 選單底圖透過 LineService.uploadRichMenuImage() 上傳並啟用！');
  } catch (e) {
    Logger.log(`❌ 建立失敗: ${e.toString()}`);
  }
}

/**
 * 🛠️ 測試發送「雙格導航選單卡片」至大群組或測試群
 */
function testSendMenuCard() {
  Logger.log('=== [選單卡片測試] 開始發送 Flex 選單卡片 ===');
  const targetId = CONFIG.LINE.MAIN_GROUP_ID;
  if (!targetId || targetId.startsWith('YOUR_')) {
    Logger.log('⚠️ 請先至 Config.gs 填入 MAIN_GROUP_ID (或小組群 ID)！');
    return;
  }
  const menuFlex = LineService.buildMenuFlex();
  const res = LineService.pushMessage(targetId, menuFlex);
  Logger.log(`推播結果: ${res ? '成功 ✅' : '失敗 ❌'}`);
}

/**
 * 🛠️ 測試函式：測試每週六 10:00 大群組週戰報推播 (含本週統計、月MUFO、MUFO(BV)、MUFO)
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」即可立即測試！
 */
function runTestWeeklyMainGroupBroadcast() {
  return testWeeklyMainGroupBroadcast();
}

/**
 * 🛠️ 測試函式：測試每日早上 07:00 大群組「早晚心中有渴望」推播
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」即可立即測試！
 */
function runTestDailyMorningAspirationBroadcast() {
  return testDailyMorningAspirationBroadcast();
}

/**
 * 🛠️ 供 GAS 編輯器直接執行的一鍵查詢 LINE 剩餘推播額度函式
 */
function checkLineQuota() {
  Logger.log('=== [LINE 官方帳號推播訊息額度查詢] ===');
  const info = LineService.getQuotaInfo();
  if (!info.success) {
    Logger.log('❌ 查詢失敗：' + info.message);
    return info;
  }
  Logger.log(`📊 方案類型：${info.quotaType === 'none' ? '無限制 (一般方案/付費方案)' : '有限制額度'}`);
  Logger.log(`🎯 本月上限總額度 (Total Quota): ${info.totalQuota} 則`);
  Logger.log(`📤 本月目前已消耗則數 (Total Usage): ${info.totalUsage} 則`);
  Logger.log(`✨ 本月剩餘可用推播則數 (Remaining): ${info.remaining} 則`);
  Logger.log('========================================');
  return info;
}

/**
 * 🛠️ 測試函式 1：模擬 Webhook 接收到「/打卡」文字訊息
 */
function testWebhookCheckinCommand() {
  Logger.log('=== [測試模擬 Webhook 收到「/打卡」] ===');
  const mockEvent = [{
    type: 'message',
    replyToken: '00000000000000000000000000000000',
    source: {
      type: 'user',
      userId: 'U_TEST_USER_ID'
    },
    message: {
      type: 'text',
      id: '123456789',
      text: '/打卡'
    }
  }];

  try {
    const flex = LineService.buildTodayCheckinMenuFlex('測試員');
    Logger.log('✅ buildTodayCheckinMenuFlex 產生成功！');
    Logger.log('📄 Flex JSON 結構：\n' + JSON.stringify(flex, null, 2));

    handleLineWebhook(mockEvent);
    Logger.log('✅ handleLineWebhook 模擬執行完畢。');
  } catch (err) {
    Logger.log('❌ 執行出錯：' + err.toString());
  }
  Logger.log('======================================');
}

/**
 * 🛠️ 測試函式 2：模擬 Webhook 接收到「/提醒打卡」文字訊息
 */
function testWebhookReminderCommand() {
  Logger.log('=== [測試模擬 Webhook 收到「/提醒打卡」] ===');
  const mockEvent = [{
    type: 'message',
    replyToken: '00000000000000000000000000000000',
    source: {
      type: 'user',
      userId: 'U_TEST_USER_ID'
    },
    message: {
      type: 'text',
      id: '123456789',
      text: '/提醒打卡'
    }
  }];

  try {
    const flex = LineService.buildReminderMenuFlex('測試員');
    Logger.log('✅ buildReminderMenuFlex 產生成功！');
    Logger.log('📄 Flex JSON 結構：\n' + JSON.stringify(flex, null, 2));

    handleLineWebhook(mockEvent);
    Logger.log('✅ handleLineWebhook 模擬執行完畢。');
  } catch (err) {
    Logger.log('❌ 執行出錯：' + err.toString());
  }
  Logger.log('======================================');
}

/**
 * 🛠️ 測試函式 3：模擬 Webhook 接收到「/週覆盤」文字訊息
 */
function testWebhookWeeklyReviewCommand() {
  Logger.log('=== [測試模擬 Webhook 收到「/週覆盤」] ===');
  const mockEvent = [{
    type: 'message',
    replyToken: '00000000000000000000000000000000',
    source: {
      type: 'user',
      userId: 'U_TEST_USER_ID'
    },
    message: {
      type: 'text',
      id: '123456789',
      text: '/週覆盤'
    }
  }];

  try {
    const flex = LineService.buildWeeklyReviewMenuFlex('測試員');
    Logger.log('✅ buildWeeklyReviewMenuFlex 產生成功！');
    Logger.log('📄 Flex JSON 結構：\n' + JSON.stringify(flex, null, 2));

    handleLineWebhook(mockEvent);
    Logger.log('✅ handleLineWebhook 模擬執行完畢。');
  } catch (err) {
    Logger.log('❌ 執行出錯：' + err.toString());
  }
  Logger.log('======================================');
}

/**
 * 🛠️ 測試函式 2：直接推播選單卡片到「測試群組」或「大群組」
 * 這能直接驗證 LINE 伺服器到底能不能接受這張 Flex 卡片！
 */
function testPushMenuCard() {
  Logger.log('=== [測試直接推播選單 Flex 卡片至群組] ===');
  
  // 優先抓取 System_Config 中的測試群組或大群組 ID
  let targetId = CONFIG.LINE.TEST_GROUP_ID;
  if (!targetId || targetId.startsWith('YOUR_') || targetId === '') {
    targetId = CONFIG.LINE.MAIN_GROUP_ID;
  }

  Logger.log(`目標推播對象 ID: ${targetId}`);
  if (!targetId || targetId.startsWith('YOUR_')) {
    Logger.log('❌ 請先在 System_Config 工作表中填寫 TEST_GROUP_ID 或 MAIN_GROUP_ID！');
    return;
  }

  const flexMsg = LineService.buildTagMenuFlex('夥伴');
  const result = LineService.pushMessage(targetId, flexMsg);
  
  if (result) {
    Logger.log('🎉 恭喜！選單 Flex 卡片已成功推播至群組！表示卡片 JSON 結構 100% 正確合規！');
  } else {
    Logger.log('❌ 推播失敗！請檢查上方日誌中的 LINE 回傳錯誤原因。');
  }
  Logger.log('==========================================');
}

/**
 * 🛠️ 測試函式 3：測試 apiGetInitialData 資料抓取是否正常
 */
function testApiGetInitialData() {
  Logger.log('=== [測試 apiGetInitialData] ===');
  try {
    const res = apiGetInitialData('');
    Logger.log('執行結果：' + JSON.stringify(res));
    if (res.success) {
      Logger.log(`✅ 成功取得名冊！共有 ${res.memberList ? res.memberList.length : 0} 位成員。`);
    } else {
      Logger.log('❌ 失敗：' + res.error);
    }
  } catch (e) {
    Logger.log('❌ 拋出異常：' + e.toString());
  }
  Logger.log('=================================');
}





