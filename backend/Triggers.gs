/**
 * Triggers.gs
 * 負責定時觸發器邏輯：每日 22:00 未打卡催繳、每週六 11:00 週結算與 AI 診斷
 */

/**
 * 每日 22:00 執行：檢查今日尚未回報名冊並推播提醒（已依需求取消自動推播）
 */
function checkDailyPending() {
  Logger.log('[checkDailyPending] 每日 22:00 自動催繳功能已依需求停用，不發送任何推播訊息。');
  return;

  const timeZone = Session.getScriptTimeZone();
  const todayStr = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd');
  Logger.log(`[checkDailyPending] 開始執行每日打卡催繳檢查: 今日日期=${todayStr}, 時區=${timeZone}`);
  
  const allMembers = SheetService.getAllMembers();
  if (allMembers.length === 0) {
    Logger.log('[checkDailyPending] 名冊中無成員資料，略過');
    return;
  }

  const logsToday = SheetService.getLogsInRange(todayStr, todayStr);
  const checkedInNames = new Set(logsToday.map(l => l.name));
  Logger.log(`[checkDailyPending] 今日已打卡人數: ${checkedInNames.size} 人 (名單: ${Array.from(checkedInNames).join('、') || '無'})`);

  // 依小組分組檢查尚未打卡名單（排除第 0 組預備夥伴）
  const pendingByGroup = { 1: [], 2: [], 3: [] };
  const allPendings = [];

  allMembers.forEach(m => {
    if (Number(m.group) > 0 && !checkedInNames.has(m.name)) {
      allPendings.push(m);
      if (pendingByGroup[m.group]) {
        pendingByGroup[m.group].push(m.name);
      }
    }
  });

  Logger.log(`[checkDailyPending] 尚未打卡總人數: ${allPendings.length} 人`);
  [1, 2, 3].forEach(g => {
    Logger.log(`  • 第 ${g} 組未打卡: ${pendingByGroup[g].join('、') || '全部已打卡 ✔'}`);
  });

  if (allPendings.length === 0) {
    Logger.log('[checkDailyPending] 🎉 今日全員已完成打卡，無需發送催繳提醒！');
    return;
  }

  // 1. 分別向 3 個小組群推播催繳卡片
  let pushedGroupCount = 0;
  [1, 2, 3].forEach(gNum => {
    const pendings = pendingByGroup[gNum];
    const groupId = CONFIG.LINE.GROUP_IDS[gNum];
    if (pendings && pendings.length > 0) {
      if (groupId && !groupId.startsWith('YOUR_')) {
        const success = LineService.sendReminderCard(groupId, gNum, pendings);
        Logger.log(`[checkDailyPending] 推播催繳至第 ${gNum} 小組群 (${groupId}): ${success ? '成功' : '失敗'}`);
        if (success) pushedGroupCount++;
      } else {
        Logger.log(`[checkDailyPending 提示] 第 ${gNum} 小組群 ID 未設定 (CONFIG.LINE.GROUP_IDS[${gNum}])，略過該組小組群發送`);
      }
    }
  });

  // 2. 若小組群 ID 未設定，但設定了大群組 ID (MAIN_GROUP_ID)，自動轉發總催繳至大群組，避免提醒遺失！
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  if (pushedGroupCount === 0 && allPendings.length > 0) {
    if (mainGroupId && !mainGroupId.startsWith('YOUR_')) {
      Logger.log(`[checkDailyPending] 各小組群未設定 ID，改為推播總催繳提醒至 30 人大群組 (${mainGroupId})`);
      LineService.sendReminderCard(mainGroupId, '全體', allPendings.map(m => m.name));
    } else {
      Logger.log(`[checkDailyPending 警告] 小組群 ID 與大群組 ID 皆未設定或仍為 YOUR_，催繳卡片無法送出！請至 Config.gs 填入 Group ID。`);
    }
  }
}

/**
 * 🛠️ 一鍵測試與診斷每日催繳提醒
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」，即可立即檢查排程、時區、群組 ID 並發送一次測試推播！
 */
