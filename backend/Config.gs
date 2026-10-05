/**
 * Power Team Helper - 核心組態管理 (試算表動態同步版)
 * 
 * 💡 所有設定值皆由 Google 試算表「System_Config」工作表動態讀取，
 * 夥伴與管理者可直接在試算表中修改 Token、Group ID、時間規則，無需修改程式碼！
 */

// 預設與後備組態（當試算表尚未初始化或讀取異常時使用）
const _DEFAULT_CONFIG = {
  LINE: {
    CHANNEL_ACCESS_TOKEN: 'YOUR_LINE_CHANNEL_ACCESS_TOKEN',
    LIFF_ID: '2011770495-NCS3BRFa',
    MAIN_GROUP_ID: 'YOUR_MAIN_GROUP_ID',
    GROUP_IDS: {
      1: 'YOUR_GROUP_1_ID',
      2: 'YOUR_GROUP_2_ID',
      3: 'YOUR_GROUP_3_ID'
    }
  },
  GEMINI: {
    API_KEY: 'YOUR_GEMINI_API_KEY',
    MODEL: 'gemini-2.5-flash',
    TEMPERATURE: 0.7
  },
  SHEETS: {
    MEMBERS: 'Member_Config',
    DAILY_LOG: 'Raw_Daily_Log',
    WEEKLY_Q4: '2026.Q4'
  },
  RULES: {
    MORNING_BROADCAST_HOUR: 7,
    DEADLINE_HOUR: 23,
    REMINDER_HOUR: 22,
    WEEKLY_REPORT_HOUR: 10,
    SETTLEMENT_DAY: 6,
    SETTLEMENT_HOUR: 11
  }
};

// 試算表範本預設列資料
const DEFAULT_CONFIG_ROWS = [
  ['LINE 設定', 'LINE_CHANNEL_ACCESS_TOKEN', 'YOUR_LINE_CHANNEL_ACCESS_TOKEN', 'LINE Messaging API 長效存取憑證 (Channel Access Token)'],
  ['LINE 設定', 'LINE_LIFF_ID', '2011770495-NCS3BRFa', 'LINE Developers LIFF ID (例如 2011770495-NCS3BRFa)'],
  ['LINE 設定', 'LINE_MAIN_GROUP_ID', 'YOUR_MAIN_GROUP_ID', '30人戰隊大群組 Group ID (可在群組輸入 /id 獲取)'],
  ['LINE 設定', 'LINE_GROUP_1_ID', 'YOUR_GROUP_1_ID', '第 1 小組群組 Group ID (可在群組輸入 /id 獲取)'],
  ['LINE 設定', 'LINE_GROUP_2_ID', 'YOUR_GROUP_2_ID', '第 2 小組群組 Group ID (可在群組輸入 /id 獲取)'],
  ['LINE 設定', 'LINE_GROUP_3_ID', 'YOUR_GROUP_3_ID', '第 3 小組群組 Group ID (可在群組輸入 /id 獲取)'],
  ['Gemini AI', 'GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY', 'Google AI Studio 取得的 Gemini API 金鑰'],
  ['Gemini AI', 'GEMINI_MODEL', 'gemini-2.5-flash', 'Gemini 模型版本 (如 gemini-2.5-flash)'],
  ['Gemini AI', 'GEMINI_TEMPERATURE', '0.7', 'AI 回覆創意發散度 (0.0 ~ 1.0)'],
  ['工作表名稱', 'SHEET_MEMBERS', 'Member_Config', '成員名冊與身分綁定工作表名稱'],
  ['工作表名稱', 'SHEET_DAILY_LOG', 'Raw_Daily_Log', '每日打卡流水帳工作表名稱'],
  ['工作表名稱', 'SHEET_WEEKLY_Q4', '2026.Q4', '每週 MUFO 總表名稱'],
  ['營運規則', 'DEADLINE_HOUR', '23', '每日打卡截止時間 (23 代表 23:00，之後提交視為補打卡)'],
  ['營運規則', 'REMINDER_HOUR', '22', '每日催繳提醒時間 (22 代表 22:00 推播倒數提醒)'],
  ['營運規則', 'MORNING_BROADCAST_HOUR', '7', '每日早晨 07:00「心中有渴望」激勵推播時間'],
  ['營運規則', 'WEEKLY_REPORT_HOUR', '10', '每週六 10:00 週戰報大群推播時間'],
  ['營運規則', 'SETTLEMENT_DAY', '6', '每週結算日 (0 代表週日，6 代表週六)'],
  ['營運規則', 'SETTLEMENT_HOUR', '11', '每週六 11:00 結算時間']
];

