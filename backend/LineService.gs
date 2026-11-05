/**
 * LineService.gs
 * 負責 LINE Messaging API 推播、群組通知與精美 Flex Message 樣板渲染
 */

const LineService = {
  /**
   * 發送 LINE 推播訊息 (支援單人 UID 或 群組 Group ID)
   */
  pushMessage: function(to, messages) {
    if (!to || !CONFIG.LINE.CHANNEL_ACCESS_TOKEN || CONFIG.LINE.CHANNEL_ACCESS_TOKEN.startsWith('YOUR_')) {
      Logger.log(`[LineService] 未設定 Token 或目標對象: to=${to}`);
      return false;
    }

    const url = 'https://api.line.me/v2/bot/message/push';
    const payload = {
      to: to,
      messages: Array.isArray(messages) ? messages : [messages]
    };

    const options = {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'Authorization': 'Bearer ' + CONFIG.LINE.CHANNEL_ACCESS_TOKEN
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    try {
      const response = UrlFetchApp.fetch(url, options);
      const code = response.getResponseCode();
      if (code !== 200) {
        Logger.log(`[LineService Push Error] Status ${code}: ${response.getContentText()}`);
        return false;
      }
      return true;
    } catch (e) {
      Logger.log(`[LineService Push Exception] ${e.toString()}`);
      return false;
    }
  },

  /**
   * 回覆 LINE 訊息 (使用 replyToken)
   */
  replyMessage: function(replyToken, messages) {
    if (!replyToken || !CONFIG.LINE.CHANNEL_ACCESS_TOKEN || CONFIG.LINE.CHANNEL_ACCESS_TOKEN.startsWith('YOUR_')) {
      Logger.log(`[LineService] 未設定 Token 或無效的 replyToken: ${replyToken}`);
      return false;
    }

    const url = 'https://api.line.me/v2/bot/message/reply';
    const payload = {
      replyToken: replyToken,
      messages: Array.isArray(messages) ? messages : [messages]
    };

    const options = {
      method: 'post',
      contentType: 'application/json',
      headers: {
        'Authorization': 'Bearer ' + CONFIG.LINE.CHANNEL_ACCESS_TOKEN
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    try {
      const response = UrlFetchApp.fetch(url, options);
      const code = response.getResponseCode();
      if (code !== 200) {
        Logger.log(`[LineService Reply Error] Status ${code}: ${response.getContentText()}`);
        return false;
      }
      return true;
    } catch (e) {
      Logger.log(`[LineService Reply Exception] ${e.toString()}`);
      return false;
    }
  },

  /**
   * 取得 LINE 使用者暱稱（優先從群組成員 API 取得，其次從個人 Profile 取得）
   */
  getUserDisplayName: function(userId, groupId) {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    if (!userId || !token || token.startsWith('YOUR_')) {
      return '';
    }

    const headers = { 'Authorization': 'Bearer ' + token };

    // 1. 若在群組中，優先呼叫群組成員資料 API
    if (groupId) {
      try {
        const groupUrl = `https://api.line.me/v2/bot/group/${groupId}/member/${userId}`;
        const resGroup = UrlFetchApp.fetch(groupUrl, {
          method: 'get',
          headers: headers,
          muteHttpExceptions: true
        });
        if (resGroup.getResponseCode() === 200) {
          const profile = JSON.parse(resGroup.getContentText());
          if (profile && profile.displayName) {
            return profile.displayName.trim();
          }
        }
      } catch (e) {
        Logger.log('[getUserDisplayName Group Error] ' + e.toString());
      }
    }

    // 2. 嘗試呼叫個人 Profile API
    try {
      const profileUrl = `https://api.line.me/v2/bot/profile/${userId}`;
      const resProfile = UrlFetchApp.fetch(profileUrl, {
        method: 'get',
        headers: headers,
        muteHttpExceptions: true
      });
      if (resProfile.getResponseCode() === 200) {
        const profile = JSON.parse(resProfile.getContentText());
        if (profile && profile.displayName) {
          return profile.displayName.trim();
        }
      }
    } catch (e) {
      Logger.log('[getUserDisplayName Profile Error] ' + e.toString());
    }

    return '';
  },

  /**
   * 查詢本月 LINE Messaging API 推播訊息額度與剩餘量
   */
  getQuotaInfo: function() {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    if (!token || token.startsWith('YOUR_')) {
      Logger.log('[LineService Quota] 尚未設定 LINE_CHANNEL_ACCESS_TOKEN');
      return { success: false, message: '尚未設定 LINE_CHANNEL_ACCESS_TOKEN' };
    }

    const headers = { 'Authorization': 'Bearer ' + token };
    let totalQuota = 0;
    let quotaType = 'limited';

    // 1. 查詢本月上限
    try {
      const resLimit = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/quota', {
        method: 'get',
        headers: headers,
        muteHttpExceptions: true
      });
      if (resLimit.getResponseCode() === 200) {
        const data = JSON.parse(resLimit.getContentText());
        quotaType = data.type; // 'limited' or 'none'
        totalQuota = (quotaType === 'none') ? '無上限' : (data.value || 0);
      }
    } catch (e) {
      Logger.log('[Quota Limit Fetch Error] ' + e.toString());
    }

    // 2. 查詢本月已使用量
    let totalUsage = 0;
    try {
      const resUsage = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/quota/consumption', {
        method: 'get',
        headers: headers,
        muteHttpExceptions: true
      });
      if (resUsage.getResponseCode() === 200) {
        const data = JSON.parse(resUsage.getContentText());
        totalUsage = data.totalUsage || 0;
      }
    } catch (e) {
      Logger.log('[Quota Usage Fetch Error] ' + e.toString());
    }

    const remaining = (typeof totalQuota === 'number') ? Math.max(0, totalQuota - totalUsage) : '無上限';

    return {
      success: true,
      quotaType: quotaType,
      totalQuota: totalQuota,
      totalUsage: totalUsage,
      remaining: remaining
    };
  },

  /**
   * 推播個人打卡戰績卡片至 30 人大群組（依需求：每人打卡只發送至大群組）
   */
  notifyCheckinMainGroup: function(payload) {
    const flexMsg = this.buildCheckinFlex(payload);
    const mainGroupId = CONFIG.LINE.MAIN_GROUP_ID;
    
    Logger.log(`[LineService] 打卡推播：姓名=${payload.name}`);

    if (mainGroupId && !mainGroupId.startsWith('YOUR_')) {
      const resMain = this.pushMessage(mainGroupId, flexMsg);
      Logger.log(`[LineService] 已推播至 30 人大群組 (${mainGroupId}): ${resMain ? '成功' : '失敗'}`);
      return resMain;
    } else {
      Logger.log(`[LineService 提示] 未設定大群組 ID (CONFIG.LINE.MAIN_GROUP_ID)，請至 System_Config 工作表設定 LINE_MAIN_GROUP_ID`);
      return false;
    }
  },

  // 向下相容
  notifyCheckinBothGroups: function(payload) {
    return this.notifyCheckinMainGroup(payload);
  },

  /**
   * 建立個人每日打卡 Flex Message 卡片
   */
  buildCheckinFlex: function(p) {
    const isWeekly = !!p.isWeekly;
    // 嚴格判斷是否為補打卡（支援 boolean、字串）
    const isLate = !isWeekly && ((typeof p.isLate === 'boolean')
      ? p.isLate
      : String(p.isLate || '').includes('補打卡'));
    const headerColor = isWeekly ? '#0284C7' : (isLate ? '#E67E22' : '#27AE60');
    const titleText = isWeekly ? '📊 Power Team 本週戰績' : (isLate ? '⏳ Power Team 補打卡' : '🔥 Power Team 每日打卡');
    const statusBadge = p.statusBadge || (isWeekly ? '【本週打卡】' : (isLate ? '【補打卡】' : '【按表操課】'));

    // 格式化打卡日期為「月/日」（例如：10/8）或本週週期
    let displayDate = '';
    if (p.date) {
      if (isWeekly) {
        displayDate = String(p.date).trim();
      } else if (p.date instanceof Date) {
        const tz = Session.getScriptTimeZone();
        displayDate = Utilities.formatDate(p.date, tz, 'M/d');
      } else {
        const s = String(p.date).trim();
        const m = s.match(/(?:\d{4}[-/./年])?(\d{1,2})[-/./月](\d{1,2})/);
        if (m) {
          displayDate = `${Number(m[1])}/${Number(m[2])}`;
        } else {
          displayDate = s;
        }
      }
    }

    // 質性內容字串安全處理
    const listNames = p.newListNames ? ` (${p.newListNames})` : '';
    const trustNames = p.trustBuildingNames ? ` (${p.trustBuildingNames})` : '';
    const followNames = p.followUpNames ? ` (${p.followUpNames})` : '';
    const meetNotes = p.meetingNotes ? ` (${p.meetingNotes})` : '';
    const w = p.weekStats || {};

    return {
      type: 'flex',
      altText: `${statusBadge} ${p.name} 已完成 ${displayDate} 打卡！`,
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: headerColor,
          paddingAll: '15px',
          contents: [
            {
              type: 'box',
              layout: 'horizontal',
              contents: [
                {
                  type: 'text',
                  text: p.name, // 標題換成姓名
                  weight: 'bold',
                  color: '#FFFFFF',
                  size: 'lg'
                },
                {
                  type: 'text',
                  text: statusBadge,
                  color: '#FFFFFF',
                  size: 'xs',
                  align: 'end',
                  weight: 'bold'
                }
              ]
            },
            {
              type: 'text',
              text: `第 ${p.group} 組 ｜ ${displayDate}`, // 下面顯示第幾組和月/日 (或本週週期)
              color: '#FFFFFF',
              size: 'xs',
              margin: 'sm'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '16px',
          spacing: 'md',
          contents: [
            // 區塊 0: 【每日基本功】
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: '【每日基本功】',
                  weight: 'bold',
                  size: 'xs',
                  color: '#34495E'
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 今日已讀過目標聲明', size: 'xs', color: '#555555', flex: 3 },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.readGoal || 0} 天 ` + ((p.readGoal || 0) >= 5 ? '✔' : '✘')
                        : (p.readGoal ? '已讀 ' : '未讀 ') + `(週${w.readGoal != null ? w.readGoal : (p.readGoal ? 1 : 0)}) ` + (p.readGoal ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      flex: 2,
                      color: isWeekly
                        ? ((p.readGoal || 0) >= 5 ? '#27AE60' : '#E74C3C')
                        : (p.readGoal ? '#27AE60' : '#E74C3C')
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 今日已聽至少15分鐘錄音檔', size: 'xs', color: '#555555', flex: 3 },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.listenAudio || 0} 天 ` + ((p.listenAudio || 0) >= 5 ? '✔' : '✘')
                        : (p.listenAudio ? '已聽 ' : '未聽 ') + `(週${w.listenAudio != null ? w.listenAudio : (p.listenAudio ? 1 : 0)}) ` + (p.listenAudio ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      flex: 2,
                      color: isWeekly
                        ? ((p.listenAudio || 0) >= 5 ? '#27AE60' : '#E74C3C')
                        : (p.listenAudio ? '#27AE60' : '#E74C3C')
                    }
                  ]
                }
              ]
            },
            { type: 'separator', color: '#F0F0F0' },

            // 區塊 1: 【拓展人脈】
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: '【拓展人脈】',
                  weight: 'bold',
                  size: 'xs',
                  color: '#34495E'
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 新增名單 (目標10)', size: 'xs', weight: 'bold', color: '#B7791F' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.newListCount || 0} 位 ` + ((p.newListCount || 0) >= 10 ? '✔' : '✘')
                        : `${p.newListCount || 0} 位 (週${w.newListCount != null ? w.newListCount : (p.newListCount || 0)}) ` + ((p.newListCount || 0) >= 1 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: isWeekly
                        ? ((p.newListCount || 0) >= 10 ? '#27AE60' : '#E74C3C')
                        : ((p.newListCount || 0) >= 1 ? '#27AE60' : '#E74C3C')
                    }
                  ]
                },
                p.newListNames ? {
                  type: 'text',
                  text: `名單：${p.newListNames}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null
              ].filter(Boolean)
            },
            { type: 'separator', color: '#F0F0F0' },

            // 區塊 2: 【關係經營】
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: '【關係經營】',
                  weight: 'bold',
                  size: 'xs',
                  color: '#34495E'
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 潛在人選 (目標3)', size: 'xs', color: '#666666' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.trustBuilding || 0} 位 ` + ((p.trustBuilding || 0) >= 3 ? '✔' : '✘')
                        : `${p.trustBuilding || 0} 位 (週${w.trustBuilding != null ? w.trustBuilding : (p.trustBuilding || 0)}) ` + ((p.trustBuilding || 0) >= 3 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.trustBuilding || 0) >= 3 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                p.trustBuildingNames ? {
                  type: 'text',
                  text: `潛在名單：${p.trustBuildingNames}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null,
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 顧客 (目標3)', size: 'xs', color: '#666666' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.followUp || 0} 位 ` + ((p.followUp || 0) >= 3 ? '✔' : '✘')
                        : `${p.followUp || 0} 位 (週${w.followUp != null ? w.followUp : (p.followUp || 0)}) ` + ((p.followUp || 0) >= 3 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.followUp || 0) >= 3 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                p.followUpNames ? {
                  type: 'text',
                  text: `跟進名單：${p.followUpNames}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null,
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 排約 (4次，2美安)', size: 'xs', weight: 'bold', color: '#B7791F' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.meetingScheduled || 0} 次 ` + ((p.meetingScheduled || 0) >= 4 ? '✔' : '✘')
                        : `${p.meetingScheduled || 0} 次 (週${w.meetingScheduled != null ? w.meetingScheduled : (p.meetingScheduled || 0)}) ` + ((p.meetingScheduled || 0) >= 1 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: isWeekly
                        ? ((p.meetingScheduled || 0) >= 4 ? '#27AE60' : '#E74C3C')
                        : ((p.meetingScheduled || 0) >= 1 ? '#27AE60' : '#E74C3C')
                    }
                  ]
                }
              ].filter(Boolean)
            },
            { type: 'separator', color: '#F0F0F0' },

            // 區塊 3: 【會面】
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: '【會面】',
                  weight: 'bold',
                  size: 'xs',
                  color: '#34495E'
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 一訪', size: 'xs', color: '#666666' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.meetingFirst || 0} 次 ` + ((p.meetingFirst || 0) >= 1 ? '✔' : '✘')
                        : `${p.meetingFirst || 0} 次 (週${w.meetingFirst != null ? w.meetingFirst : (p.meetingFirst || 0)}) ` + ((p.meetingFirst || 0) >= 1 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.meetingFirst || 0) >= 1 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                p.meetingFirstNames ? {
                  type: 'text',
                  text: `一訪名單：${p.meetingFirstNames}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null,
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 美安面', size: 'xs', color: '#666666' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.meetingMa || 0} 次 ` + ((p.meetingMa || 0) >= 2 ? '✔' : '✘')
                        : `${p.meetingMa || 0} 次 (週${w.meetingMa != null ? w.meetingMa : (p.meetingMa || 0)}) ` + ((p.meetingMa || 0) >= 1 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: isWeekly
                        ? ((p.meetingMa || 0) >= 2 ? '#27AE60' : '#E74C3C')
                        : ((p.meetingMa || 0) >= 1 ? '#27AE60' : '#E74C3C')
                    }
                  ]
                },
                p.meetingMaNames ? {
                  type: 'text',
                  text: `美安會面名單：${p.meetingMaNames}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null,
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 會面 (4次，2美安)', size: 'xs', weight: 'bold', color: '#B7791F' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${(Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)} 次 ` + (((Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)) >= 4 ? '✔' : '✘')
                        : `${(Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)} 次 (週${w.meetingTotal != null ? w.meetingTotal : ((Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0))}) ` + (((Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)) >= 1 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: isWeekly
                        ? (((Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)) >= 4 ? '#27AE60' : '#E74C3C')
                        : (((Number(p.meetingFirst) || 0) + (Number(p.meetingMa) || 0)) >= 1 ? '#27AE60' : '#E74C3C')
                    }
                  ]
                },
                p.meetingNotes ? {
                  type: 'text',
                  text: `備註：${p.meetingNotes}`,
                  size: 'xxs',
                  color: '#1E3A8A',
                  style: 'italic',
                  wrap: true,
                  margin: 'xs'
                } : null
              ].filter(Boolean)
            },
            { type: 'separator', color: '#F0F0F0' },

            // 區塊 4: 【美安業績】
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'xs',
              contents: [
                {
                  type: 'text',
                  text: '【美安業績】',
                  weight: 'bold',
                  size: 'xs',
                  color: '#34495E'
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 新增顧客', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.newCustomer || 0} 位 ` + ((p.newCustomer || 0) > 0 ? '✔' : '✘')
                        : `${p.newCustomer || 0} 位 (週${w.newCustomer != null ? w.newCustomer : (p.newCustomer || 0)}) ` + ((p.newCustomer || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.newCustomer || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 顧客回購', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.repeatCustomer || 0} 次 ` + ((p.repeatCustomer || 0) > 0 ? '✔' : '✘')
                        : `${p.repeatCustomer || 0} 次 (週${w.repeatCustomer != null ? w.repeatCustomer : (p.repeatCustomer || 0)}) ` + ((p.repeatCustomer || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.repeatCustomer || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 零售利潤', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `$${p.cashProfit || 0} ` + ((p.cashProfit || 0) > 0 ? '✔' : '✘')
                        : `$${p.cashProfit || 0} (週$${w.cashProfit != null ? w.cashProfit : (p.cashProfit || 0)}) ` + ((p.cashProfit || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.cashProfit || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 產生 BV', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.bv || 0} BV ` + ((p.bv || 0) > 0 ? '✔' : '✘')
                        : `${p.bv || 0} BV (週${w.bv != null ? w.bv : (p.bv || 0)}BV) ` + ((p.bv || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.bv || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 賣票張數', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.tickets || 0} 張 ` + ((p.tickets || 0) > 0 ? '✔' : '✘')
                        : `${p.tickets || 0} 張 (週${w.tickets != null ? w.tickets : (p.tickets || 0)}) ` + ((p.tickets || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.tickets || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 展示計劃 (SHOW)', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.meetingShow || 0} 次 ` + ((p.meetingShow || 0) > 0 ? '✔' : '✘')
                        : `${p.meetingShow || 0} 次 (週${w.meetingShow != null ? w.meetingShow : (p.meetingShow || 0)}) ` + ((p.meetingShow || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.meetingShow || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '⭐ 推薦店主 (招募)', size: 'xs', color: '#555555' },
                    {
                      type: 'text',
                      text: isWeekly
                        ? `${p.sponsor || 0} 位 ` + ((p.sponsor || 0) > 0 ? '✔' : '✘')
                        : `${p.sponsor || 0} 位 (週${w.sponsor != null ? w.sponsor : (p.sponsor || 0)}) ` + ((p.sponsor || 0) > 0 ? '✔' : '✘'),
                      size: 'xs',
                      align: 'end',
                      weight: 'bold',
                      color: (p.sponsor || 0) > 0 ? '#27AE60' : '#E74C3C'
                    }
                  ]
                }
              ]
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#F8F9F9',
          paddingAll: '12px',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: isWeekly ? '#0284C7' : '#059669',
              height: 'sm',
              action: {
                type: 'postback',
                label: isWeekly ? '📊 我也要送出本週打卡' : '📢 我也要送出今日打卡',
                data: isWeekly ? 'action=send_weekly_checkin_card' : 'action=send_today_checkin_card'
              }
            },
            {
              type: 'text',
              text: isWeekly ? '💪 持續按表操課，本週戰績邁向 MUFO 挑戰目標！' : '💪 持續按表操課，邁向 MUFO 挑戰目標！',
              size: 'xxs',
              align: 'center',
              color: '#7F8C8D',
              weight: 'bold',
              margin: 'xs'
            }
          ]
        }
      }
    };
  },

  /**
   * 發送 22:00 每日催繳提醒卡片
   */
  sendReminderCard: function(groupId, groupNum, pendingNames) {
    if (!pendingNames || pendingNames.length === 0) return;

    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '2011770495-NCS3BRFa';
    const checkinUrl = `https://liff.line.me/${liffId}?page=checkin`;

    const flexMsg = {
      type: 'flex',
      altText: `⏰ 叮咚！第 ${groupNum} 組打卡倒數 1 小時提醒`,
      contents: {
        type: 'bubble',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#E74C3C',
          contents: [
            {
              type: 'text',
              text: '⏰ 今日打卡倒數提醒（23:00 截止）',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'sm'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          contents: [
            {
              type: 'text',
              text: `第 ${groupNum} 組夥伴們注意囉～ 目前尚未打卡：`,
              size: 'xs',
              color: '#333333'
            },
            {
              type: 'text',
              text: pendingNames.join('\n'),
              size: 'sm',
              weight: 'bold',
              color: '#E74C3C',
              wrap: true
            },
            {
              type: 'text',
              text: '距離今天截止只剩 1 小時，請點開選單打卡，讓我們組達成本日全勤 🎯',
              size: 'xs',
              color: '#666666',
              wrap: true
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#E74C3C',
              action: {
                type: 'uri',
                label: '📝 立即前往每日打卡',
                uri: checkinUrl
              }
            }
          ]
        }
      }
    };

    return this.pushMessage(groupId, flexMsg);
  },

  /**
   * 建立機器人雙格導航選單 (左：每日打卡 ｜ 右：團隊戰報)
   * 適用於群組中打「選單」或「功能」時立即彈出
   */
  buildMenuFlex: function() {
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '';
    const checkinUrl = liffId ? `https://liff.line.me/${liffId}?page=checkin` : 'https://line.me';
    const leaderboardUrl = liffId ? `https://liff.line.me/${liffId}?page=leaderboard` : 'https://line.me';

    return {
      type: 'flex',
      altText: '⚡ Power Team 戰隊行動中心選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#1E293B',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 戰隊行動中心',
              color: '#38BDF8',
              weight: 'bold',
              size: 'xxs'
            },
            {
              type: 'text',
              text: '請選擇您要前往的專屬功能',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'md',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'horizontal',
          spacing: 'md',
          paddingAll: '14px',
          contents: [
            // 左側卡片：每日打卡
            {
              type: 'box',
              layout: 'vertical',
              flex: 1,
              backgroundColor: '#EFF6FF',
              cornerRadius: '14px',
              paddingAll: '12px',
              borderWidth: '1.5px',
              borderColor: '#BFDBFE',
              action: {
                type: 'uri',
                label: '每日打卡',
                uri: checkinUrl
              },
              contents: [
                {
                  type: 'box',
                  layout: 'vertical',
                  backgroundColor: '#DBEAFE',
                  cornerRadius: '50px',
                  width: '42px',
                  height: '42px',
                  alignItems: 'center',
                  justifyContent: 'center',
                  contents: [
                    { type: 'text', text: '📝', size: 'lg', align: 'center' }
                  ]
                },
                {
                  type: 'text',
                  text: '每日打卡',
                  weight: 'bold',
                  size: 'sm',
                  color: '#1D4ED8',
                  margin: 'md'
                },
                {
                  type: 'text',
                  text: '行動回報・開拓推進',
                  size: 'xxs',
                  color: '#64748B',
                  margin: 'xs'
                },
                {
                  type: 'button',
                  style: 'primary',
                  color: '#2563EB',
                  height: 'sm',
                  margin: 'md',
                  action: {
                    type: 'uri',
                    label: '立即打卡',
                    uri: checkinUrl
                  }
                }
              ]
            },
            // 右側卡片：團隊戰報
            {
              type: 'box',
              layout: 'vertical',
              flex: 1,
              backgroundColor: '#FAF5FF',
              cornerRadius: '14px',
              paddingAll: '12px',
              borderWidth: '1.5px',
              borderColor: '#E9D5FF',
              action: {
                type: 'uri',
                label: '團隊戰報',
                uri: leaderboardUrl
              },
              contents: [
                {
                  type: 'box',
                  layout: 'vertical',
                  backgroundColor: '#F3E8FF',
                  cornerRadius: '50px',
                  width: '42px',
                  height: '42px',
                  alignItems: 'center',
                  justifyContent: 'center',
                  contents: [
                    { type: 'text', text: '🏆', size: 'lg', align: 'center' }
                  ]
                },
                {
                  type: 'text',
                  text: '團隊戰報',
                  weight: 'bold',
                  size: 'sm',
                  color: '#7E22CE',
                  margin: 'md'
                },
                {
                  type: 'text',
                  text: '即時數據・戰況排行',
                  size: 'xxs',
                  color: '#64748B',
                  margin: 'xs'
                },
                {
                  type: 'button',
                  style: 'primary',
                  color: '#7C3AED',
                  height: 'sm',
                  margin: 'md',
                  action: {
                    type: 'uri',
                    label: '查看戰報',
                    uri: leaderboardUrl
                  }
                }
              ]
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '10px',
          backgroundColor: '#F8FAFC',
          contents: [
            {
              type: 'text',
              text: '💡 提示：在群組中輸入「選單」或「打卡」可隨時喚出此卡片',
              size: 'xxs',
              color: '#94A3B8',
              align: 'center'
            }
          ]
        }
      }
    };
  },

  /**
   * 📢 建立「今日打卡」專屬選單（單一按鈕：我要送出今日打卡）
   * 觸發指令：/打卡
   */
  buildTodayCheckinMenuFlex: function(senderName) {
    const subText = '點擊下方按鈕，送出今日打卡卡片：';

    return {
      type: 'flex',
      altText: '📢 今日打卡選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 每日行動',
              color: '#38BDF8',
              weight: 'bold',
              size: 'xs'
            },
            {
              type: 'text',
              text: '📢 今日打卡',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'lg',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: subText,
              size: 'sm',
              color: '#475569',
              wrap: true
            },
            {
              type: 'button',
              style: 'primary',
              color: '#059669',
              height: 'md',
              action: {
                type: 'postback',
                label: '我要送出今日打卡',
                data: 'action=send_today_checkin_card'
              }
            }
          ]
        }
      }
    };
  },

  /**
   * 📊 建立「本週打卡」專屬選單（單一按鈕：我要送出本週行動總成績）
   * 觸發指令：/本週打卡
   */
  buildWeeklyCheckinMenuFlex: function(senderName) {
    const subText = '點擊下方按鈕公告本週行動總成績：';

    return {
      type: 'flex',
      altText: '📊 本週行動總成績選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 本週行動',
              color: '#38BDF8',
              weight: 'bold',
              size: 'xs'
            },
            {
              type: 'text',
              text: '📊 本週行動總成績',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'lg',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: subText,
              size: 'sm',
              color: '#475569',
              wrap: true
            },
            {
              type: 'button',
              style: 'primary',
              color: '#0284C7',
              height: 'md',
              action: {
                type: 'postback',
                label: '我要送出本週行動總成績',
                data: 'action=send_weekly_checkin_card'
              }
            }
          ]
        }
      }
    };
  },

  /**
   * ⏰ 建立「提醒打卡」專屬選單（單一按鈕）
   * 觸發指令：/提醒打卡
   */
  buildReminderMenuFlex: function(senderName) {
    const subText = '點擊下方按鈕，提醒本組今日尚未打卡的夥伴：';

    return {
      type: 'flex',
      altText: '⏰ 提醒打卡選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 戰隊提醒',
              color: '#F87171',
              weight: 'bold',
              size: 'xs'
            },
            {
              type: 'text',
              text: '⏰ 提醒打卡',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'lg',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: subText,
              size: 'sm',
              color: '#475569',
              wrap: true
            },
            {
              type: 'button',
              style: 'primary',
              color: '#DC2626',
              height: 'md',
              action: {
                type: 'postback',
                label: '⏰ 提醒打卡',
                data: 'action=remind_group_pending'
              }
            }
          ]
        }
      }
    };
  },

  /**
   * 🏆 建立「週覆盤」專屬選單（單一按鈕）
   * 觸發指令：/週覆盤
   */
  buildWeeklyReviewMenuFlex: function(senderName) {
    const subText = senderName
      ? `嗨 ${senderName}，點擊下方按鈕，立即發布本週覆盤戰報卡片：`
      : '點擊下方按鈕，立即發布本週覆盤戰報卡片：';

    return {
      type: 'flex',
      altText: '🏆 本週覆盤選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 戰隊覆盤',
              color: '#A78BFA',
              weight: 'bold',
              size: 'xs'
            },
            {
              type: 'text',
              text: '🏆 本週覆盤',
              color: '#FFFFFF',
              weight: 'bold',
              size: 'lg',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: subText,
              size: 'sm',
              color: '#475569',
              wrap: true
            },
            {
              type: 'button',
              style: 'primary',
              color: '#7C3AED',
              height: 'md',
              action: {
                type: 'postback',
                label: '🏆 執行本週覆盤',
                data: 'action=execute_weekly_review'
              }
            }
          ]
        }
      }
    };
  },

  /**
   * 🎯 建立 Tag 機器人專屬互動選單 (6 大功能按鈕，使用者點選完全不丟出文字)
   */
  buildTagMenuFlex: function(senderName) {
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '';
    const checkinUrl = liffId ? `https://liff.line.me/${liffId}?page=checkin` : 'https://line.me';

    const greeting = senderName ? `嗨 ${senderName}！請選擇行動指令：` : '請點選下方行動指令：';

    return {
      type: 'flex',
      altText: '⚡ Power Team 戰隊行動選單',
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: '⚡ POWER TEAM 戰隊行動中心',
              color: '#38BDF8',
              weight: 'bold',
              size: 'xs'
            },
            {
              type: 'text',
              text: greeting,
              color: '#FFFFFF',
              weight: 'bold',
              size: 'sm',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '14px',
          contents: [
            // 1. 進入個人今日打卡頁面
            {
              type: 'button',
              style: 'primary',
              color: '#2563EB',
              height: 'sm',
              action: {
                type: 'uri',
                label: '1. 📝 進入個人今日打卡頁面',
                uri: checkinUrl
              }
            },
            // 2. 丟出個人今日打卡flex卡片
            {
              type: 'button',
              style: 'primary',
              color: '#059669',
              height: 'sm',
              action: {
                type: 'postback',
                label: '2. 🔥 丟出個人今日打卡卡片',
                data: 'action=send_today_checkin_card'
              }
            },
            // 3. 列出個人本週總成績
            {
              type: 'button',
              style: 'primary',
              color: '#0284C7',
              height: 'sm',
              action: {
                type: 'postback',
                label: '3. 📊 列出個人本週總成績',
                data: 'action=show_personal_weekly_summary'
              }
            },
            // 4. 執行使用者該組提醒今日未打卡的人
            {
              type: 'button',
              style: 'primary',
              color: '#DC2626',
              height: 'sm',
              action: {
                type: 'postback',
                label: '4. ⏰ 提醒本組今日未打卡的人',
                data: 'action=remind_group_pending'
              }
            },
            // 5. 丟出目標宣言flex卡片
            {
              type: 'button',
              style: 'primary',
              color: '#D97706',
              height: 'sm',
              action: {
                type: 'postback',
                label: '5. ☀️ 丟出目標宣言卡片',
                data: 'action=send_goal_card'
              }
            },
            // 6. 執行本週覆盤
            {
              type: 'button',
              style: 'primary',
              color: '#7C3AED',
              height: 'sm',
              action: {
                type: 'postback',
                label: '6. 🏆 執行本週覆盤',
                data: 'action=execute_weekly_review'
              }
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '10px',
          backgroundColor: '#F8FAFC',
          contents: [
            {
              type: 'text',
              text: '✨ 點選按鈕直接由機器人代發，聊天室不會出現您的點選文字',
              size: 'xxs',
              color: '#94A3B8',
              align: 'center',
              wrap: true
            }
          ]
        }
      }
    };
  },

  /**
   * 📊 建立個人本週總成績 Flex Message 卡片
   */
  buildPersonalSummaryFlex: function(member, weekLabel, stats) {
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '';
    const liffUrl = liffId ? `https://liff.line.me/${liffId}?page=leaderboard` : 'https://line.me';
    const s = stats || {};

    return {
      type: 'flex',
      altText: `📊 ${member.name} 的本週戰績總結 (${weekLabel})`,
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '16px',
          contents: [
            {
              type: 'box',
              layout: 'horizontal',
              contents: [
                { type: 'text', text: `👤 ${member.name} (${member.role || '夥伴'})`, weight: 'bold', size: 'md', color: '#FFFFFF', flex: 1 },
                { type: 'text', text: `第 ${member.group} 小組`, weight: 'bold', size: 'xs', color: '#38BDF8', align: 'end' }
              ]
            },
            { type: 'text', text: `📅 本週週期：${weekLabel}`, size: 'xxs', color: '#94A3B8', margin: 'xs' }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '16px',
          spacing: 'md',
          contents: [
            {
              type: 'box',
              layout: 'horizontal',
              backgroundColor: '#F8FAFC',
              cornerRadius: '8px',
              paddingAll: '12px',
              contents: [
                {
                  type: 'box',
                  layout: 'vertical',
                  flex: 1,
                  contents: [
                    { type: 'text', text: '本週累積 BV', size: 'xxs', color: '#64748B' },
                    { type: 'text', text: `${s.bv || 0} BV`, weight: 'bold', size: 'lg', color: '#2563EB' }
                  ]
                },
                {
                  type: 'box',
                  layout: 'vertical',
                  flex: 1,
                  contents: [
                    { type: 'text', text: '排約/會面總數', size: 'xxs', color: '#64748B' },
                    { type: 'text', text: `${(s.meetingScheduled || 0) + (s.meetingFirst || 0) + (s.meetingMa || 0)} 次`, weight: 'bold', size: 'lg', color: '#16A34A' }
                  ]
                }
              ]
            },
            {
              type: 'box',
              layout: 'vertical',
              spacing: 'sm',
              contents: [
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 新增名單：', size: 'xs', color: '#475569', flex: 0 },
                    { type: 'text', text: `${s.newList || 0} 人`, size: 'xs', weight: 'bold', color: '#0F172A', align: 'end' }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 培養信任 / 跟進：', size: 'xs', color: '#475569', flex: 0 },
                    { type: 'text', text: `${s.trust || 0} / ${s.follow || 0} 次`, size: 'xs', weight: 'bold', color: '#0F172A', align: 'end' }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 美安會面 / SHOW：', size: 'xs', color: '#475569', flex: 0 },
                    { type: 'text', text: `${s.meetingMa || 0} / ${s.meetingShow || 0} 次`, size: 'xs', weight: 'bold', color: '#0F172A', align: 'end' }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 新顧客 / 回購客：', size: 'xs', color: '#475569', flex: 0 },
                    { type: 'text', text: `${s.newCustomer || 0} / ${s.repeatCustomer || 0} 位`, size: 'xs', weight: 'bold', color: '#0F172A', align: 'end' }
                  ]
                },
                {
                  type: 'box',
                  layout: 'horizontal',
                  contents: [
                    { type: 'text', text: '• 送試用包 / 推薦店主：', size: 'xs', color: '#475569', flex: 0 },
                    { type: 'text', text: `${s.samples || 0} 包 / ${s.sponsor || 0} 位`, size: 'xs', weight: 'bold', color: '#0F172A', align: 'end' }
                  ]
                }
              ]
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '12px',
          backgroundColor: '#F1F5F9',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#0F172A',
              height: 'sm',
              action: {
                type: 'uri',
                label: '📊 開啟團隊完整戰報儀表板',
                uri: liffUrl
              }
            }
          ]
        }
      }
    };
  },

  /**
   * ⏰ 建立小組催繳提醒 Flex 卡片
   */
  buildReminderFlexCard: function(groupNum, pendingNames) {
    const liffId = CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_') ? CONFIG.LINE.LIFF_ID : '';
    const checkinUrl = liffId ? `https://liff.line.me/${liffId}?page=checkin` : 'https://line.me';

    return {
      type: 'flex',
      altText: `⏰ 叮咚！第 ${groupNum} 組今日打卡提醒`,
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#DC2626',
          paddingAll: '14px',
          contents: [
            {
              type: 'text',
              text: `⏰ 第 ${groupNum} 小組今日打卡倒數提醒`,
              color: '#FFFFFF',
              weight: 'bold',
              size: 'sm'
            },
            {
              type: 'text',
              text: '截止時間 23:00（逾時將計入補打卡）',
              color: '#FECACA',
              size: 'xxs',
              margin: 'xs'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: `🔥 第 ${groupNum} 組夥伴們注意囉～ 目前尚未完成今日打卡：`,
              size: 'xs',
              color: '#334155'
            },
            {
              type: 'box',
              layout: 'vertical',
              backgroundColor: '#FEF2F2',
              cornerRadius: '8px',
              paddingAll: '12px',
              contents: [
                {
                  type: 'text',
                  text: pendingNames.map(n => `• ${n}`).join('\n'),
                  size: 'sm',
                  weight: 'bold',
                  color: '#B91C1C',
                  wrap: true
                }
              ]
            },
            {
              type: 'text',
              text: '💪 請點擊下方按鈕打卡，讓我們組達成本日全勤出勤！',
              size: 'xs',
              color: '#64748B',
              wrap: true
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '12px',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#DC2626',
              height: 'sm',
              action: {
                type: 'uri',
                label: '📝 立即前往今日打卡',
                uri: checkinUrl
              }
            }
          ]
        }
      }
    };
  },
  // 📱 LINE Rich Menu (圖文選單 API 管理)
  // ==========================================

  /**
   * 透過 LINE API 一鍵建立 Power Team 專屬二分格圖文選單 (左：打卡 ｜ 右：戰報)
   * 尺寸: 支援 2500 x 1686 (大型標準版型) 或 2500 x 843 (緊湊版型)
   * @param {string} optImageUrl - (可選) 圖文選單圖片 URL
   * @param {boolean} isLarge - 是否為大型版型 (預設 true: 2500x1686, false: 2500x843)
   */
  createPowerTeamRichMenu: function(optImageUrl, isLarge = true) {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    if (!token || token.startsWith('YOUR_')) {
      throw new Error('請先至 Config.gs 填入正確的 LINE CHANNEL_ACCESS_TOKEN！');
    }

    const liffId = CONFIG.LINE.LIFF_ID;
    if (!liffId || liffId.startsWith('YOUR_')) {
      throw new Error('請先至 Config.gs 填入正確的 LINE LIFF_ID！');
    }

    const height = isLarge ? 1686 : 843;
    const checkinUrl = `https://liff.line.me/${liffId}?page=checkin`;
    const leaderboardUrl = `https://liff.line.me/${liffId}?page=leaderboard`;

    // 1. 定義二分格 Rich Menu 物件 (2500 x 1686 或 2500 x 843)
    const richMenuPayload = {
      size: { width: 2500, height: height },
      selected: true,
      name: 'PowerTeam_MainMenu_v1',
      chatBarText: '⚡ 開啟功能選單',
      areas: [
        // 左半部：每日打卡 (0 ~ 1250)
        {
          bounds: { x: 0, y: 0, width: 1250, height: height },
          action: {
            type: 'uri',
            label: '每日打卡',
            uri: checkinUrl
          }
        },
        // 右半部：團隊戰報 (1250 ~ 2500)
        {
          bounds: { x: 1250, y: 0, width: 1250, height: height },
          action: {
            type: 'uri',
            label: '團隊戰報',
            uri: leaderboardUrl
          }
        }
      ]
    };

    Logger.log('[RichMenu] 1. 正在建立 LINE Rich Menu 物件結構...');
    const createResp = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'Authorization': 'Bearer ' + token },
      payload: JSON.stringify(richMenuPayload),
      muteHttpExceptions: true
    });

    const createCode = createResp.getResponseCode();
    if (createCode !== 200) {
      throw new Error(`建立 Rich Menu 失敗 (${createCode}): ${createResp.getContentText()}`);
    }

    const createData = JSON.parse(createResp.getContentText());
    const richMenuId = createData.richMenuId;
    Logger.log(`✅ 1. Rich Menu 物件建立成功！ID: ${richMenuId}`);

    // 2. 若有傳入圖片 URL，下載並上傳為底圖
    if (optImageUrl) {
      Logger.log(`[RichMenu] 2. 正在下載圖片並上傳為選單底圖: ${optImageUrl}`);
      try {
        const imgResp = UrlFetchApp.fetch(optImageUrl);
        const imgBlob = imgResp.getBlob();
        this.uploadRichMenuImage(richMenuId, imgBlob);
        this.setDefaultRichMenu(richMenuId);
      } catch (imgErr) {
        Logger.log(`⚠️ 上傳圖片失敗: ${imgErr.toString()}。您可稍後手動上傳底圖。`);
      }
    } else {
      Logger.log(`ℹ️ [提示] Rich Menu 物件已建好 (${richMenuId})。請上傳 2500x843 的圖片以完成啟用，或直接呼叫 LineService.uploadRichMenuImage()！`);
    }

    return richMenuId;
  },

  /**
   * 上傳 Rich Menu 底圖 (支援 Blob)
   */
  uploadRichMenuImage: function(richMenuId, imageBlob) {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    const uploadUrl = `https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`;

    const options = {
      method: 'post',
      contentType: imageBlob.getContentType() || 'image/png',
      headers: { 'Authorization': 'Bearer ' + token },
      payload: imageBlob.getBytes(),
      muteHttpExceptions: true
    };

    const resp = UrlFetchApp.fetch(uploadUrl, options);
    const code = resp.getResponseCode();
    if (code !== 200) {
      throw new Error(`上傳 Rich Menu 圖片失敗 (${code}): ${resp.getContentText()}`);
    }
    Logger.log(`✅ Rich Menu (${richMenuId}) 底圖上傳成功！`);
    return true;
  },

  /**
   * 將指定 Rich Menu 設為全體官方帳號好友的預設選單
   */
  setDefaultRichMenu: function(richMenuId) {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    const setUrl = `https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`;

    const resp = UrlFetchApp.fetch(setUrl, {
      method: 'post',
      headers: { 'Authorization': 'Bearer ' + token },
      muteHttpExceptions: true
    });

    const code = resp.getResponseCode();
    if (code !== 200) {
      throw new Error(`設定預設 Rich Menu 失敗 (${code}): ${resp.getContentText()}`);
    }
    Logger.log(`🎉 成功將 Rich Menu (${richMenuId}) 設為全體好友預設選單！打開 LINE 官方帳號即可看到！`);
    return true;
  },

  /**
   * 查詢現有所有的 Rich Menu 清單
   */
  listRichMenus: function() {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    const resp = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/list', {
      method: 'get',
      headers: { 'Authorization': 'Bearer ' + token },
      muteHttpExceptions: true
    });
    const data = JSON.parse(resp.getContentText());
    Logger.log(`[RichMenu 清單] 現有 ${data.richmenus ? data.richmenus.length : 0} 個選單:`);
    if (data.richmenus) {
      data.richmenus.forEach(rm => {
        Logger.log(` • ID: ${rm.richMenuId} | Name: ${rm.name} | ChatBar: ${rm.chatBarText}`);
      });
    }
    return data.richmenus || [];
  },

  /**
   * 刪除所有舊的 Rich Menu (清理重設專用)
   */
  deleteAllRichMenus: function() {
    const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
    const menus = this.listRichMenus();
    menus.forEach(rm => {
      UrlFetchApp.fetch(`https://api.line.me/v2/bot/richmenu/${rm.richMenuId}`, {
        method: 'delete',
        headers: { 'Authorization': 'Bearer ' + token },
        muteHttpExceptions: true
      });
      Logger.log(`🗑️ 已刪除舊選單: ${rm.richMenuId} (${rm.name})`);
    });
    Logger.log('✅ 所有 Rich Menu 已清理完畢！');
  },

  // ==========================================
  // 🏆 每週六 10:00 大群組週戰報推播模組
  // ==========================================

  /**
   * 建立週戰報精美純文字訊息 (支援 LINE 快速轉發與純文字閱讀)
   */
  buildWeeklyReportText: function(data) {
    const s = data.teamSummary || {};
    const r = data.rankings || {};
    const h = data.honors || {};
    const groups = data.groupStats || [];

    const liffUrl = (CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_'))
      ? `https://liff.line.me/${CONFIG.LINE.LIFF_ID}?page=leaderboard`
      : '';

    let text = `🏆【Power Team 週戰報】結算公佈！\n`;
    text += `📅 統計週期：${data.weekLabel}\n`;
    text += `━━━━━━━━━━━━━━━━━━\n`;
    text += `📊 本週戰報儀表板：\n`;
    text += ` • 購買人數：${s.totalBuyers || 0} 位\n`;
    text += ` • 零售利潤：$${(s.totalRetailProfit || 0).toLocaleString()} 元\n`;
    text += ` • 總產生 BV：${(s.totalBv || 0).toLocaleString()} BV\n`;
    text += ` • 賣票張數：${s.totalTickets || 0} 張\n`;
    text += ` • 展示計劃：${s.totalShows || 0} 場 (SHOW)\n`;
    text += ` • 招募人數：${s.totalSponsors || 0} 位\n`;
    text += ` • 全員打卡率：${s.checkinRate || '0%'} (${s.activeMembers || 0}/${s.totalMembers || 0} 人)\n`;

    if (groups.length > 0) {
      text += `\n🏢 各小組戰況：\n`;
      groups.forEach(g => {
        text += ` • 第 ${g.group} 組：${g.bv.toLocaleString()} BV ｜ ${g.meetings} 場會面 ｜ 打卡率 ${g.rate}\n`;
      });
    }

    // 榮譽風雲榜 (優先採用本季累計，若無則採用本週)
    const qRankings = data.quarterRankings || r;
    text += `\n👑 本季榮譽風雲榜：\n`;
    const qBv = (qRankings.topBv && qRankings.topBv[0]) ? qRankings.topBv[0] : null;
    const qRetail = (qRankings.topRetail && qRankings.topRetail[0]) ? qRankings.topRetail[0] : null;
    const qTickets = (qRankings.topTickets && qRankings.topTickets[0]) ? qRankings.topTickets[0] : null;
    const qSponsors = (qRankings.topSponsors && qRankings.topSponsors[0]) ? qRankings.topSponsors[0] : null;

    text += `💎【BV王】：${qBv ? `${qBv.name} (第${qBv.group}組) - ${qBv.sub}` : '衝刺中'}\n`;
    text += `🛍️【零售王 (客數最多)】：${qRetail ? `${qRetail.name} (第${qRetail.group}組) - ${qRetail.sub}` : '衝刺中'}\n`;
    text += `🎟️【賣票王】：${qTickets ? `${qTickets.name} (第${qTickets.group}組) - ${qTickets.sub}` : '衝刺中'}\n`;
    text += `🤝【招募王】：${qSponsors ? `${qSponsors.name} (第${qSponsors.group}組) - ${qSponsors.sub}` : '衝刺中'}\n`;

    // 🎯 特別榮譽達標榜 (無人達成則完全不輸出)
    const hasMufo = h.mufo && h.mufo.length > 0;
    const hasMufoBv = h.mufoBv && h.mufoBv.length > 0;
    const hasMonthMufo = h.monthMufo && h.monthMufo.length > 0;

    if (hasMufo || hasMufoBv || hasMonthMufo) {
      text += `\n━━━━━━━━━━━━━━━━━━\n`;
      text += `🌟 特別榮譽達標榜：\n`;

      // 1. 完成「MUFO」 (本季 1500 BV + 2 位招募)
      if (hasMufo) {
        text += `\n🏆 完成「MUFO」（本季 1500 BV ＋ 2 位招募）：\n`;
        h.mufo.forEach(m => {
          text += ` • ${m.name} (第${m.group}組)：${m.bv.toLocaleString()} BV ｜ 招募 ${m.sponsor} 位 👑 達成！\n`;
        });
      }

      // 2. 完成「MUFO(BV)」 (本季 1500 BV 以上)
      if (hasMufoBv) {
        text += `\n🎖️ 完成「MUFO(BV)」（本季 1500 BV 以上）：\n`;
        h.mufoBv.forEach(m => {
          const badge = m.isFullMufo ? '(👑 同步達成全 MUFO)' : `(目前招募 ${m.sponsor || 0} 位)`;
          text += ` • ${m.name} (第${m.group}組)：${m.bv.toLocaleString()} BV ${badge}\n`;
        });
      }

      // 3. 完成「月MUFO」 (本月 500 BV 以上，每月末重置)
      if (hasMonthMufo) {
        text += `\n🌟 完成「月MUFO」（本月 500 BV 以上）：\n`;
        h.monthMufo.forEach(m => {
          text += ` • ${m.name} (第${m.group}組)：${m.bv.toLocaleString()} BV 🎉\n`;
        });
      }
    }

    // 4. 本週全週未打卡人員名單
    const zeroCheckins = data.zeroCheckinMembers || [];
    text += `\n━━━━━━━━━━━━━━━━━━\n`;
    if (zeroCheckins.length > 0) {
      text += `⚠️ 本週全週未打卡人員 (${zeroCheckins.length} 人)：\n`;
      const zeroByGroup = { 1: [], 2: [], 3: [] };
      zeroCheckins.forEach(m => {
        if (zeroByGroup[m.group]) zeroByGroup[m.group].push(m.name);
      });
      [1, 2, 3].forEach(gNum => {
        if (zeroByGroup[gNum].length > 0) {
          text += ` • 第 ${gNum} 組：${zeroByGroup[gNum].join('、')}\n`;
        }
      });
      text += ` 💡 提醒組長與夥伴主動關懷交流，下週一起跟上節奏按表操課！\n`;
    } else {
      text += `🎉【全隊全勤】太棒了！本週全員皆有打卡出勤紀錄！\n`;
    }

    text += `━━━━━━━━━━━━━━━━━━\n`;
    text += `💪 持續按表操課，本週表現太棒了！新的一週繼續邁向 MUFO 挑戰目標！\n`;
    if (liffUrl) {
      text += `👉 點擊開啟團隊戰報儀表板：\n${liffUrl}`;
    }

    return text;
  },

  /**
   * 建立週戰報 Flex Message 卡片
   */
  buildWeeklyReportFlex: function(data) {
    const s = data.teamSummary || {};
    const r = data.rankings || {};
    const h = data.honors || {};
    const liffUrl = (CONFIG.LINE.LIFF_ID && !CONFIG.LINE.LIFF_ID.startsWith('YOUR_'))
      ? `https://liff.line.me/${CONFIG.LINE.LIFF_ID}?page=leaderboard`
      : 'https://line.me';

    const topBv = (r.topBv && r.topBv[0]) ? `${r.topBv[0].name} (${r.topBv[0].sub || ((Number(r.topBv[0].value) || 0).toLocaleString() + ' BV')})` : '衝刺中';
    const qRankings = data.quarterRankings || r;
    const qBv = (qRankings.topBv && qRankings.topBv[0]) ? `${qRankings.topBv[0].name} (${qRankings.topBv[0].sub || ((Number(qRankings.topBv[0].value) || 0).toLocaleString() + ' BV')})` : '衝刺中';
    const qRetail = (qRankings.topRetail && qRankings.topRetail[0]) ? `${qRankings.topRetail[0].name} (${qRankings.topRetail[0].sub || (qRankings.topRetail[0].value + ' 位')})` : '衝刺中';
    const qTickets = (qRankings.topTickets && qRankings.topTickets[0]) ? `${qRankings.topTickets[0].name} (${qRankings.topTickets[0].sub || (qRankings.topTickets[0].value + ' 張')})` : '衝刺中';
    const qSponsors = (qRankings.topSponsors && qRankings.topSponsors[0]) ? `${qRankings.topSponsors[0].name} (${qRankings.topSponsors[0].sub || (qRankings.topSponsors[0].value + ' 位')})` : '衝刺中';

    // 檢查是否有任何榮譽達成
    const hasMufo = h.mufo && h.mufo.length > 0;
    const hasMufoBv = h.mufoBv && h.mufoBv.length > 0;
    const hasMonthMufo = h.monthMufo && h.monthMufo.length > 0;

    const bodyContents = [
      // 1. 本週戰報儀表板 (6 大指標 + 打卡率)
      {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#F8FAFC',
        cornerRadius: '12px',
        paddingAll: '12px',
        spacing: 'sm',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '👥 購買人數', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `${s.totalBuyers || 0} 位`, size: 'sm', color: '#0284C7', weight: 'bold' }
                ]
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '💰 零售利潤', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `$${(s.totalRetailProfit || 0).toLocaleString()}`, size: 'sm', color: '#D97706', weight: 'bold' }
                ]
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '💎 產生 BV', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `${(s.totalBv || 0).toLocaleString()} BV`, size: 'sm', color: '#E11D48', weight: 'bold' }
                ]
              }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '🎟️ 賣票數', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `${s.totalTickets || 0} 張`, size: 'sm', color: '#7C3AED', weight: 'bold' }
                ]
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '🎯 展示計劃', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `${s.totalShows || 0} 場`, size: 'sm', color: '#059669', weight: 'bold' }
                ]
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  { type: 'text', text: '🤝 招募人數', size: 'xxs', color: '#64748B', weight: 'bold' },
                  { type: 'text', text: `${s.totalSponsors || 0} 位`, size: 'sm', color: '#2563EB', weight: 'bold' }
                ]
              }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            paddingTop: '4px',
            contents: [
              { type: 'text', text: `🎯 全員打卡率：${s.checkinRate || '0%'} (${s.activeMembers || 0}/${s.totalMembers || 0} 人出勤)`, size: 'xxs', color: '#475569', weight: 'bold' }
            ]
          }
        ]
      },
      // 2. 本季榮譽風雲榜 (4 大王者)
      {
        type: 'box',
        layout: 'vertical',
        spacing: 'xs',
        margin: 'md',
        contents: [
          { type: 'text', text: '👑 本季榮譽風雲榜', size: 'xs', weight: 'bold', color: '#334155' },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '• 💎 BV王', size: 'xxs', color: '#64748B' },
              { type: 'text', text: qBv, size: 'xxs', align: 'end', weight: 'bold', color: '#D97706' }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '• 🛍️ 零售王', size: 'xxs', color: '#64748B' },
              { type: 'text', text: qRetail, size: 'xxs', align: 'end', weight: 'bold', color: '#059669' }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '• 🎟️ 賣票王', size: 'xxs', color: '#64748B' },
              { type: 'text', text: qTickets, size: 'xxs', align: 'end', weight: 'bold', color: '#7C3AED' }
            ]
          },
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              { type: 'text', text: '• 🤝 招募王', size: 'xxs', color: '#64748B' },
              { type: 'text', text: qSponsors, size: 'xxs', align: 'end', weight: 'bold', color: '#2563EB' }
            ]
          }
        ]
      }
    ];

    // 3. 特別榮譽達標榜 (若有人達成才加入)
    if (hasMufo || hasMufoBv || hasMonthMufo) {
      const honorBoxes = [
        { type: 'separator', color: '#E2E8F0', margin: 'md' },
        { type: 'text', text: '🌟 MUFO 榮譽達標榜', size: 'xs', weight: 'bold', color: '#B45309', margin: 'sm' }
      ];

      if (hasMufo) {
        honorBoxes.push({
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#FEF3C7',
          cornerRadius: '8px',
          paddingAll: '8px',
          margin: 'xs',
          contents: [
            { type: 'text', text: '🏆 完成「MUFO」(1500 BV + 2 招募)', size: 'xxs', weight: 'bold', color: '#92400E' },
            {
              type: 'text',
              text: h.mufo.map(m => `• ${m.name} (${(Number(m.bv) || 0).toLocaleString()} BV / ${m.sponsor || 0} 位招募 👑)`).join('\n'),
              size: 'xxs',
              color: '#B45309',
              wrap: true
            }
          ]
        });
      }

      if (hasMufoBv) {
        honorBoxes.push({
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#EDE9FE',
          cornerRadius: '8px',
          paddingAll: '8px',
          margin: 'xs',
          contents: [
            { type: 'text', text: '🎖️ 完成「MUFO(BV)」(本季 1500 BV)', size: 'xxs', weight: 'bold', color: '#5B21B6' },
            {
              type: 'text',
              text: h.mufoBv.map(m => `• ${m.name} (${(Number(m.bv) || 0).toLocaleString()} BV${m.isFullMufo ? ' 👑全達成' : ''})`).join('\n'),
              size: 'xxs',
              color: '#6D28D9',
              wrap: true
            }
          ]
        });
      }

      if (hasMonthMufo) {
        honorBoxes.push({
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#DCFCE7',
          cornerRadius: '8px',
          paddingAll: '8px',
          margin: 'xs',
          contents: [
            { type: 'text', text: '🌟 完成「月MUFO」(本月 500 BV)', size: 'xxs', weight: 'bold', color: '#166534' },
            {
              type: 'text',
              text: h.monthMufo.map(m => `• ${m.name} (${(Number(m.bv) || 0).toLocaleString()} BV 🎉)`).join('\n'),
              size: 'xxs',
              color: '#15803D',
              wrap: true
            }
          ]
        });
      }

      bodyContents.push(...honorBoxes);
    }

    // 4. 本週全週未打卡人員區塊
    const zeroCheckins = data.zeroCheckinMembers || [];
    if (zeroCheckins.length > 0) {
      const zeroByGroup = { 1: [], 2: [], 3: [] };
      zeroCheckins.forEach(m => {
        if (zeroByGroup[m.group]) zeroByGroup[m.group].push(m.name);
      });
      const lines = [];
      [1, 2, 3].forEach(gNum => {
        if (zeroByGroup[gNum].length > 0) {
          lines.push(`• 第 ${gNum} 組：${zeroByGroup[gNum].join('、')}`);
        }
      });

      bodyContents.push(
        { type: 'separator', color: '#E2E8F0', margin: 'md' },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#FFF1F2',
          cornerRadius: '8px',
          paddingAll: '8px',
          margin: 'sm',
          contents: [
            { type: 'text', text: `⚠️ 本週全週未打卡人員 (${zeroCheckins.length} 人)`, size: 'xxs', weight: 'bold', color: '#BE123C' },
            {
              type: 'text',
              text: lines.join('\n'),
              size: 'xxs',
              color: '#E11D48',
              wrap: true
            }
          ]
        }
      );
    } else {
      bodyContents.push(
        { type: 'separator', color: '#E2E8F0', margin: 'md' },
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#F0FDF4',
          cornerRadius: '8px',
          paddingAll: '8px',
          margin: 'sm',
          contents: [
            { type: 'text', text: '🎉 本週全隊全員皆有行動打卡出勤！', size: 'xxs', weight: 'bold', color: '#15803D', align: 'center' }
          ]
        }
      );
    }
    const weekLabelText = data.weekLabel || data.periodLabel || '本週';
    const altSummary = `🏆【Power Team 週戰報 (${weekLabelText})】總產生 ${s.totalBv || 0} BV，打卡率 ${s.checkinRate || '0%'}`;

    return {
      type: 'flex',
      altText: altSummary,
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#1E3A8A',
          paddingAll: '16px',
          contents: [
            { type: 'text', text: '🏆 Power Team 團隊週戰報', color: '#FFFFFF', weight: 'bold', size: 'md' },
            { type: 'text', text: `📅 週期：${weekLabelText} 結算`, color: '#93C5FD', size: 'xs', margin: 'xs' }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '16px',
          spacing: 'none',
          contents: bodyContents
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '12px',
          backgroundColor: '#F8FAFC',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#2563EB',
              height: 'sm',
              action: {
                type: 'uri',
                label: '📊 開啟團隊戰報儀表板',
                uri: liffUrl
              }
            }
          ]
        }
      }
    };
  },

  /**
   * 推播每週六 10:00 週成績戰報至大群組 (支援 Flex 優先，文字備援)
   */
  sendWeeklyPerformanceReport: function(mainGroupId, reportData) {
    if (!mainGroupId || mainGroupId.startsWith('YOUR_')) {
      Logger.log(`[LineService] 大群組 ID 未設定或仍為預設值 (${mainGroupId})，無法推播週成績`);
      return false;
    }

    // 1. 優先嘗試推送精緻 Flex Message 卡片
    try {
      const flexMsg = this.buildWeeklyReportFlex(reportData);
      const success = this.pushMessage(mainGroupId, flexMsg);
      if (success) {
        Logger.log(`[LineService] ✅ 成功以 Flex 卡片推播週成績至大群組 (${mainGroupId})`);
        return true;
      }
    } catch (e) {
      Logger.log(`[LineService] Flex 卡片推播異常: ${e.toString()}，切換至純文字模式推播`);
    }

    // 2. 若 Flex 失敗，無縫降級為結構化純文字推播，確保戰報萬無一失
    const textMsg = {
      type: 'text',
      text: this.buildWeeklyReportText(reportData)
    };
    const textSuccess = this.pushMessage(mainGroupId, textMsg);
    Logger.log(`[LineService] 以純文字推播週成績至大群組: ${textSuccess ? '成功' : '失敗'}`);
    return textSuccess;
  },

  /**
   * 建立每日早上 7:00「早晚心中有渴望」Flex Message 卡片
   */
  buildMorningAspirationFlex: function(dateStr) {
    return {
      type: 'flex',
      altText: `☀️ [${dateStr}] 早晚心中有渴望`,
      contents: {
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#F59E0B',
          paddingAll: '16px',
          contents: [
            {
              type: 'text',
              text: `☀️ [${dateStr}] 早晚心中有渴望`,
              weight: 'bold',
              size: 'md',
              color: '#FFFFFF'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          spacing: 'md',
          paddingAll: '16px',
          contents: [
            {
              type: 'box',
              layout: 'horizontal',
              spacing: 'sm',
              contents: [
                { type: 'text', text: '•', size: 'sm', color: '#D97706', flex: 0 },
                {
                  type: 'text',
                  text: '朗讀目標宣言，可以感受幸福和喜悅',
                  size: 'sm',
                  color: '#1E293B',
                  wrap: true
                }
              ]
            },
            {
              type: 'box',
              layout: 'horizontal',
              spacing: 'sm',
              contents: [
                { type: 'text', text: '•', size: 'sm', color: '#D97706', flex: 0 },
                {
                  type: 'text',
                  text: '聽至少15分鐘錄音檔',
                  size: 'sm',
                  color: '#1E293B',
                  wrap: true
                }
              ]
            }
          ]
        },
        footer: {
          type: 'box',
          layout: 'vertical',
          spacing: 'sm',
          paddingAll: '12px',
          backgroundColor: '#FFFBEB',
          contents: [
            {
              type: 'button',
              style: 'primary',
              color: '#F59E0B',
              height: 'sm',
              action: {
                type: 'message',
                label: '已經朗讀目標宣言',
                text: '我已經朗讀目標宣言'
              }
            },
            {
              type: 'button',
              style: 'primary',
              color: '#3B82F6',
              height: 'sm',
              action: {
                type: 'message',
                label: '聽完錄音檔',
                text: '我已經聽完錄音檔'
              }
            }
          ]
        }
      }
    };
  },

  /**
   * 建立每日早上 7:00「早晚心中有渴望」純文字格式
   */
  buildMorningAspirationText: function(dateStr) {
    return `[${dateStr}] 早晚心中有渴望\n- 朗讀目標宣言，可以感受幸福和喜悅\n- 聽至少15分鐘錄音檔`;
  },

  /**
   * 推播每日早上 7:00「早晚心中有渴望」至大群組 (支援 Flex 卡片與按鈕互動)
   */
  sendMorningAspirationBroadcast: function(mainGroupId, dateStr) {
    if (!mainGroupId || mainGroupId.startsWith('YOUR_')) {
      Logger.log(`[LineService] 大群組 ID 未設定或仍為預設值 (${mainGroupId})，無法推播晨間晨讀`);
      return false;
    }

    // 1. 優先推播 Flex Message 卡片（含互動按鈕）
    try {
      const flexMsg = this.buildMorningAspirationFlex(dateStr);
      const success = this.pushMessage(mainGroupId, flexMsg);
      if (success) {
        Logger.log(`[LineService] ✅ 成功以 Flex 卡片推播「早晚心中有渴望」至大群組 (${mainGroupId})`);
        return true;
      }
    } catch (e) {
      Logger.log(`[LineService] 晨間 Flex 推播異常: ${e.toString()}，切換至純文字模式`);
    }

    // 2. 文字備援
    const textMsg = {
      type: 'text',
      text: this.buildMorningAspirationText(dateStr)
    };
    return this.pushMessage(mainGroupId, textMsg);
  }
};
