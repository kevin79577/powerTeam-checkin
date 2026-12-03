# 從 GAS + Google 試算表 移植到 GitHub Pages + Supabase

```
┌──────────────────────┐   fetch    ┌─────────────────────────────┐
│ GitHub Pages         │ ─────────▶ │ Supabase Edge Function: api │
│ index.html（LIFF）   │            │  ├─ LIFF API（含歷史紀錄）  │
│ admin.html（後台）   │            │  ├─ 後台 API（管理密碼）    │
└──────────────────────┘            │  └─ LINE Webhook（驗簽章）  │
┌──────────────────────┐  webhook   │                             │
│ LINE 群組 / 官方帳號 │ ─────────▶ │                             │
└──────────────────────┘            └──────────────┬──────────────┘
                                                   ▼
                          ┌───────────────────────────────────────────┐
                          │ Postgres                                  │
                          │ quarters ◀── quarter_members ──▶ members  │
                          │                                  ▲        │
                          │                     daily_checkins        │
                          └───────────────────────────────────────────┘
```

> 沒有任何排程，也不使用 Gemini。機器人只在有人點選單或輸入指令時回覆（reply），不耗推播額度。

## 對照表

| 原本（GAS） | 現在（Supabase） |
|---|---|
| `Member_Config` 工作表 | `members`（身分＋LINE 綁定）＋ `quarter_members`（每季組別／角色） |
| `Raw_Daily_Log` 工作表 | `daily_checkins` 資料表 |
| `System_Config` 工作表 | Supabase Secrets（只剩 LINE Token、Channel Secret，LIFF ID／截止時間選填） |
| `2026.Q4` 工作表 | `quarters` 只存季度起訖；數字由打卡紀錄即時計算 |
| `Code.gs` doGet / doPost | `supabase/functions/api/index.js` |
| `SheetService.gs` | `supabase/functions/api/db.js` |
| `LineService.gs` | `supabase/functions/api/line.js`（Flex 樣板原封不動） |
| `Config.gs` | `supabase/functions/api/config.js` |
| `GeminiService.gs`、`Triggers.gs` | 移除 |

## 資料表設計

| 資料表 | 一列代表 | 重點 |
|---|---|---|
| `members` | 一位夥伴（跨季沿用） | `name` 唯一；`line_uid` 唯一（一個 LINE 帳號只能綁一人）；**綁定跟著人走，換季不用重綁** |
| `quarters` | 一個季度（已建立名冊的季度） | 日曆季度（`2027.Q1` = 1/1～3/31），名稱與起訖日由資料庫檢查一致；打卡日期落在哪一季就用哪一季名冊 |
| `quarter_members` | 某人在某季的組別與角色 | 不在目前季度名冊 = 離隊（不能綁定／打卡，歷史保留）；`group_no = 0` 是預備名額 |
| `daily_checkins` | 一位夥伴某一天的打卡 | 用 `member_id` 關聯成員；`unique(member_id, checkin_date)` → 同日重送就覆蓋 |

跟試算表比起來的改善：

- **換季、換組不影響歷史**：打卡紀錄只存 `member_id`；組別記在每季名冊，舊季戰報仍用舊季的分組。
- **型別有保護**：次數欄位只收 0 以上的整數，三個勾選題是 `boolean`，BV／現金獲利是 `numeric(12,2)`。
- **歷史不會誤刪**：有打卡紀錄的成員不能直接刪除；離隊只是不放進新一季名冊。
- **欄位依功能分組**：早晚心中有渴望／拓展人脈／關係經營／會面／業績，每欄都有註解。

---

## 步驟 1：建立 Supabase 專案

1. 到 https://supabase.com 建立專案，Region 選 **Northeast Asia (Tokyo)** 或 **Southeast Asia (Singapore)**。
2. 記下 **Project Ref**（網址 `https://<ref>.supabase.co` 的 `<ref>`）。

## 步驟 2：建立資料表

- Dashboard → **SQL Editor** → 貼上 `supabase/migrations/20261203000000_init.sql` 全部內容 → Run。

