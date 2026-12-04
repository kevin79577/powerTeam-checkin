/**
 * config.js
 * 設定全部來自 Supabase Secrets（環境變數），不再有 system_config 資料表。
 *   LINE_CHANNEL_ACCESS_TOKEN（必填）、LINE_CHANNEL_SECRET（必填，驗證 Webhook）
 *   LIFF_ID、DEADLINE_HOUR（選填，有預設值）
 */
export const CONFIG = {
  APP: { TEAM_NAME: 'Power Team' },
  LINE: { CHANNEL_ACCESS_TOKEN: '', CHANNEL_SECRET: '', LIFF_ID: '2011770495-NCS3BRFa' },
  RULES: { DEADLINE_HOUR: 23 }
};

export function loadConfig(env) {
  CONFIG.LINE.CHANNEL_ACCESS_TOKEN = env.LINE_CHANNEL_ACCESS_TOKEN || '';
  CONFIG.LINE.CHANNEL_SECRET = env.LINE_CHANNEL_SECRET || '';
  if (env.LIFF_ID) CONFIG.LINE.LIFF_ID = env.LIFF_ID;
  if (env.DEADLINE_HOUR) CONFIG.RULES.DEADLINE_HOUR = parseInt(env.DEADLINE_HOUR, 10) || 23;
  return CONFIG;
}