function testDailyPending() {
  Logger.log('=== [診斷] 開始檢查每日催繳設定 ===');
  
  // 1. 檢查 GAS 定時觸發器是否存在
  const triggers = ScriptApp.getProjectTriggers();
  const dailyTrigger = triggers.find(t => t.getHandlerFunction() === 'checkDailyPending');
  if (dailyTrigger) {
    Logger.log(`✅ 1. 定時觸發器已正確安裝 (Handler: checkDailyPending)`);
  } else {
    Logger.log(`⚠️ 1. 警告：尚未建立定時觸發器！請至上方執行 setupAllTriggers 函式以啟用每日 22:00 自動推播！`);
  }

  // 2. 檢查時區與伺服器時間
  const timeZone = Session.getScriptTimeZone();
  const now = new Date();
  const nowFormatted = Utilities.formatDate(now, timeZone, 'yyyy-MM-dd HH:mm:ss');
  Logger.log(`📍 2. 當前腳本時區: ${timeZone}`);
  Logger.log(`⏰    當前伺服器時間: ${nowFormatted}`);
  if (!timeZone.includes('Taipei') && !timeZone.includes('GMT+8') && !timeZone.includes('Hong_Kong')) {
    Logger.log(`⚠️    提示：時區非 Asia/Taipei，請確認 appsscript.json 中的 timeZone 設定，避免 22:00 觸發時間偏移！`);
  }

  // 3. 檢查群組 ID 設定
  Logger.log(`📍 3. LINE 群組設定檢查:`);
  Logger.log(`  • 大群組 ID (MAIN_GROUP_ID): ${CONFIG.LINE.MAIN_GROUP_ID}`);
  [1, 2, 3].forEach(g => {
    Logger.log(`  • 第 ${g} 小組群 ID: ${CONFIG.LINE.GROUP_IDS[g]}`);
  });

  // 4. 立即執行一次催繳檢查與推播
  Logger.log('📍 4. 立即執行一次催繳邏輯測試...');
  checkDailyPending();

  Logger.log('=== [診斷] 檢查完成，請檢視上方 Log 輸出 ===');
}

/**
 * 每週六 11:00 執行：執行本週結算（上週六～本週五）並產出 AI 教練診斷報告（已依需求取消自動推播）
 */
function executeWeeklySettlement() {
  Logger.log('[executeWeeklySettlement] 每週六 11:00 自動週結算推播功能已依需求停用，不發送任何推播訊息。');
  return;

  const timeZone = Session.getScriptTimeZone();
  const now = new Date();
  
  // 美安週期：週六開始至下週五結束
  // 本次結算涵蓋：過去 7 天 (前推至上週六 ~ 昨天週五)
  const endDate = new Date(now.getTime() - 24 * 60 * 60 * 1000); // 昨天週五
  const startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000); // 上週六

  const startStr = Utilities.formatDate(startDate, timeZone, 'yyyy-MM-dd');
  const endStr = Utilities.formatDate(endDate, timeZone, 'yyyy-MM-dd');
  const weekLabel = `${Utilities.formatDate(startDate, timeZone, 'M/d')}～${Utilities.formatDate(endDate, timeZone, 'M/d')}`;

  // 1. 固化剛結束這週的動態公式為純數值，並為新一週（本日開始）建立動態公式
  SheetService.freezeEndedWeekFormulas();
  SheetService.ensureCurrentWeekFormulas();

  // 取得剛結束這週的夥伴統計數據供 AI 教練診斷
  const perfData = SheetService.getTeamPerformanceData('week', weekLabel, 'all');
  const allLogs = SheetService.getLogsInRange(startStr, endStr);
  const statsByMember = {};
  perfData.members.forEach(m => {
    statsByMember[m.name] = {
      nameWithRole: `${m.name}${m.role === '組員' ? '' : '（' + m.role + '）'}`,
      role: m.role,
      group: m.group,
      bv: m.bv,
      sponsor: m.sponsor,
      newList: m.newListCount,
      trust: m.trustBuilding,
      follow: m.followUp,
      meetingScheduled: m.meetings.scheduled,
      meetingFirst: m.meetings.first,
      meetingMa: m.meetings.ma,
      meetingShow: m.meetings.show,
      newCustomer: m.newCustomer,
      repeatCustomer: m.repeatCustomer,
      cashProfit: m.cashProfit,
      tickets: m.tickets,
      recommendation: m.sponsor
    };
  });

  // 2. 針對 3 個小組生成 AI 教練診斷報告並推播至小組群
  [1, 2, 3].forEach(gNum => {
    const groupMembersStats = {};
    Object.keys(statsByMember).forEach(name => {
      if (statsByMember[name].group === gNum) {
        groupMembersStats[name] = statsByMember[name];
      }
    });

    const groupLogs = allLogs.filter(l => Number(l.group) === gNum);
    const diagnosis = GeminiService.generateCoachGroupDiagnosis(gNum, weekLabel, groupMembersStats, groupLogs);

    if (diagnosis) {
      const groupId = CONFIG.LINE.GROUP_IDS[gNum];
      if (groupId && !groupId.startsWith('YOUR_')) {
        LineService.pushMessage(groupId, {
          type: 'text',
          text: `📊【第 ${gNum} 小組週結算戰情報告 (${weekLabel})】\n\n${diagnosis}`
        });
      }
    }
  });

  // 3. 亦可推播一則簡單結算完成通知至大群組
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  if (mainGroupId && !mainGroupId.startsWith('YOUR_')) {
    LineService.pushMessage(mainGroupId, {
      type: 'text',
      text: `🎉 Power Team ${weekLabel} 週結算已完成！各組戰情報告已送達小組群，大家這週辛苦了，下週繼續按表操課，衝刺 MUFO！`
    });
  }
}