// 執行快取
let _configCache = null;

/**
 * 確保試算表中有 System_Config 工作表，若無則自動建立並寫入完整說明範本
 */
function _ensureSystemConfigSheet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return null;

    let sheet = ss.getSheetByName('System_Config') || ss.getSheetByName('Config') || ss.getSheetByName('系統設定');
    if (!sheet) {
      sheet = ss.insertSheet('System_Config');
    }

    const headers = ['設定類別', '設定項目 (Key)', '設定值 (Value)', '說明備註'];
    const data = sheet.getDataRange().getValues();

    if (data.length <= 1 || !data[0][0]) {
      // 尚未初始化：建立表頭與資料列
      sheet.clear();
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length)
        .setBackground('#1E293B')
        .setFontColor('#FFFFFF')
        .setFontWeight('bold')
        .setHorizontalAlignment('center');

      sheet.getRange(2, 1, DEFAULT_CONFIG_ROWS.length, headers.length).setValues(DEFAULT_CONFIG_ROWS);

      // 美化樣式與凍結表頭
      sheet.setColumnWidth(1, 120); // 類別
      sheet.setColumnWidth(2, 240); // Key
      sheet.setColumnWidth(3, 320); // Value
      sheet.setColumnWidth(4, 380); // Description
      sheet.setFrozenRows(1);
    } else {
      // 已存在：檢查是否有缺少的設定項目，自動補在下方
      const existingKeys = new Set();
      for (let i = 1; i < data.length; i++) {
        if (data[i][1]) existingKeys.add(String(data[i][1]).trim());
      }
      const missingRows = DEFAULT_CONFIG_ROWS.filter(row => !existingKeys.has(row[1]));
      if (missingRows.length > 0) {
        const lastRow = sheet.getLastRow();
        sheet.getRange(lastRow + 1, 1, missingRows.length, headers.length).setValues(missingRows);
      }
    }
    return sheet;
  } catch (e) {
    Logger.log('[_ensureSystemConfigSheet Exception] ' + e.toString());
    return null;
  }
}

/**
 * 從試算表載入最新組態設定
 */
