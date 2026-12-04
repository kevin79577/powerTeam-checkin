/**
 * SheetService.gs
 * 負責 Google 試算表（Google Sheets）的所有讀寫、綁定、資料去重與每週 MUFO 彙總
 */

const SheetService = {
  /**
   * 取得主試算表物件
   */
  getSpreadsheet: function() {
    return SpreadsheetApp.getActiveSpreadsheet();
  },

  /**
   * 取得工作表，若不存在則自動初始化表頭
   */
  getSheet: function(sheetName) {
    const ss = this.getSpreadsheet();
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      this.initSheetHeaders(sheet, sheetName);
    }
    return sheet;
  },

  /**
   * 初始化各工作表表頭
   */
  initSheetHeaders: function(sheet, sheetName) {
    if (sheetName === CONFIG.SHEETS.MEMBERS) {
      const headers = ['LINE使用者ID', '姓名', '小組', '職責角色', '綁定時間'];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setBackground('#4A90E2').setFontColor('#FFFFFF').setFontWeight('bold');
    } else if (sheetName === CONFIG.SHEETS.DAILY_LOG) {
      const headers = [
        '記錄時間', '打卡日期', '打卡狀態', 'LINE使用者ID', '姓名', '小組',
        'FB貼文限動', '陌生留言互動數', '新增名單數', '新增名單人名',
        '潛在人選', '顧客', '跟進名單',
        '排定會面數', '一訪數', '美安會面數', '展示計劃數(SHOW)', '排約細節備註',
        '送試用包數', 'BV業績', '賣票張數', '新增顧客數', '顧客回購數', '現金獲利', '推薦店主數',
        '潛在名單', '一訪名單', '美安會面名單', '讀目標聲明', '聽錄音檔15分'
      ];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setBackground('#34495E').setFontColor('#FFFFFF').setFontWeight('bold');
    } else if (sheetName === CONFIG.SHEETS.WEEKLY_Q4) {
      const headers = [
        '週數', '姓名',
        'BV業績 (累積)',
        '推薦店主',
        '新增名單 (目標10)',
        '培養信任 (目標15)', '跟進 (目標5)',
        '排定會面 (目標4)', '一訪 (目標2)', '美安會面 (目標2)', '展示計劃 (SHOW目標1)',
        '新增顧客', '顧客回購', '現金獲利', '賣票',
        '週起始日', '週結束日'
      ];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, 15).setBackground('#1E88E5').setFontColor('#FFFFFF').setFontWeight('bold');
      sheet.getRange(1, 16, 1, 2).setBackground('#455A64').setFontColor('#FFFFFF').setFontWeight('bold');
    }
  },

  /**
   * 一鍵為試算表各分頁第一列寫入標準中文表頭
   */
  setupAllSheetHeaders: function() {
    const ss = this.getSpreadsheet();
    // 1. 初始化 System_Config 系統設定頁
    CONFIG.initSheet();

    // 2. 初始化各業務資料表
    [CONFIG.SHEETS.MEMBERS, CONFIG.SHEETS.DAILY_LOG, CONFIG.SHEETS.WEEKLY_Q4].forEach(sheetName => {
      let sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }
      this.initSheetHeaders(sheet, sheetName);
    });
    Logger.log('✅ 已成功在 System_Config、Member_Config、Raw_Daily_Log 與 2026.Q4 建立/更新表頭與欄位名稱！');
    return { success: true, message: '已成功在試算表第一列寫入中文欄位名稱' };
  },

  /**
   * 取得所有預先設定的名冊（用於初次 LIFF 下拉選單）
   */
  getAllMembers: function() {
    const sheet = this.getSheet(CONFIG.SHEETS.MEMBERS);
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const members = [];
    for (let i = 1; i < data.length; i++) {
      const rawGroup = data[i][2];
      let groupNum = 1;
      if (rawGroup !== '' && rawGroup !== null && rawGroup !== undefined) {
        const match = String(rawGroup).match(/\d+/);
        if (match) groupNum = parseInt(match[0], 10);
      }
      members.push({
        lineUid: String(data[i][0] || '').trim(),
        name: String(data[i][1] || '').trim(),
        group: groupNum,
        role: String(data[i][3] || '組員').trim(),
        boundAt: data[i][4] ? String(data[i][4]) : ''
      });
    }
    return members;
  },

  /**
   * 根據 LINE UID 取得成員資料
   */
  getMemberByUid: function(lineUid) {
    if (!lineUid) return null;
    const members = this.getAllMembers();
    return members.find(m => m.lineUid === lineUid) || null;
  },

  /**
   * 根據姓名與 LINE UID 綁定身分
   */
  bindMember: function(name, lineUid) {
    if (!lineUid) {
      return {
        success: false,
        message: '綁定失敗：缺少識別碼，請重試'
      };
    }

    const sheet = this.getSheet(CONFIG.SHEETS.MEMBERS);
    const data = sheet.getDataRange().getValues();

    // 1. 先確認該姓名是否存在，以及是否已被其他人綁定
    let targetRowIndex = -1;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][1]).trim() === name.trim()) {
        targetRowIndex = i + 1;
        const existingUid = String(data[i][0] || '').trim();
        // 若該夥伴列已有 UID，且不是目前請求的 UID，則防止冒名覆蓋
        if (existingUid !== '' && existingUid !== lineUid.trim()) {
          return {
            success: false,
            message: '該夥伴姓名已被其他帳號綁定，若有疑問請聯繫組長'
          };
        }
        break;
      }
    }

    if (targetRowIndex === -1) {
      return { success: false, message: '找不到此姓名，請聯繫組長確認名冊' };
    }

    // 2. 清除該 lineUid 在名冊其他列可能殘留的舊記錄（確保 1 個 UID 僅對應 1 個夥伴）
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === lineUid.trim() && (i + 1) !== targetRowIndex) {
        sheet.getRange(i + 1, 1).setValue('');
        sheet.getRange(i + 1, 5).setValue('');
      }
    }

    // 3. 填入新的綁定資訊
    sheet.getRange(targetRowIndex, 1).setValue(lineUid); // 填入 LINE UID
    sheet.getRange(targetRowIndex, 5).setValue(new Date()); // 填入綁定時間

    const row = targetRowIndex - 1;
    return {
      success: true,
      name: name,
      group: Number(data[row][2]),
      role: String(data[row][3])
    };
  },

  /**
   * 寫入每日打卡資料 (若同日重複打卡則更新)
   */
  saveDailyLog: function(payload) {
    const sheet = this.getSheet(CONFIG.SHEETS.DAILY_LOG);
    const data = sheet.getDataRange().getValues();
    const now = new Date();

    const rowData = [
      now,
      payload.date, // YYYY-MM-DD
      payload.isLate ? '【補打卡】' : '正常打卡',
      payload.lineUid || '',
      payload.name || '',
      payload.group || 1,
      payload.fbPost ? 1 : 0,
      Number(payload.strangerChat || 0),
      Number(payload.newListCount || 0),
      payload.newListNames || '',
      Number(payload.trustBuilding || 0),
      Number(payload.followUp || 0),
      payload.followUpNames || '',
      Number(payload.meetingScheduled || 0),
      Number(payload.meetingFirst || 0),
      Number(payload.meetingMa || 0),
      Number(payload.meetingShow || 0),
      payload.meetingNotes || '',
      Number(payload.samples || 0),
      Number(payload.bv || 0),
      Number(payload.tickets || 0),
      Number(payload.newCustomer || 0),
      Number(payload.repeatCustomer || 0),
      Number(payload.cashProfit || 0),
      Number(payload.sponsor || 0),
      payload.trustBuildingNames || '',
      payload.meetingFirstNames || '',
      payload.meetingMaNames || '',
      payload.readGoal ? 1 : 0,
      payload.listenAudio ? 1 : 0
    ];

    // 自動擴充工作表欄位防呆：確保工作表總欄數 >= rowData.length (30 欄)
    const maxCols = sheet.getMaxColumns();
    if (maxCols < rowData.length) {
      sheet.insertColumnsAfter(maxCols, rowData.length - maxCols);
    }

    // 自動更新/補齊第 1 列表頭 (確保潛在人選、顧客、跟進名單、潛在名單、一訪名單、美安會面名單、讀目標聲明、聽錄音檔15分等名稱完全同步)
    try {
      const dailyHeaders = [
        '記錄時間', '打卡日期', '打卡狀態', 'LINE使用者ID', '姓名', '小組',
        'FB貼文限動', '陌生留言互動數', '新增名單數', '新增名單人名',
        '潛在人選', '顧客', '跟進名單',
        '排定會面數', '一訪數', '美安會面數', '展示計劃數(SHOW)', '排約細節備註',
        '送試用包數', 'BV業績', '賣票張數', '新增顧客數', '顧客回購數', '現金獲利', '推薦店主數',
        '潛在名單', '一訪名單', '美安會面名單', '讀目標聲明', '聽錄音檔15分'
      ];
      const headerValues = sheet.getRange(1, 1, 1, dailyHeaders.length).getValues()[0];
      if (headerValues.length < 30 || headerValues[10] !== '潛在人選' || headerValues[11] !== '顧客' || headerValues[12] !== '跟進名單' || headerValues[25] !== '潛在名單' || headerValues[26] !== '一訪名單' || headerValues[27] !== '美安會面名單' || headerValues[28] !== '讀目標聲明' || headerValues[29] !== '聽錄音檔15分') {
        sheet.getRange(1, 1, 1, dailyHeaders.length).setValues([dailyHeaders]);
        sheet.getRange(1, 1, 1, dailyHeaders.length).setBackground('#34495E').setFontColor('#FFFFFF').setFontWeight('bold');
      }
    } catch (e) {
      Logger.log('[saveDailyLog] 同步表頭防呆略過: ' + e.toString());
    }

    // 檢查是否有同日同人的紀錄 (若有則覆蓋更新，避免重複計算)
    let targetRow = -1;
    for (let i = 1; i < data.length; i++) {
      const rowDate = Utilities.formatDate(new Date(data[i][1]), Session.getScriptTimeZone(), 'yyyy-MM-dd');
      const rowName = String(data[i][4]).trim();
      if (rowDate === payload.date && rowName === payload.name) {
        targetRow = i + 1;
        break;
      }
    }

    if (targetRow > 0) {
      sheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    return { success: true };
  },

  /**
   * 取得指定區間 (startDate ~ endDate) 的原始紀錄
   */
  getLogsInRange: function(startDateStr, endDateStr) {
    const sheet = this.getSheet(CONFIG.SHEETS.DAILY_LOG);
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];

    const timeZone = Session.getScriptTimeZone();
    const matched = [];
    for (let i = 1; i < data.length; i++) {
      const rawDate = data[i][1];
      if (!rawDate) continue;

      let dateStr = '';
      if (rawDate instanceof Date) {
        dateStr = Utilities.formatDate(rawDate, timeZone, 'yyyy-MM-dd');
      } else {
        dateStr = String(rawDate).trim().substring(0, 10);
      }

      if (dateStr >= startDateStr && dateStr <= endDateStr) {
        matched.push({
          timestamp: data[i][0],
          date: dateStr,
          isLate: String(data[i][2] || '').includes('補打卡'),
          lineUid: data[i][3],
          name: data[i][4],
          group: data[i][5],
          fbPost: Number(data[i][6] || 0),
          strangerChat: Number(data[i][7] || 0),
          newListCount: Number(data[i][8] || 0),
          newListNames: String(data[i][9] || ''),
          trustBuilding: Number(data[i][10] || 0),
          followUp: Number(data[i][11] || 0),
          followUpNames: String(data[i][12] || ''),
          meetingScheduled: Number(data[i][13] || 0),
          meetingFirst: Number(data[i][14] || 0),
          meetingMa: Number(data[i][15] || 0),
          meetingShow: Number(data[i][16] || 0),
          meetingNotes: String(data[i][17] || ''),
          samples: Number(data[i][18] || 0),
          bv: Number(data[i][19] || 0),
          tickets: Number(data[i][20] || 0),
          newCustomer: Number(data[i][21] || 0),
          repeatCustomer: Number(data[i][22] || 0),
          cashProfit: Number(data[i][23] || 0),
          sponsor: Number(data[i][24] || 0),
          trustBuildingNames: String(data[i][25] || ''),
          meetingFirstNames: String(data[i][26] || ''),
          meetingMaNames: String(data[i][27] || ''),
          readGoal: Number(data[i][28] || 0),
          listenAudio: Number(data[i][29] || 0)
        });
      }
    }
    return matched;
  },

  /**
   * 取得某成員當週（或指定週區間）的所有打卡累計總數
   */
  getMemberCurrentWeekStats: function(memberName, targetWeekRange) {
    if (!memberName) return null;
    const weekRange = targetWeekRange || this.getCurrentWeekRange();
    const logs = this.getLogsInRange(weekRange.startStr, weekRange.endStr)
      .filter(l => l.name === memberName);

    return {
      weekLabel: weekRange.weekLabel,
      readGoal: logs.reduce((acc, c) => acc + (c.readGoal ? 1 : 0), 0),
      listenAudio: logs.reduce((acc, c) => acc + (c.listenAudio ? 1 : 0), 0),
      newListCount: logs.reduce((acc, c) => acc + (c.newListCount || 0), 0),
      trustBuilding: logs.reduce((acc, c) => acc + (c.trustBuilding || 0), 0),
      followUp: logs.reduce((acc, c) => acc + (c.followUp || 0), 0),
      meetingScheduled: logs.reduce((acc, c) => acc + (c.meetingScheduled || 0), 0),
      meetingFirst: logs.reduce((acc, c) => acc + (c.meetingFirst || 0), 0),
      meetingMa: logs.reduce((acc, c) => acc + (c.meetingMa || 0), 0),
      meetingShow: logs.reduce((acc, c) => acc + (c.meetingShow || 0), 0),
      meetingTotal: logs.reduce((acc, c) => acc + (c.meetingFirst || 0) + (c.meetingMa || 0), 0),
      newCustomer: logs.reduce((acc, c) => acc + (c.newCustomer || 0), 0),
      repeatCustomer: logs.reduce((acc, c) => acc + (c.repeatCustomer || 0), 0),
      cashProfit: logs.reduce((acc, c) => acc + (c.cashProfit || 0), 0),
      bv: logs.reduce((acc, c) => acc + (c.bv || 0), 0),
      tickets: logs.reduce((acc, c) => acc + (c.tickets || 0), 0),
      sponsor: logs.reduce((acc, c) => acc + (c.sponsor || 0), 0)
    };
  },

  /**
   * 取得美安週（週六～下週五）的起訖日期與週標籤
   */
  getCurrentWeekRange: function(refDate) {
    const timeZone = Session.getScriptTimeZone();
    const d = refDate ? new Date(refDate) : new Date();
    const dayOfWeek = d.getDay(); // 0: 日, 1: 一, ..., 6: 六
    const daysSinceSat = (dayOfWeek + 1) % 7;
    const satDate = new Date(d.getTime() - daysSinceSat * 24 * 60 * 60 * 1000);
    const friDate = new Date(satDate.getTime() + 6 * 24 * 60 * 60 * 1000);

    const startStr = Utilities.formatDate(satDate, timeZone, 'yyyy-MM-dd');
    const endStr = Utilities.formatDate(friDate, timeZone, 'yyyy-MM-dd');
    const weekLabel = `${Utilities.formatDate(satDate, timeZone, 'M/d')}～${Utilities.formatDate(friDate, timeZone, 'M/d')}`;

    return {
      satDate: satDate,
      friDate: friDate,
      startStr: startStr,
      endStr: endStr,
      weekLabel: weekLabel
    };
  },

  /**
   * 取得上一美安週（剛結束的週：上週六～本週五/昨天）的起訖日期與週標籤
   */
  getPreviousWeekRange: function(refDate) {
    const curWeek = this.getCurrentWeekRange(refDate);
    const prevSat = new Date(curWeek.satDate.getTime() - 7 * 24 * 60 * 60 * 1000);
    return this.getCurrentWeekRange(prevSat);
  },

  /**
   * 取得 2026.Q4 完整的 14 個週次清單（每週自動對應週六～週五）
   */
  getQ4WeeksList: function(year) {
    const y = year || 2026;
    const weeks = [];
    let curSat = new Date(y, 8, 26); // 2026-09-26 第一週開始 (週六)
    const timeZone = Session.getScriptTimeZone();

    for (let w = 1; w <= 14; w++) {
      const curFri = new Date(curSat.getTime() + 6 * 24 * 60 * 60 * 1000);
      const startStr = Utilities.formatDate(curSat, timeZone, 'yyyy-MM-dd');
      const endStr = Utilities.formatDate(curFri, timeZone, 'yyyy-MM-dd');
      const weekLabel = `${Utilities.formatDate(curSat, timeZone, 'M/d')}～${Utilities.formatDate(curFri, timeZone, 'M/d')}`;

      weeks.push({
        weekNum: w,
        weekLabel: weekLabel,
        startStr: startStr,
        endStr: endStr
      });

      curSat = new Date(curSat.getTime() + 7 * 24 * 60 * 60 * 1000);
    }
    return weeks;
  },

  /**
   * 為指定週次建立所有成員的公式列
   * 公式精確動態指向該列的 Q 欄（週起始日）與 R 欄（週結束日），徹底解決日期區間不連動問題
   */
  buildWeekRowFormulas: function(startRow, members, weekInfo) {
    const rawSheet = CONFIG.SHEETS.DAILY_LOG;
    // Col C ~ Col O (共 13 欄) 對應 Raw_Daily_Log 欄位字母（D 欄為推薦店主，P/Q 欄為週起訖日）
    const colMapping = [
      'T', // C: BV業績 (累積)
      'Y', // D: 推薦店主 (對應 Raw_Daily_Log 的 Y 欄 推薦店主數)
      'I', // E: 新增名單 (目標10)
      'K', // F: 培養信任 (目標15)
      'L', // G: 跟進 (目標5)
      'N', // H: 排定會面 (目標4)
      'O', // I: 一訪 (目標2)
      'P', // J: 美安會面 (目標2)
      'Q', // K: 展示計劃 (SHOW目標1)
      'V', // L: 新增顧客
      'W', // M: 顧客回購
      'X', // N: 現金獲利
      'U'  // O: 賣票
    ];

    const rowsToAdd = [];
    members.forEach((m, idx) => {
      const r = startRow + idx;
      const weekCell = idx === 0 ? weekInfo.weekLabel : '';
      const nameWithRole = `${m.name}${m.role === '組員' ? '' : '（' + m.role + '）'}`;

      const rowFormulas = [weekCell, nameWithRole];

      colMapping.forEach(colLetter => {
        // 公式使用動態儲存格參照：$P (起始日) 與 $Q (結束日)
        const formula = `=IF(SUMIFS('${rawSheet}'!${colLetter}:${colLetter}, '${rawSheet}'!$E:$E, REGEXEXTRACT($B${r}, "^[^（(]+"), '${rawSheet}'!$B:$B, ">="&$P${r}, '${rawSheet}'!$B:$B, "<="&$Q${r})>0, SUMIFS('${rawSheet}'!${colLetter}:${colLetter}, '${rawSheet}'!$E:$E, REGEXEXTRACT($B${r}, "^[^（(]+"), '${rawSheet}'!$B:$B, ">="&$P${r}, '${rawSheet}'!$B:$B, "<="&$Q${r}), "")`;
        rowFormulas.push(formula);
      });

      // 第 16 欄 (P) 與第 17 欄 (Q)：該週起訖日期
      rowFormulas.push(weekInfo.startStr);
      rowFormulas.push(weekInfo.endStr);

      rowsToAdd.push(rowFormulas);
    });

    return rowsToAdd;
  },

  /**
   * 🌟 一鍵生成 2026.Q4 全季 14 週完整結構與動態公式
   * 每一週的起訖時間已預先精準計算，公式隨每週日期動態累加！
   */
  setupFullQuarter2026Q4: function() {
    const sheet = this.getSheet(CONFIG.SHEETS.WEEKLY_Q4);
    sheet.clearContents();
    this.initSheetHeaders(sheet, CONFIG.SHEETS.WEEKLY_Q4);

    const members = this.getAllMembers();
    if (members.length === 0) return { success: false, message: '無成員名冊，請先在 Member_Config 填入名單' };

    const q4Weeks = this.getQ4WeeksList(2026);
    let currentRow = 2;
    const allRows = [];

    q4Weeks.forEach(w => {
      const weekRows = this.buildWeekRowFormulas(currentRow, members, w);
      allRows.push(...weekRows);
      currentRow += weekRows.length;
    });

    sheet.getRange(2, 1, allRows.length, 17).setValues(allRows);
    
    // 週標籤加上柔和底色以利辨識
    let markRow = 2;
    q4Weeks.forEach(() => {
      sheet.getRange(markRow, 1).setBackground('#E3F2FD').setFontWeight('bold');
      markRow += members.length;
    });

    Logger.log(`✅ 已成功初始化 2026.Q4 全季 14 週完整表格（共 ${allRows.length} 列，已移除重複 D 欄）！`);
    return { success: true, message: `成功建立 2026.Q4 全季 14 週表格（共 ${allRows.length} 列）` };
  },

  /**
   * 確保 2026.Q4 試算表中有當週的動態 SUMIFS 公式
   * 夥伴每天打卡，試算表當週欄位會立刻自動即時累加變多！
   */
  ensureCurrentWeekFormulas: function() {
    const sheet = this.getSheet(CONFIG.SHEETS.WEEKLY_Q4);
    const weekRange = this.getCurrentWeekRange();
    const data = sheet.getDataRange().getValues();
    
    // 檢查此週標籤是否已經存在於 A 欄
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === weekRange.weekLabel) {
        return { success: true, message: '當週公式已存在', weekLabel: weekRange.weekLabel };
      }
    }

    const members = this.getAllMembers();
    if (members.length === 0) return { success: false, message: '無成員名冊' };

    const startRow = sheet.getLastRow() + 1;
    const rowsToAdd = this.buildWeekRowFormulas(startRow, members, weekRange);

    sheet.getRange(startRow, 1, rowsToAdd.length, 17).setValues(rowsToAdd);
    sheet.getRange(startRow, 1).setBackground('#E3F2FD').setFontWeight('bold');
    return { success: true, message: '成功建立當週動態公式', weekLabel: weekRange.weekLabel, startRow: startRow };
  },

  /**
   * 週末結算時：將剛結束週別的公式轉為純值 (Values Only) 固化歷史數據
   * 避免試算表長期積累數萬動態公式造成運算延遲
   */
  freezeEndedWeekFormulas: function() {
    const sheet = this.getSheet(CONFIG.SHEETS.WEEKLY_Q4);
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) return;

    const range = sheet.getRange(2, 1, lastRow - 1, 15);
    const values = range.getValues();
    const currentWeekRange = this.getCurrentWeekRange();

    let currentWeekStartRow = -1;
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][0]).trim() === currentWeekRange.weekLabel) {
        currentWeekStartRow = i + 2;
        break;
      }
    }

    // 若當週已有列，則當週以前（上一週以前）的所有公式儲存格轉為純數值（C~O欄共13欄）
    const freezeUntilRow = currentWeekStartRow > 0 ? (currentWeekStartRow - 1) : lastRow;
    if (freezeUntilRow >= 2) {
      const freezeRange = sheet.getRange(2, 3, freezeUntilRow - 1, 13);
      freezeRange.copyTo(freezeRange, { contentsOnly: true });
    }
  },

  /**
   * 取得 2026.Q4 中所有已存在的週別清單（供前端下拉選單使用）
   */
  getAvailableWeeks: function() {
    const sheet = this.getSheet(CONFIG.SHEETS.WEEKLY_Q4);
    const data = sheet.getDataRange().getValues();
    const weeks = [];
    for (let i = 1; i < data.length; i++) {
      const val = String(data[i][0] || '').trim();
      if (val && !weeks.includes(val)) {
        weeks.push(val);
      }
    }
    // 若表內尚未建立週別，預設回傳整季週別
    if (weeks.length === 0) {
      return this.getQ4WeeksList(2026).map(w => w.weekLabel);
    }
    return weeks;
  },

  /**
   * 核心 API：取得跨隊伍、跨時間維度（週/月/季）之團隊戰況成績
   */
  getTeamPerformanceData: function(period, param, groupId) {
    const timeZone = Session.getScriptTimeZone();
    const now = new Date();
    const allMembers = this.getAllMembers();

    let startDateStr = '';
    let endDateStr = '';
    let periodLabel = '';

    // 1. 時間區間解析
    if (period === 'month') {
      const year = now.getFullYear();
      const month = now.getMonth(); // 0-based
      const firstDay = new Date(year, month, 1);
      const lastDay = new Date(year, month + 1, 0);
      startDateStr = Utilities.formatDate(firstDay, timeZone, 'yyyy-MM-dd');
      endDateStr = Utilities.formatDate(lastDay, timeZone, 'yyyy-MM-dd');
      periodLabel = `${month + 1} 月份戰報 (${Utilities.formatDate(firstDay, timeZone, 'M/d')}～${Utilities.formatDate(lastDay, timeZone, 'M/d')})`;
    } else if (period === 'quarter') {
      const year = now.getFullYear();
      const q4Weeks = this.getQ4WeeksList(year);
      startDateStr = q4Weeks[0].startStr;
      endDateStr = q4Weeks[q4Weeks.length - 1].endStr;
      periodLabel = `${year}.Q4 季度總戰報 (${startDateStr}～${endDateStr})`;
    } else {
      // 預設為 'week'
      const paramStr = (typeof param === 'string') ? param.trim() : '';
      if (paramStr === 'previous' || paramStr === 'last') {
        const prevWeek = this.getPreviousWeekRange(now);
        startDateStr = prevWeek.startStr;
        endDateStr = prevWeek.endStr;
        const q4Weeks = this.getQ4WeeksList(now.getFullYear());
        const matchedWeek = q4Weeks.find(w => w.weekLabel === prevWeek.weekLabel);
        if (matchedWeek) {
          periodLabel = `第 ${matchedWeek.weekNum} 週戰報 (${matchedWeek.weekLabel})`;
        } else {
          periodLabel = `上週戰報 (${prevWeek.weekLabel})`;
        }
      } else if (paramStr && paramStr !== 'current') {
        const q4Weeks = this.getQ4WeeksList(now.getFullYear());
        const matchedWeek = q4Weeks.find(w => w.weekLabel === paramStr);
        if (matchedWeek) {
          startDateStr = matchedWeek.startStr;
          endDateStr = matchedWeek.endStr;
          periodLabel = `第 ${matchedWeek.weekNum} 週戰報 (${matchedWeek.weekLabel})`;
        } else {
          periodLabel = `戰報 (${paramStr})`;
          const parts = paramStr.split('～');
          if (parts.length === 2) {
            const currentYear = now.getFullYear();
            const p0 = parts[0].trim().split('/');
            const p1 = parts[1].trim().split('/');
            if (p0.length === 2 && p1.length === 2) {
              const sDate = new Date(currentYear, parseInt(p0[0], 10) - 1, parseInt(p0[1], 10));
              const eDate = new Date(currentYear, parseInt(p1[0], 10) - 1, parseInt(p1[1], 10));
              startDateStr = Utilities.formatDate(sDate, timeZone, 'yyyy-MM-dd');
              endDateStr = Utilities.formatDate(eDate, timeZone, 'yyyy-MM-dd');
            }
          }
        }
      }
      
      if (!startDateStr || !endDateStr) {
        const currentWeek = this.getCurrentWeekRange();
        startDateStr = currentWeek.startStr;
        endDateStr = currentWeek.endStr;
        periodLabel = `本週戰報 (${currentWeek.weekLabel})`;
        // 確保試算表中當週公式已就緒
        this.ensureCurrentWeekFormulas();
      }
    }

    // 2. 篩選成員（若為全體 'all'，自動排除第 0 組預備名額，不計入團隊人數、打卡率與戰報）
    const targetGroup = (groupId && groupId !== 'all') ? Number(groupId) : 'all';
    const filteredMembers = targetGroup === 'all' 
      ? allMembers.filter(m => Number(m.group) > 0)
      : allMembers.filter(m => Number(m.group) === targetGroup);

    // 3. 讀取區間內的所有 Raw 日誌
    const logs = this.getLogsInRange(startDateStr, endDateStr);

    // 4. 聚合個別夥伴數據
    const memberMap = {};
    filteredMembers.forEach(m => {
      memberMap[m.name] = {
        name: m.name,
        group: m.group,
        role: m.role,
        checkinDates: new Set(),
        fbPostDays: 0,
        strangerChat: 0,
        newListCount: 0,
        newListNames: [],
        trustBuilding: 0,
        followUp: 0,
        followUpNames: [],
        meetingScheduled: 0,
        meetingFirst: 0,
        meetingFirstNames: [],
        meetingMa: 0,
        meetingMaNames: [],
        meetingShow: 0,
        meetingNotes: [],
        samples: 0,
        bv: 0,
        tickets: 0,
        newCustomer: 0,
        repeatCustomer: 0,
        cashProfit: 0,
        sponsor: 0,
        readGoalDays: 0,
        listenAudioDays: 0
      };
    });

    logs.forEach(l => {
      if (memberMap[l.name]) {
        const m = memberMap[l.name];
        const dateStr = Utilities.formatDate(new Date(l.date), timeZone, 'yyyy-MM-dd');
        m.checkinDates.add(dateStr);
        if (l.fbPost) m.fbPostDays += 1;
        if (l.readGoal) m.readGoalDays += 1;
        if (l.listenAudio) m.listenAudioDays += 1;
        m.strangerChat += l.strangerChat;
        m.newListCount += l.newListCount;
        if (l.newListNames && !m.newListNames.includes(l.newListNames)) m.newListNames.push(l.newListNames);
        m.trustBuilding += l.trustBuilding;
        m.followUp += l.followUp;
        if (l.followUpNames && !m.followUpNames.includes(l.followUpNames)) m.followUpNames.push(l.followUpNames);
        m.meetingScheduled += l.meetingScheduled;
        m.meetingFirst += l.meetingFirst;
        if (l.meetingFirstNames && !m.meetingFirstNames.includes(l.meetingFirstNames)) m.meetingFirstNames.push(l.meetingFirstNames);
        m.meetingMa += l.meetingMa;
        if (l.meetingMaNames && !m.meetingMaNames.includes(l.meetingMaNames)) m.meetingMaNames.push(l.meetingMaNames);
        m.meetingShow += l.meetingShow;
        if (l.meetingNotes && !m.meetingNotes.includes(l.meetingNotes)) m.meetingNotes.push(l.meetingNotes);
        m.samples += l.samples;
        m.bv += l.bv;
        m.tickets += l.tickets;
        m.newCustomer += l.newCustomer;
        m.repeatCustomer += l.repeatCustomer;
        m.cashProfit += l.cashProfit;
        m.sponsor += l.sponsor;
      }
    });

    const membersResult = Object.values(memberMap).map(m => {
      const totalMeetings = m.meetingScheduled + m.meetingFirst + m.meetingMa + m.meetingShow;
      return {
        name: m.name,
        group: m.group,
        role: m.role,
        checkinDays: m.checkinDates.size,
        totalMeetings: totalMeetings,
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
      };
    });

    // 5. 團隊總體 KPI (對齊需求：購買人數、零售利潤、BV、賣票數、展示計劃、招募人數)
    const totalBuyers = membersResult.reduce((sum, m) => sum + ((m.newCustomer || 0) + (m.repeatCustomer || 0)), 0);
    const totalRetailProfit = membersResult.reduce((sum, m) => sum + (m.cashProfit || 0), 0);
    const totalBv = membersResult.reduce((sum, m) => sum + (m.bv || 0), 0);
    const totalTickets = membersResult.reduce((sum, m) => sum + (m.tickets || 0), 0);
    const totalShows = membersResult.reduce((sum, m) => sum + (m.meetings.show || 0), 0);
    const totalSponsors = membersResult.reduce((sum, m) => sum + (m.sponsor || 0), 0);
    const totalMeetings = membersResult.reduce((sum, m) => sum + m.totalMeetings, 0);
    const totalNewList = membersResult.reduce((sum, m) => sum + m.newListCount, 0);
    const activeMembers = membersResult.filter(m => m.checkinDays > 0).length;
    const totalMembers = membersResult.length;
    const checkinRate = totalMembers > 0 ? Math.round((activeMembers / totalMembers) * 100) : 0;

    // 6. 本期風雲榜 (TOP 3：BV王、零售王、賣票王、招募王)
    const topBv = [...membersResult].filter(m => m.bv > 0).sort((a, b) => b.bv - a.bv).slice(0, 3);
    const topRetail = [...membersResult].filter(m => (m.newCustomer + m.repeatCustomer) > 0)
      .sort((a, b) => ((b.newCustomer + b.repeatCustomer) - (a.newCustomer + a.repeatCustomer)) || (b.cashProfit - a.cashProfit))
      .slice(0, 3);
    const topTickets = [...membersResult].filter(m => m.tickets > 0).sort((a, b) => b.tickets - a.tickets).slice(0, 3);
    const topSponsors = [...membersResult].filter(m => m.sponsor > 0).sort((a, b) => b.sponsor - a.sponsor).slice(0, 3);
    const topMeetings = [...membersResult].filter(m => m.totalMeetings > 0).sort((a, b) => b.totalMeetings - a.totalMeetings).slice(0, 3);
    const topNewList = [...membersResult].filter(m => m.newListCount > 0).sort((a, b) => b.newListCount - a.newListCount).slice(0, 3);

    // 7. 本季榮譽風雲榜 (全季累計：BV王、零售王、賣票王、招募王)
    let quarterRankings = null;
    try {
      const q4Weeks = this.getQ4WeeksList(now.getFullYear());
      const q4Start = q4Weeks[0].startStr;
      const q4End = q4Weeks[q4Weeks.length - 1].endStr;
      const qLogs = (period === 'quarter') ? logs : this.getLogsInRange(q4Start, q4End);

      const qMemberMap = {};
      filteredMembers.forEach(m => {
        qMemberMap[m.name] = {
          name: m.name,
          group: m.group,
          bv: 0,
          buyers: 0,
          profit: 0,
          tickets: 0,
          sponsor: 0
        };
      });

      qLogs.forEach(l => {
        if (qMemberMap[l.name]) {
          const qm = qMemberMap[l.name];
          qm.bv += (Number(l.bv) || 0);
          qm.buyers += (Number(l.newCustomer) || 0) + (Number(l.repeatCustomer) || 0);
          qm.profit += (Number(l.cashProfit) || 0);
          qm.tickets += (Number(l.tickets) || 0);
          qm.sponsor += (Number(l.sponsor) || 0);
        }
      });

      const qMembers = Object.values(qMemberMap);
      quarterRankings = {
        topBv: [...qMembers].filter(m => m.bv > 0).sort((a, b) => b.bv - a.bv).slice(0, 3)
          .map(m => ({ name: m.name, group: m.group, value: m.bv, sub: `${m.bv.toLocaleString()} BV` })),
        topRetail: [...qMembers].filter(m => m.buyers > 0).sort((a, b) => (b.buyers - a.buyers) || (b.profit - a.profit)).slice(0, 3)
          .map(m => ({ name: m.name, group: m.group, value: m.buyers, sub: `${m.buyers} 位顧客` })),
        topTickets: [...qMembers].filter(m => m.tickets > 0).sort((a, b) => b.tickets - a.tickets).slice(0, 3)
          .map(m => ({ name: m.name, group: m.group, value: m.tickets, sub: `${m.tickets} 張票` })),
        topSponsors: [...qMembers].filter(m => m.sponsor > 0).sort((a, b) => b.sponsor - a.sponsor).slice(0, 3)
          .map(m => ({ name: m.name, group: m.group, value: m.sponsor, sub: `${m.sponsor} 位夥伴` }))
      };
    } catch (e) {
      Logger.log('[getTeamPerformanceData] 計算 quarterRankings 異常: ' + e.toString());
    }

    return {
      success: true,
      period: period,
      periodLabel: periodLabel,
      startDate: startDateStr,
      endDate: endDateStr,
      groupId: targetGroup,
      availableGroups: [...new Set(allMembers.map(m => Number(m.group)).filter(g => g > 0))].sort((a, b) => a - b),
      availableWeeks: this.getAvailableWeeks(),
      teamSummary: {
        totalBv: totalBv,
        totalBuyers: totalBuyers,
        totalRetailProfit: totalRetailProfit,
        totalTickets: totalTickets,
        totalShows: totalShows,
        totalSponsors: totalSponsors,
        totalMeetings: totalMeetings,
        totalNewList: totalNewList,
        activeMembers: activeMembers,
        totalMembers: totalMembers,
        checkinRate: `${checkinRate}%`
      },
      rankings: {
        topBv: topBv.map(m => ({ name: m.name, group: m.group, value: m.bv, sub: `${m.bv.toLocaleString()} BV` })),
        topRetail: topRetail.map(m => ({ name: m.name, group: m.group, value: (m.newCustomer + m.repeatCustomer), sub: `${m.newCustomer + m.repeatCustomer} 位顧客` })),
        topTickets: topTickets.map(m => ({ name: m.name, group: m.group, value: m.tickets, sub: `${m.tickets} 張票` })),
        topSponsors: topSponsors.map(m => ({ name: m.name, group: m.group, value: m.sponsor, sub: `${m.sponsor} 位夥伴` })),
        topMeetings: topMeetings.map(m => ({ name: m.name, group: m.group, value: m.totalMeetings, sub: `${m.totalMeetings} 場會面` })),
        topNewList: topNewList.map(m => ({ name: m.name, group: m.group, value: m.newListCount, sub: `${m.newListCount} 位名單` }))
      },
      quarterRankings: quarterRankings,
      members: membersResult
    };
  },

  /**
   * 🌟 直接從 2026.Q4 試算表讀取並加總每位夥伴的「本月 BV」、「本季 BV」與「本季招募推薦數」
   * 1.「月MUFO」：以 2026.Q4 中結算日落在當月的週次累計 BV >= 500（每個月重新累計）
   * 2.「MUFO(BV)」：2026.Q4 全季累計 BV >= 1500
   * 3.「MUFO」：2026.Q4 全季累計 BV >= 1500 且 推薦/招募 >= 2
   */
  getMufoStatsFromQ4Sheet: function(refDate) {
    const sheet = this.getSheet(CONFIG.SHEETS.WEEKLY_Q4);
    let data = sheet.getDataRange().getValues();
    if (data.length <= 1) {
      Logger.log('[getMufoStatsFromQ4Sheet] 2026.Q4 試算表無資料，自動執行 setupFullQuarter2026Q4 初始化...');
      this.setupFullQuarter2026Q4();
      data = sheet.getDataRange().getValues();
    }

    if (data.length <= 1) {
      return { monthMufo: [], mufoBv: [], mufo: [], memberStats: {} };
    }

    const timeZone = Session.getScriptTimeZone();
    const d = refDate ? new Date(refDate) : new Date();
    const currentMonthKey = Utilities.formatDate(d, timeZone, 'yyyy-MM'); // 例如 '2026-10'

    // 1. 動態解析 2026.Q4 表頭位置（徹底防呆：支援 17 欄、18 欄、D欄推薦店主、O/P欄推薦等不同版本）
    const headers = data[0].map(h => String(h || '').trim());
    Logger.log(`[getMufoStatsFromQ4Sheet] 2026.Q4 表頭結構: ${headers.join(' | ')}`);

    const nameColIdx = headers.findIndex(h => h.includes('姓名'));
    const bvColIdx = headers.findIndex(h => h.includes('BV'));
    
    // 招募推薦欄：尋找包含「推薦」或「招募」的所有欄位（若有「推薦店主」與「推薦」雙欄皆會納入偵測）
    const recruitColIndices = [];
    headers.forEach((h, idx) => {
      if (h.includes('推薦') || h.includes('招募')) {
        recruitColIndices.push(idx);
      }
    });

    // 週結束日與起始日定位
    let endColIdx = headers.findIndex(h => h.includes('結束') || h.includes('訖') || h.includes('截止'));
    let startColIdx = headers.findIndex(h => h.includes('起始') || h.includes('開始'));

    // 若表頭未標註起訖日，預設使用最後兩欄
    if (endColIdx === -1) endColIdx = headers.length - 1;
    if (startColIdx === -1) startColIdx = endColIdx - 1;

    Logger.log(`[getMufoStatsFromQ4Sheet] 欄位解析: 姓名欄=${nameColIdx}, BV欄=${bvColIdx}, 招募推薦欄=[${recruitColIndices.join(', ')}], 週結束日欄=${endColIdx}, 週起始日欄=${startColIdx}`);

    const allMembers = this.getAllMembers();
    const memberGroupMap = {};
    allMembers.forEach(m => {
      memberGroupMap[m.name] = Number(m.group);
    });

    const statsByMember = {};
    allMembers.forEach(m => {
      if (Number(m.group) > 0) {
        statsByMember[m.name] = {
          name: m.name,
          group: Number(m.group),
          monthBv: 0,
          quarterBv: 0,
          quarterSponsor: 0,
          rawMonthBv: 0
        };
      }
    });

    function parseValue(val) {
      if (val === null || val === undefined || val === '') return 0;
      if (typeof val === 'number') return isNaN(val) ? 0 : val;
      if (typeof val === 'boolean') return val ? 1 : 0;
      const str = String(val).trim();
      const match = str.match(/[-+]?\d*\.?\d+/);
      return match ? parseFloat(match[0]) : 0;
    }

    for (let i = 1; i < data.length; i++) {
      const rawName = String((nameColIdx >= 0 ? data[i][nameColIdx] : data[i][1]) || '').trim();
      if (!rawName) continue;

      // 提取乾淨姓名 (去除「（組長）」、「（組員）」等後綴)
      let cleanName = rawName.replace(/[（(].*?[）)]/g, '').trim();
      if (!statsByMember[cleanName]) {
        // 嘗試模糊比對（避免姓名帶有空格）
        const matchedKey = Object.keys(statsByMember).find(k => k === cleanName || cleanName.includes(k) || k.includes(cleanName));
        if (matchedKey) {
          cleanName = matchedKey;
        } else {
          const grp = memberGroupMap[cleanName];
          if (grp && grp > 0) {
            statsByMember[cleanName] = {
              name: cleanName,
              group: grp,
              monthBv: 0,
              quarterBv: 0,
              quarterSponsor: 0,
              rawMonthBv: 0,
              rawQuarterBv: 0,
              rawQuarterSponsor: 0
            };
          } else {
            continue; // 排除第 0 組或非名冊人員
          }
        }
      }

      // 提取該週 BV
      const bvVal = parseValue(bvColIdx >= 0 ? data[i][bvColIdx] : data[i][2]);

      // 提取該週招募推薦數（兼容：D 欄「推薦店主」與任何包含「推薦」或「招募」的欄位）
      let sponsorVal = 0;
      recruitColIndices.forEach(col => {
        const v = parseValue(data[i][col]);
        if (v > sponsorVal) sponsorVal = v;
      });
      if (recruitColIndices.length === 0) {
        sponsorVal = Math.max(parseValue(data[i][3]), parseValue(data[i][14]), data[i].length > 15 ? parseValue(data[i][15]) : 0);
      }

      // 1. 本季累計 (2026.Q4 全季所有週別直接加總)
      statsByMember[cleanName].quarterBv += bvVal;
      statsByMember[cleanName].quarterSponsor += sponsorVal;

      // 2. 本月累計判定 (美安制度：該週結算日或起始日落在當月，即屬於當月週次)
      const rawEndDate = endColIdx >= 0 ? data[i][endColIdx] : null;
      const rawStartDate = startColIdx >= 0 ? data[i][startColIdx] : null;

      let endMonthKey = '';
      if (rawEndDate instanceof Date) {
        endMonthKey = Utilities.formatDate(rawEndDate, timeZone, 'yyyy-MM');
      } else if (rawEndDate) {
        endMonthKey = String(rawEndDate).trim().substring(0, 7);
      }

      let startMonthKey = '';
      if (rawStartDate instanceof Date) {
        startMonthKey = Utilities.formatDate(rawStartDate, timeZone, 'yyyy-MM');
      } else if (rawStartDate) {
        startMonthKey = String(rawStartDate).trim().substring(0, 7);
      }

      // 若週結束日（例如 10/2）或起始日為當月，即納入當月月MUFO計算！
      if (endMonthKey === currentMonthKey || startMonthKey === currentMonthKey) {
        statsByMember[cleanName].monthBv += bvVal;
      }
    }

    // 🌟 全方位雙軌保險：比對 Raw_Daily_Log 整季與當月打卡真實數據（BV 與 推薦店主數）
    // 徹底防止 2026.Q4 試算表公式未連動、延遲或單格格式問題！
    try {
      const q4Weeks = this.getQ4WeeksList(d.getFullYear());
      const q4Start = q4Weeks[0].startStr;
      const q4End = q4Weeks[q4Weeks.length - 1].endStr;

      // 1. 全季 Raw_Daily_Log 比對 (針對季 BV 與 招募推薦數)
      const rawQuarterLogs = this.getLogsInRange(q4Start, q4End);
      rawQuarterLogs.forEach(l => {
        const cName = String(l.name || '').trim();
        const matchedKey = Object.keys(statsByMember).find(k => k === cName || cName.includes(k) || k.includes(cName));
        const target = matchedKey ? statsByMember[matchedKey] : statsByMember[cName];
        if (target) {
          target.rawQuarterBv = (target.rawQuarterBv || 0) + parseValue(l.bv);
          target.rawQuarterSponsor = (target.rawQuarterSponsor || 0) + parseValue(l.sponsor);
        }
      });

      // 2. 當月 Raw_Daily_Log 比對 (針對月 BV)
      const rawMonthLogs = this.getLogsInRange(`${currentMonthKey}-01`, `${currentMonthKey}-31`);
      rawMonthLogs.forEach(l => {
        const cName = String(l.name || '').trim();
        const matchedKey = Object.keys(statsByMember).find(k => k === cName || cName.includes(k) || k.includes(cName));
        const target = matchedKey ? statsByMember[matchedKey] : statsByMember[cName];
        if (target) {
          target.rawMonthBv = (target.rawMonthBv || 0) + parseValue(l.bv);
        }
      });

      // 3. 比對取大值，保證 2026.Q4 公式延遲或格式問題絕不漏抓！
      Object.keys(statsByMember).forEach(name => {
        const m = statsByMember[name];
        if (m.rawQuarterBv && m.rawQuarterBv > m.quarterBv) {
          m.quarterBv = m.rawQuarterBv;
        }
        if (m.rawQuarterSponsor && m.rawQuarterSponsor > m.quarterSponsor) {
          Logger.log(`[getMufoStatsFromQ4Sheet] 提示: 夥伴 ${name} 之 Raw_Daily_Log 招募推薦數 (${m.rawQuarterSponsor}) 高於 2026.Q4 (${m.quarterSponsor})，自動補齊以保證達標 MUFO！`);
          m.quarterSponsor = m.rawQuarterSponsor;
        }
        if (m.rawMonthBv && m.rawMonthBv > m.monthBv) {
          m.monthBv = m.rawMonthBv;
        }
      });
    } catch (e) {
      Logger.log(`[getMufoStatsFromQ4Sheet] 雙軌比對提示: ${e.toString()}`);
    }

    const memberList = Object.values(statsByMember);

    // 1. 完成「月MUFO」：本月已經達成 500BV 以上（每個月重新計算）
    const monthMufo = memberList
      .filter(m => m.monthBv >= 500)
      .sort((a, b) => b.monthBv - a.monthBv)
      .map(m => ({ name: m.name, group: m.group, bv: m.monthBv }));

    // 2. 完成「MUFO」：本季已經達成 1500BV 以上和 2 位招募
    const mufo = memberList
      .filter(m => m.quarterBv >= 1500 && m.quarterSponsor >= 2)
      .sort((a, b) => b.quarterBv - a.quarterBv)
      .map(m => ({ name: m.name, group: m.group, bv: m.quarterBv, sponsor: m.quarterSponsor }));

    const mufoNameSet = new Set(mufo.map(m => m.name));

    // 3. 完成「MUFO(BV)」：本季已經達成 1500BV 以上
    const mufoBv = memberList
      .filter(m => m.quarterBv >= 1500)
      .sort((a, b) => b.quarterBv - a.quarterBv)
      .map(m => ({
        name: m.name,
        group: m.group,
        bv: m.quarterBv,
        sponsor: m.quarterSponsor,
        isFullMufo: mufoNameSet.has(m.name)
      }));

    return {
      monthMufo: monthMufo,
      mufoBv: mufoBv,
      mufo: mufo,
      memberStats: statsByMember
    };
  }
};