// ==========================================
// 🏆 每週六 10:00 大群組週戰報推播排程與測試
// ==========================================

/**
 * 🏆 每週六 10:00 執行：自動推播週成績與 MUFO 榮譽榜至大群組
 * @param {string} optTargetWeekLabel - (可選) 指定週標籤，如 '9/26～10/2'
 */
function broadcastWeeklyPerformanceToMainGroup(optTargetWeekLabel) {
  const timeZone = Session.getScriptTimeZone();
  const now = new Date();
  Logger.log(`[broadcastWeeklyPerformance] 開始執行大群組週戰報推播，當前時間: ${Utilities.formatDate(now, timeZone, 'yyyy-MM-dd HH:mm:ss')}`);

  // 1. 決定結算週別區間（依需求：無論何時執行，未指定時一律鎖定剛結束的上一美安週）
  // 防禦 GAS 觸發器自動傳入的事件物件 (Event Object)
  const prevWeek = SheetService.getPreviousWeekRange(now);
  let weekLabel = (typeof optTargetWeekLabel === 'string' && optTargetWeekLabel.trim()) ? optTargetWeekLabel.trim() : null;
  if (!weekLabel) {
    weekLabel = prevWeek.weekLabel;
  }

  Logger.log(`[broadcastWeeklyPerformance] 目標週別: ${weekLabel} (上一週完整戰報)`);

  // 2. 取得本週團隊戰況 (全體成員，排除第 0 組)
  const weekData = SheetService.getTeamPerformanceData('week', weekLabel, 'all');
  if (!weekData || !weekData.success) {
    Logger.log(`[broadcastWeeklyPerformance] 讀取週戰況失敗: ${weekData ? weekData.message : '未知錯誤'}`);
    return false;
  }

  // 3. 彙總各小組週戰況 (第 1、2、3 組)
  const groupStats = [1, 2, 3].map(gNum => {
    const gMembers = (weekData.members || []).filter(m => Number(m.group) === gNum);
    const gBv = gMembers.reduce((sum, m) => sum + (m.bv || 0), 0);
    const gMeetings = gMembers.reduce((sum, m) => sum + (m.totalMeetings || 0), 0);
    const gActive = gMembers.filter(m => (m.checkinDays || 0) > 0).length;
    const gTotal = gMembers.length;
    const gRate = gTotal > 0 ? Math.round((gActive / gTotal) * 100) + '%' : '0%';
    return {
      group: gNum,
      bv: gBv,
      meetings: gMeetings,
      active: gActive,
      total: gTotal,
      rate: gRate
    };
  });

  // 6. 計算 MUFO 特別榮譽榜（🌟 直接讀取 2026.Q4 試算表數值加總，以上週結算日為基準）
  const mufoStats = SheetService.getMufoStatsFromQ4Sheet(prevWeek ? prevWeek.friDate : now);
  const monthMufo = mufoStats.monthMufo;
  const mufo = mufoStats.mufo;
  const mufoBv = mufoStats.mufoBv;

  // 7. 計算本週全週未打卡人員名冊 (checkinDays === 0，排除第 0 組預備夥伴)
  const zeroCheckinMembers = (weekData.members || [])
    .filter(m => Number(m.group) > 0 && (!m.checkinDays || m.checkinDays === 0))
    .map(m => ({ name: m.name, group: m.group }));

  const reportData = {
    weekLabel: weekLabel,
    teamSummary: weekData.teamSummary,
    groupStats: groupStats,
    rankings: weekData.rankings,
    zeroCheckinMembers: zeroCheckinMembers,
    honors: {
      monthMufo: monthMufo,
      mufoBv: mufoBv,
      mufo: mufo
    }
  };

  // 8. 推播至大群組
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  const pushSuccess = LineService.sendWeeklyPerformanceReport(mainGroupId, reportData);
  Logger.log(`[broadcastWeeklyPerformance] 大群組推播結果: ${pushSuccess ? '成功' : '失敗 (請確認 Group ID)'}`);

  return {
    success: pushSuccess,
    weekLabel: weekLabel,
    reportData: reportData
  };
}