function _loadConfigFromSheet(forceReload) {
  if (_configCache && !forceReload) {
    return _configCache;
  }

  // 以深拷貝建立基礎物件
  const cfg = JSON.parse(JSON.stringify(_DEFAULT_CONFIG));

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      _configCache = cfg;
      return cfg;
    }

    let sheet = ss.getSheetByName('System_Config') || ss.getSheetByName('Config') || ss.getSheetByName('系統設定');
    if (!sheet) {
      sheet = _ensureSystemConfigSheet();
    }

    if (sheet) {
      const data = sheet.getDataRange().getValues();
      const map = {};

      for (let i = 1; i < data.length; i++) {
        const key = String(data[i][1] || '').trim();
        let val = data[i][2];
        if (key && val !== undefined && val !== null && val !== '') {
          map[key] = val;
        }
      }

      // 1. LINE 設定
      if (map['LINE_CHANNEL_ACCESS_TOKEN']) cfg.LINE.CHANNEL_ACCESS_TOKEN = String(map['LINE_CHANNEL_ACCESS_TOKEN']).trim();
      if (map['LINE_LIFF_ID']) cfg.LINE.LIFF_ID = String(map['LINE_LIFF_ID']).trim();
      if (map['LINE_MAIN_GROUP_ID']) cfg.LINE.MAIN_GROUP_ID = String(map['LINE_MAIN_GROUP_ID']).trim();
      if (map['LINE_GROUP_1_ID']) cfg.LINE.GROUP_IDS[1] = String(map['LINE_GROUP_1_ID']).trim();
      if (map['LINE_GROUP_2_ID']) cfg.LINE.GROUP_IDS[2] = String(map['LINE_GROUP_2_ID']).trim();
      if (map['LINE_GROUP_3_ID']) cfg.LINE.GROUP_IDS[3] = String(map['LINE_GROUP_3_ID']).trim();

      // 支援額外動態小組 (如 LINE_GROUP_4_ID)
      Object.keys(map).forEach(k => {
        const m = k.match(/^LINE_GROUP_(\d+)_ID$/);
        if (m) {
          const gNum = parseInt(m[1], 10);
          cfg.LINE.GROUP_IDS[gNum] = String(map[k]).trim();
        }
      });

      // 2. Gemini AI 設定
      if (map['GEMINI_API_KEY']) cfg.GEMINI.API_KEY = String(map['GEMINI_API_KEY']).trim();
      if (map['GEMINI_MODEL']) cfg.GEMINI.MODEL = String(map['GEMINI_MODEL']).trim();
      if (map['GEMINI_TEMPERATURE'] !== undefined) cfg.GEMINI.TEMPERATURE = parseFloat(map['GEMINI_TEMPERATURE']) || 0.7;

      // 3. 工作表名稱
      if (map['SHEET_MEMBERS']) cfg.SHEETS.MEMBERS = String(map['SHEET_MEMBERS']).trim();
      if (map['SHEET_DAILY_LOG']) cfg.SHEETS.DAILY_LOG = String(map['SHEET_DAILY_LOG']).trim();
      if (map['SHEET_WEEKLY_Q4']) cfg.SHEETS.WEEKLY_Q4 = String(map['SHEET_WEEKLY_Q4']).trim();

      // 4. 營運與排程規則時間 (整數)
      if (map['DEADLINE_HOUR'] !== undefined) cfg.RULES.DEADLINE_HOUR = parseInt(map['DEADLINE_HOUR'], 10) || 23;
      if (map['REMINDER_HOUR'] !== undefined) cfg.RULES.REMINDER_HOUR = parseInt(map['REMINDER_HOUR'], 10) || 22;
      if (map['MORNING_BROADCAST_HOUR'] !== undefined) cfg.RULES.MORNING_BROADCAST_HOUR = parseInt(map['MORNING_BROADCAST_HOUR'], 10) || 7;
      if (map['WEEKLY_REPORT_HOUR'] !== undefined) cfg.RULES.WEEKLY_REPORT_HOUR = parseInt(map['WEEKLY_REPORT_HOUR'], 10) || 10;
      if (map['SETTLEMENT_DAY'] !== undefined) cfg.RULES.SETTLEMENT_DAY = parseInt(map['SETTLEMENT_DAY'], 10) || 6;
      if (map['SETTLEMENT_HOUR'] !== undefined) cfg.RULES.SETTLEMENT_HOUR = parseInt(map['SETTLEMENT_HOUR'], 10) || 11;
    }
  } catch (err) {
    Logger.log('[Config] 讀取 System_Config 發生異常，使用後備值: ' + err.toString());
  }

  _configCache = cfg;
  return cfg;
}

/**
 * 取得當前設定物件
 */
function _getConfig() {
  return _configCache || _loadConfigFromSheet(false);
}

/**
 * 全域 CONFIG 物件
 * 保持與原本的存取語法 100% 相容：CONFIG.LINE, CONFIG.GEMINI, CONFIG.SHEETS, CONFIG.RULES
 */
const CONFIG = {
  get LINE() {
    return _getConfig().LINE;
  },
  get GEMINI() {
    return _getConfig().GEMINI;
  },
  get SHEETS() {
    return _getConfig().SHEETS;
  },
  get RULES() {
    return _getConfig().RULES;
  },
  // 手動強制重新從試算表讀取
  reload: function() {
    return _loadConfigFromSheet(true);
  },
  // 取得完整組態快照
  getAll: function() {
    return _getConfig();
  },
  // 一鍵建立或修復試算表設定頁
  initSheet: function() {
    return _ensureSystemConfigSheet();
  }
};

/**
 * 🛠️ 供 GAS 編輯器直接執行的一鍵初始化函式
 */
function initSystemConfigSheet() {
  const sheet = _ensureSystemConfigSheet();
  Logger.log('✅ System_Config 設定工作表已建立/更新完成！請開啟試算表查看。');
  return sheet;
}

/**
 * 🛠️ 供 GAS 編輯器直接執行的測試讀取函式
 */
function testLoadConfig() {
  const loaded = CONFIG.reload();
  Logger.log('=== 試算表最新組態讀取結果 ===');
  Logger.log(JSON.stringify(loaded, null, 2));
  return loaded;
}