## 步驟 3：搬資料

1. 開 Google 試算表，**分別**切到下列工作表，`檔案 → 下載 → 逗號分隔值 (.csv)`（一次只會下載目前那一頁）：
   - `Member_Config`
   - `Raw_Daily_Log`
2. 把 CSV 放到專案資料夾，執行：
   ```powershell
   node scripts/sheets-to-sql.mjs Member_Config.csv Raw_Daily_Log.csv
   ```
   - 會產生 `seed.sql`，並印出匯入筆數、重複筆數等提示。
   - 試算表的名冊會成為 **`2026.Q4`（2026-10-01 ～ 2026-12-31）** 的名冊。
   - 打卡紀錄裡有、名冊卻沒有的姓名（例如已離隊），只建立身分、不放進名冊，資料不會遺失。
   - 次數欄位如果有小數或負數，腳本會停下來並指出第幾列，請回試算表修正後再跑。
   - `seed.sql` 與 `*.csv` 含個資，已列入 `.gitignore`。
3. 把 `seed.sql` 內容貼到 SQL Editor 執行（重跑安全，已存在的資料會略過）。
4. 核對筆數：
   ```sql
   select count(*) from members;
   select count(*) from quarter_members;
   select count(*) from daily_checkins;
   select name, start_date, end_date from quarters;
   ```

## 步驟 4：設定機密並部署後端

```powershell
npx supabase login
npx supabase link --project-ref <ref>
npx supabase secrets set LINE_CHANNEL_ACCESS_TOKEN=<token> LINE_CHANNEL_SECRET=<secret> ADMIN_PASSWORD=<後台密碼，請用夠長的亂碼>
npx supabase functions deploy api --use-api
```

- **ADMIN_PASSWORD**：後台 `admin.html` 的登入密碼；沒設定時後台整個停用。
- **LINE_CHANNEL_SECRET**：LINE Developers → Messaging API Channel → Basic settings → Channel secret（用來驗證 Webhook 確實來自 LINE）。
- 選填：`LIFF_ID`（預設 `2011770495-NCS3BRFa`）、`DEADLINE_HOUR`（預設 `23`，超過這個時間送出算補打卡）。
- **不驗 JWT、入口是 `index.js`** 已寫在 `supabase/config.jsonc` 的 `functions.api`：LINE 和前端都不會帶 Supabase JWT，少了這段會全部 401；CLI 預設入口是 `index.ts`，少了會部署失敗。
- `--use-api` 讓部署不需要 Docker。

快速驗證：
```powershell
curl "https://<ref>.supabase.co/functions/v1/api?action=getInitialData"
```
應回傳 `{"success":true, ... "memberList":[...]}`。

## 步驟 5：前端上 GitHub Pages

1. 把 `index.html`、`admin.html` 裡的 `YOUR_PROJECT_REF` 換成你的 ref（`frontend/index.html` 是同一份副本，一起換）。
2. commit + push。
3. GitHub repo → Settings → Pages → Source 選 `Deploy from a branch`、`main` / `/ (root)`。
4. 網址會是 `https://kevin79577.github.io/powerTeam-checkin/`，後台是 `https://kevin79577.github.io/powerTeam-checkin/admin.html`。

## 步驟 6：LINE Developers 切換

| 位置 | 改成 |
|---|---|
| LIFF → Endpoint URL | `https://kevin79577.github.io/powerTeam-checkin/` |
| Messaging API → Webhook URL | `https://<ref>.supabase.co/functions/v1/api`，按 **Verify**，開啟 **Use webhook** |

> LIFF 網址 `https://liff.line.me/<LIFF_ID>` 不變，群組裡舊的連結和 Rich Menu 都照常可用。

## 步驟 7：停掉舊排程

- 到 GAS 編輯器執行 **`clearAllTriggers`**，否則每天早上 07:00 舊的 GAS 還會推播。

## 步驟 8：上線驗證清單