/**
 * 🛠️ 測試函式：測試每週六 10:00 大群組週戰報推播
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」，即可即時驗證計算、預覽排版並推播測試！
 */
function testWeeklyMainGroupBroadcast(optWeekLabel) {
  Logger.log('=== [測試] 開始執行大群組週成績推播測試 ===');

  // 1. 檢查觸發器是否已建立
  const triggers = ScriptApp.getProjectTriggers();
  const reportTrigger = triggers.find(t => t.getHandlerFunction() === 'broadcastWeeklyPerformanceToMainGroup');
  if (reportTrigger) {
    Logger.log('✅ 1. 週六 10:00 定時觸發器已正確安裝 (Handler: broadcastWeeklyPerformanceToMainGroup)');
  } else {
    Logger.log('⚠️ 1. 提示：尚未安裝週六 10:00 觸發器！請至上方執行 setupAllTriggers 函式以正式排程！');
  }

  // 2. 檢查大群組 ID
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  Logger.log(`📍 2. 大群組 ID (MAIN_GROUP_ID): ${mainGroupId}`);
  if (!mainGroupId || mainGroupId.startsWith('YOUR_')) {
    Logger.log('⚠️    警告：CONFIG.LINE.MAIN_GROUP_ID 尚未填入正式群組 ID，LINE 推播將跳過，下方印出完整訊息預覽！');
  }

  // 3. 執行推播計算
  const result = broadcastWeeklyPerformanceToMainGroup(optWeekLabel);
  if (!result || !result.reportData) {
    Logger.log('❌ 週戰報計算失敗，請檢查試算表資料。');
    return;
  }

  // 4. 印出純文字版推播預覽
  const textPreview = LineService.buildWeeklyReportText(result.reportData);
  Logger.log('----------------------------------------');
  Logger.log('📱【LINE 推播訊息預覽】：\n' + textPreview);
  Logger.log('----------------------------------------');

  // 5. 榮譽榜達標人數統計
  const h = result.reportData.honors;
  Logger.log(`🏆 榮譽達標統計：`);
  Logger.log(` • 完成「MUFO」人數: ${h.mufo.length} 人 ${h.mufo.length === 0 ? '(無人達成，依規定不顯示)' : '✔'}`);
  Logger.log(` • 完成「MUFO(BV)」人數: ${h.mufoBv.length} 人 ${h.mufoBv.length === 0 ? '(無人達成，依規定不顯示)' : '✔'}`);
  Logger.log(` • 完成「月MUFO」人數: ${h.monthMufo.length} 人 ${h.monthMufo.length === 0 ? '(無人達成，依規定不顯示)' : '✔'}`);

  // 6. 本週全週未打卡人員統計
  const zeros = result.reportData.zeroCheckinMembers || [];
  Logger.log(`⚠️ 本週全週未打卡人數: ${zeros.length} 人 ${zeros.length > 0 ? '(' + zeros.map(m => `${m.name}[第${m.group}組]`).join('、') + ')' : '(太棒了，全員皆有打卡 🎉)'}`);

  // 7. 詳細輸出每位夥伴讀取到的當月 BV 與當季數據（方便核對）
  const mufoStats = SheetService.getMufoStatsFromQ4Sheet();
  Logger.log('----------------------------------------');
  Logger.log('📊【夥伴 2026.Q4 數據核對表】：');
  Object.values(mufoStats.memberStats || {}).forEach(m => {
    if (m.monthBv > 0 || m.quarterBv > 0 || m.quarterSponsor > 0) {
      const isMonthOk = m.monthBv >= 500 ? '✅ 達標月MUFO' : '衝刺中';
      const isMufoBvOk = m.quarterBv >= 1500 ? '✅ 達標MUFO(BV)' : '衝刺中';
      const isMufoOk = (m.quarterBv >= 1500 && m.quarterSponsor >= 2) ? '👑 達標全MUFO' : '';
      Logger.log(` • ${m.name} (第${m.group}組): 本月BV=${m.monthBv} [${isMonthOk}], 本季BV=${m.quarterBv} [${isMufoBvOk}], 本季招募=${m.quarterSponsor} ${isMufoOk}`);
    }
  });
  Logger.log('----------------------------------------');

  Logger.log('=== [測試] 測試完成！請檢視上方 Log 輸出 ===');
  return result;
}

