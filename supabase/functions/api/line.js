/**
 * line.js
 * 由 backend/LineService.gs 移植：LINE Messaging API 呼叫與 Flex Message 樣板。
 * Flex 樣板原封不動；會打網路的函式改成 async（呼叫端要 await）。
 */
import { CONFIG } from './config.js';
import { formatDate } from './time.js';

async function lineApi(path, init = {}) {
  const token = CONFIG.LINE.CHANNEL_ACCESS_TOKEN;
  if (!token) {
    console.log('[LineService] 尚未設定 LINE_CHANNEL_ACCESS_TOKEN');
    return null;
  }
  const res = await fetch('https://api.line.me' + path, {
    ...init,
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }
  });
  const text = await res.text();
  if (!res.ok) {
    console.log(`[LineService] ${path} 失敗 ${res.status}: ${text}`);
    return null;
  }
  return text ? JSON.parse(text) : {};
}

export const LineService = {

  /** 回覆 LINE 訊息（replyToken，不耗推播額度） */
  replyMessage: async function(replyToken, messages) {
    if (!replyToken) return false;
    const r = await lineApi('/v2/bot/message/reply', {
      method: 'POST',
      body: JSON.stringify({ replyToken, messages: Array.isArray(messages) ? messages : [messages] })
    });
    return r !== null;
  },

  /** 取得 LINE 暱稱（群組成員 API 優先，其次個人 Profile） */
  getUserDisplayName: async function(userId, groupId) {
    if (!userId) return '';
    if (groupId) {
      const p = await lineApi(`/v2/bot/group/${groupId}/member/${userId}`);
      if (p && p.displayName) return p.displayName.trim();
    }
    const p = await lineApi(`/v2/bot/profile/${userId}`);
    return (p && p.displayName) ? p.displayName.trim() : '';
  },

  /** 查詢本月推播額度與用量 */
  getQuotaInfo: async function() {
    if (!CONFIG.LINE.CHANNEL_ACCESS_TOKEN) return { success: false, message: '尚未設定 LINE_CHANNEL_ACCESS_TOKEN' };
    const limit = await lineApi('/v2/bot/message/quota');
    const usage = await lineApi('/v2/bot/message/quota/consumption');
    const quotaType = limit ? limit.type : 'limited';
    const totalQuota = quotaType === 'none' ? '無上限' : ((limit && limit.value) || 0);
    const totalUsage = (usage && usage.totalUsage) || 0;
    const remaining = (typeof totalQuota === 'number') ? Math.max(0, totalQuota - totalUsage) : '無上限';
    return { success: true, quotaType, totalQuota, totalUsage, remaining };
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
    const teamName = (CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team';
    const titleText = isWeekly ? `📊 ${teamName} 本週戰績` : (isLate ? `⏳ ${teamName} 補打卡` : `🔥 ${teamName} 每日打卡`);
    const statusBadge = p.statusBadge || (isWeekly ? '【本週打卡】' : (isLate ? '【補打卡】' : '【按表操課】'));

    // 格式化打卡日期為「月/日」（例如：10/8）或本週週期
    let displayDate = '';
    if (p.date) {
      if (isWeekly) {
        displayDate = String(p.date).trim();
      } else if (p.date instanceof Date) {
        displayDate = formatDate(p.date, 'M/d');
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
              text: `⚡ ${((CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team').toUpperCase()} 每日行動`,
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
              text: `⚡ ${((CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team').toUpperCase()} 本週行動`,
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
              text: `⚡ ${((CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team').toUpperCase()} 戰隊提醒`,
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
              text: `⚡ ${((CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team').toUpperCase()} 戰隊覆盤`,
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
    const teamName = (CONFIG.APP && CONFIG.APP.TEAM_NAME) || 'Power Team';
    const altSummary = `🏆【${teamName} 週戰報 (${weekLabelText})】總產生 ${s.totalBv || 0} BV，打卡率 ${s.checkinRate || '0%'}`;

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
            { type: 'text', text: `🏆 ${teamName} 團隊週戰報`, color: '#FFFFFF', weight: 'bold', size: 'md' },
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
  }
};
