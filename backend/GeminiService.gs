/**
 * GeminiService.gs
 * 整合 Gemini 2.5 Flash API，生成個人週行動總結與教練/組長小組戰情診斷報告
 */

const GeminiService = {
  /**
   * 呼叫 Google AI Studio Gemini API
   */
  callGemini: function(prompt) {
    if (!CONFIG.GEMINI.API_KEY || CONFIG.GEMINI.API_KEY.startsWith('YOUR_')) {
      Logger.log('[GeminiService] 未設定 GEMINI.API_KEY');
      return null;
    }

    const model = CONFIG.GEMINI.MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${CONFIG.GEMINI.API_KEY}`;

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }]
        }
      ],
      generationConfig: {
        temperature: CONFIG.GEMINI.TEMPERATURE || 0.7,
        maxOutputTokens: 1500
      }
    };

    const options = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };

    try {
      const response = UrlFetchApp.fetch(url, options);
      const code = response.getResponseCode();
      if (code !== 200) {
        Logger.log(`[Gemini API Error] Status ${code}: ${response.getContentText()}`);
        return null;
      }
      const resJson = JSON.parse(response.getContentText());
      if (resJson.candidates && resJson.candidates.length > 0) {
        return resJson.candidates[0].content.parts[0].text;
      }
      return null;
    } catch (e) {
      Logger.log(`[Gemini API Exception] ${e.toString()}`);
      return null;
    }
  },

  /**
   * 為每位夥伴自動生成「個人本週行動總結」（對齊美安夥伴文字範例格式）
   */
  generatePersonalWeeklySummary: function(memberName, weekRangeStr, stats, logs) {
    const activeDays = logs.length;
    // 收集該夥伴本週所有提過的新增名單與備註
    const newNames = logs.map(l => l.newListNames).filter(Boolean).join('、') || '無新增';
    const followNames = logs.map(l => l.followUpNames).filter(Boolean).join('、') || '持續跟進中';
    const meetNotes = logs.map(l => l.meetingNotes).filter(Boolean).join('；') || '無特別排約';

    const prompt = `
你是一位專業的美安 (Market America) Power Team 團隊教練秘書。
請根據以下夥伴在本週的日常打卡數據，生成一份溫暖、有激勵感且格式嚴謹的「個人本週行動總結」。

【格式規範】必須完全對齊以下排版樣式，直接輸出文字，不要輸出多餘的開頭問候或結尾客套話：

${memberName}｜本週行動總結（${weekRangeStr}）

本周打卡 ${activeDays}/7 天，持續按表操課！

【拓展人脈】
• FB 貼文／限動：${logs.filter(l => l.fbPost).length}/7
• 陌生朋友／社團留言互動：共 ${stats.strangerChat || 0} 則
• 新增名單：共 ${stats.newList || 0} 位（名單紀錄：${newNames}）

【關係經營】
• 培養信任（潛在人選）：共 ${stats.trust || 0} 位
• 跟進互動（顧客/夥伴）：共 ${stats.follow || 0} 位（跟進紀錄：${followNames}）
• 排約：共 ${stats.meetingScheduled || 0} 次（一訪: ${stats.meetingFirst || 0}，美安會面: ${stats.meetingMa || 0}）
  （會面細節：${meetNotes}）

【美安業績】
• 試用包：${stats.samples || 0} 包
• BV 業績：${stats.bv || 0} BV
• 賣票：${stats.tickets || 0} 張
• 展示計劃：${stats.meetingShow || 0} 次
• 新增顧客：${stats.newCustomer || 0} 位
• 顧客回購：${stats.repeatCustomer || 0} 位
• 本月招募累計：${stats.sponsor || 0} 位

【下週行動重點】
（請根據上述數據與名單，自動條列 1~2 點下週最具體、最該優先追蹤的行動建議）
`;

    const summary = this.callGemini(prompt);
    return summary;
  },

  /**
   * 為教練與組長生成「小組戰情診斷報告」（分析瓶頸、亮點與輔導方向）
   */
  generateCoachGroupDiagnosis: function(groupNum, weekRangeStr, membersStats, groupLogs) {
    const summaryDataJson = JSON.stringify(membersStats, null, 2);

    const prompt = `
你是一位美安 (Market America) 的資深超連鎖店主 (UFO) 顧問與 Power Team 首席教練。
這是第 ${groupNum} 小組在週期 ${weekRangeStr} 的每週數據匯總：
每週目標基準：新增名單 (10)、培養信任 (15)、跟進 (5)、排定會面 (4)、一訪 (2)、美安會面 (2)、展示計劃 (1)。

小組成員統計數據：
${summaryDataJson}

請為本組的「教練、組長、副組長」生成一份深入、精準且具指導意義的【小組戰情診斷報告】。
報告請包含以下 4 個部分：

1. 🏆【本週亮點與 MVP 表揚】：點出行動量最大或有突破的夥伴具體數據。
2. ⚠️【卡關預警與瓶頸診斷】：
   - 抓出「有大量互動/培養信任，但排約或美安會面為 0」的夥伴（卡在開口邀約）。
   - 抓出「打卡天數少或行動量停滯」的夥伴。
3. 💡【教練輔導行動指引 (ABC 建議)】：
   - 給組長與教練具體的輔導步驟（例如：週一找哪位夥伴進行 15 分鐘邀約劇本演練、如何協助促成展示計劃）。
4. 🎯【下週小組衝刺目標】：簡短有力的激勵結語。
`;

    const diagnosis = this.callGemini(prompt);
    return diagnosis;
  }
};