/**
 * ☀️ 每日早上 07:00 推播「早晚心中有渴望」至大群組
 */
function broadcastDailyMorningAspiration(optDateStr) {
  const timeZone = Session.getScriptTimeZone();
  const now = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const dateStr = (typeof optDateStr === 'string' && optDateStr.trim())
    ? optDateStr.trim()
    : `${now.getMonth() + 1}/${now.getDate()} (${weekdays[now.getDay()]})`;

  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  Logger.log(`[broadcastDailyMorningAspiration] 開始推播至大群組: ${mainGroupId}, 日期: ${dateStr}`);
  
  const success = LineService.sendMorningAspirationBroadcast(mainGroupId, dateStr);
  return {
    success: success,
    dateStr: dateStr
  };
}

/**
 * 🛠️ 測試函式：測試每日早上 07:00 大群組「早晚心中有渴望」推播
 * 在 GAS 編輯器上方選擇此函式並點擊「執行」，即可即時驗證並預覽訊息！
 */
function testDailyMorningAspirationBroadcast() {
  Logger.log('=== [測試] 開始執行「早晚心中有渴望」推播測試 ===');

  // 1. 檢查定時觸發器是否已建立
  const triggers = ScriptApp.getProjectTriggers();
  const trg = triggers.find(t => t.getHandlerFunction() === 'broadcastDailyMorningAspiration');
  if (trg) {
    Logger.log('✅ 1. 每日 07:00 定時觸發器已正確安裝 (Handler: broadcastDailyMorningAspiration)');
  } else {
    Logger.log('⚠️ 1. 提示：尚未安裝每日 07:00 觸發器！請至上方執行 setupAllTriggers 函式以正式排程！');
  }

  // 2. 檢查大群組 ID
  const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
  Logger.log(`📍 2. 大群組 ID (MAIN_GROUP_ID): ${mainGroupId}`);
  if (!mainGroupId || mainGroupId.startsWith('YOUR_')) {
    Logger.log('⚠️    警告：CONFIG.LINE.MAIN_GROUP_ID 尚未填入正式群組 ID，LINE 推播將跳過，下方印出訊息預覽！');
  }

  // 3. 執行推播
  const now = new Date();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const dateStr = `${now.getMonth() + 1}/${now.getDate()} (${weekdays[now.getDay()]})`;
  
  const result = broadcastDailyMorningAspiration(dateStr);

  // 4. 印出純文字預覽與按鈕互動說明
  const textPreview = LineService.buildMorningAspirationText(dateStr);
  Logger.log('----------------------------------------');
  Logger.log('📱【LINE 推播訊息預覽】：\n' + textPreview);
  Logger.log('🔘 按鈕 1：[已經朗讀目標宣言] ➔ 點擊後使用者於群組回應「我已經朗讀目標宣言」');
  Logger.log('🔘 按鈕 2：[聽完錄音檔] ➔ 點擊後使用者於群組回應「我已經聽完錄音檔」');
  Logger.log('----------------------------------------');
  Logger.log(`推播狀態: ${result.success ? '✅ 發送成功' : '⚠️ 未實際發送 (可能無大群組ID或Token為預設值)'}`);
  Logger.log('=== [測試] 測試完成 ===');
  return result;
}