- [ ] LIFF 開啟 → 名冊下拉有資料、已綁定者直接進打卡頁
- [ ] 打卡送出 → `daily_checkins` 多一筆，重送同一天會覆蓋
- [ ] 切換日期 → 自動帶出該日紀錄
- [ ] 「本週行動總結」按鈕 → 顯示整理好的文字總結
- [ ] 團隊戰報：週 / 月 / 季切換數字合理，與舊試算表 `2026.Q4` 對得上，季度按鈕顯示「2026.Q4」
- [ ] 戰報頁「📜 歷史打卡紀錄」→ 由新到舊、可篩選夥伴、可載入更多
- [ ] 後台 `admin.html` 用管理密碼登入，看得到 2026.Q4 名冊與綁定狀態
- [ ] 群組輸入 `/id`、`/打卡`、`/週覆盤`、`/額度` 都有回應
- [ ] 選單按鈕：今日打卡卡片、本週打卡卡片、提醒打卡、目標宣言、週覆盤（含 MUFO 榮譽榜）

---

## 🔄 換季 SOP（後台 admin.html）

季度依**日曆**自動切換：打卡日期落在哪一季，就用那一季的名冊（例如 2027/1/1 起用 `2027.Q1`）。**名冊沒建立的季度不能打卡**，所以要在新季開始前建好。週戰報仍是週六～週五，但在季度邊界切開（例如 `12/26～12/31` 算 Q4 最後一週、`1/1～1/1` 是 Q1 第一週）。

```
選「下一季（尚未建立）」→ 複製上一季名冊 → 調整組別／組員 → 儲存名冊
```

1. **季度名冊**分頁，季度選單選「下一季｜尚未建立」，按「📋 複製 上一季 的名冊」：組別、角色、**LINE 綁定**都沿用。
2. **調整名冊**（舊季照常打卡，不受影響）：
   - **新增組別**：按「＋ 新增組別」，再用該組底下的輸入框加入組員與角色（可選既有夥伴，或輸入新名字）。
   - **換組**：組員那一列的「轉移…」選單，選要去的組別。
   - **離隊**：按組員後面的紅色 **✕**。歷史紀錄和 LINE 綁定保留，之後可再加回來。
   - **預備名額**（第 0 組）不列入統計。
3. 按 **💾 儲存名冊**，這一季就建立了，日期一到自動生效。

> 季中也可以用同一個畫面調整本季名冊（例如季中加入新人）。

### 🪪 人員管理（解除／綁定 LINE）

- **人員管理**分頁列出所有夥伴（含已離隊），可以 **解除綁定**（換手機／換 LINE 帳號時用），立即生效、打卡紀錄保留。
- **綁定**：輸入對方的 LINE UID（請對方傳 `/id` 取得）。一般情況讓夥伴自己打開打卡頁選名字綁定即可。

## ⚠️ 切換時機與回滾

- **資料凍結**：從「下載 CSV」到「LINE 端切換完成」之間的打卡會留在舊試算表。挑大家還沒打卡的時段一次做完；漏掉的重跑步驟 3 即可（重複的資料會自動略過）。
- **回滾**：GAS 與試算表先不要刪。出問題時把 LIFF Endpoint 與 Webhook URL 改回 GAS 網址即可。

## 與原版的功能差異

| 項目 | 現況 |
|---|---|
| 每日 07:00 晨間推播、22:00 催繳、週六結算 | 全部取消（「目標宣言」卡片仍可從選單按鈕叫出） |
| 本週行動總結 | 不再用 Gemini，改成依同一份模板直接填數字，少了 AI 寫的「下週行動重點」 |
| Rich Menu 建立函式、`test*` 函式 | 未移植（選單已存在 LINE 端） |
| `2026.Q4` 試算表 | 由程式即時計算；**若曾在 Q4 表手動改過數字**，那些修改不會帶過來 |
| 季度 | 不再寫死 2026.Q4，改由後台建立；戰報頁季度按鈕顯示目前季度名稱 |

## 開發

```powershell
node --test supabase/functions/api/api.test.mjs scripts/sheets-to-sql.test.mjs
```