/**
 * 一鍵設定 GAS 定時觸發器
 */
function setupAllTriggers() {
  clearAllTriggers();

  // 1. 每日 07:00 早晚心中有渴望大群推播
  ScriptApp.newTrigger('broadcastDailyMorningAspiration')
    .timeBased()
    .atHour(CONFIG.RULES.MORNING_BROADCAST_HOUR || 7)
    .nearMinute(0)
    .everyDays(1)
    .create();

  // 2. 每日 22:00 催繳（已依需求取消自動推播，節省推播額度）

  // 3. 每週六 10:00/11:00 週結算（已依需求取消自動推播，改由需要時手動/選單執行，保持 0 額度消耗）

  Logger.log('已建立定時觸發器：每日 07:00 心中有渴望推播（已取消每日 22:00 催繳、已取消每週六週結算自動推播）');
}

/**
 * 🛠️ 一鍵移除現有的每日 22:00 催繳觸發器
 * 在 GAS 編輯器上方選擇此函式並點擊執行，即可立刻刪除現有的 22:00 催繳排程！
 */
function removeDailyReminderTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  let count = 0;
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'checkDailyPending') {
      ScriptApp.deleteTrigger(triggers[i]);
      count++;
    }
  }
  Logger.log(`已成功移除 ${count} 個每日 22:00 催繳定時觸發器！`);
  return { success: true, count: count };
}

/**
 * 🛠️ 一鍵移除現有的每週六週結算觸發器
 * 在 GAS 編輯器上方選擇此函式並點擊執行，即可立刻刪除每週六的自動推播排程！
 */
function removeWeeklySettlementTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  let count = 0;
  for (let i = 0; i < triggers.length; i++) {
    const fn = triggers[i].getHandlerFunction();
    if (fn === 'executeWeeklySettlement' || fn === 'broadcastWeeklyPerformanceToMainGroup') {
      ScriptApp.deleteTrigger(triggers[i]);
      count++;
    }
  }
  Logger.log(`已成功移除 ${count} 個每週六自動週結算定時觸發器！`);
  return { success: true, count: count };
}

/**
 * 清除所有自訂觸發器
 */
function clearAllTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    ScriptApp.deleteTrigger(triggers[i]);
  }
  Logger.log('已清除所有定時觸發器');
}

/**
 * 🔍 檢查並列出目前專案所有已安裝的定時觸發器狀態
 */
function checkAllTriggersStatus() {
  const triggers = ScriptApp.getProjectTriggers();
  Logger.log(`=== ⏰ 目前專案定時觸發器清單 (共 ${triggers.length} 個) ===`);
  
  if (triggers.length === 0) {
    Logger.log('⚠️ 目前專案尚未安裝任何觸發器！');
    Logger.log('👉 請於上方選單選擇「setupAllTriggers」並點擊執行，即可一鍵完成安裝！');
    return;
  }

  const expected = [
    { fn: 'broadcastDailyMorningAspiration', desc: '每日 07:00 早晚心中有渴望大群推播' }
  ];

  expected.forEach(exp => {
    const found = triggers.find(t => t.getHandlerFunction() === exp.fn);
    if (found) {
      Logger.log(`✅ [已安裝] ${exp.fn} (${exp.desc})`);
    } else {
      Logger.log(`❌ [未安裝] ${exp.fn} (${exp.desc}) ➔ 需執行 setupAllTriggers 安裝！`);
    }
  });

  const oldPending = triggers.find(t => t.getHandlerFunction() === 'checkDailyPending');
  if (oldPending) {
    Logger.log(`⚠️ 偵測到舊的每日 22:00 催繳觸發器仍存在！請執行「removeDailyReminderTrigger」予以刪除。`);
  }

  const oldSettlement = triggers.find(t => t.getHandlerFunction() === 'executeWeeklySettlement' || t.getHandlerFunction() === 'broadcastWeeklyPerformanceToMainGroup');
  if (oldSettlement) {
    Logger.log(`⚠️ 偵測到舊的每週六週結算觸發器仍存在！請執行「removeWeeklySettlementTrigger」予以刪除。`);
  }

  Logger.log('==================================================');
}

