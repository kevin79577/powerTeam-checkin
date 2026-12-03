-- Power Team Helper 資料庫結構（依功能設計）
--
--   members          夥伴身分 + LINE 綁定（跨季沿用，換季不用重新綁定）
--   quarters         季度（起訖日、目前啟用哪一季）
--   quarter_members  每季名冊：誰在這一季、在哪一組、什麼角色（原 Member_Config 的小組/角色）
--   daily_checkins   每日行動打卡，一人一天一筆（原 Raw_Daily_Log）
--
-- 不再需要的：
--   System_Config → 只剩 LIFF ID 與截止時間，改放 Supabase Secrets
--   2026.Q4       → 原本就是對打卡紀錄做 SUMIFS，改由程式即時計算

-- 次數類欄位共用：非負整數、預設 0
create domain public.count_int as integer not null default 0 check (value >= 0);

/* ---------- 夥伴身分 ---------- */
create table public.members (
  id         bigint generated always as identity primary key,
  name       text not null unique check (btrim(name) <> ''),
  line_uid   text unique,                                        -- 綁定前為 null；一個 LINE 帳號只能綁一人
  bound_at   timestamptz,
  created_at timestamptz not null default now()
);

/* ---------- 季度 ---------- */
create table public.quarters (
  id         bigint generated always as identity primary key,
  name       text not null unique check (btrim(name) <> ''),   -- 例如 2026.Q4
  start_date date not null,
  end_date   date not null,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  -- 美安週：週六開始、週五結束，整週數
  check (extract(isodow from start_date) = 6),
  check (extract(isodow from end_date) = 5),
  check (end_date > start_date),
  check ((end_date - start_date + 1) % 7 = 0)
);
-- 同時只能有一季是「目前季度」
create unique index quarters_one_current on public.quarters (is_current) where is_current;

/* ---------- 每季名冊 ---------- */
create table public.quarter_members (
  quarter_id bigint not null references public.quarters (id) on delete cascade,
  member_id  bigint not null references public.members (id) on delete restrict,
  group_no   smallint not null default 1 check (group_no >= 0),  -- 0 = 預備名額，不列入任何統計
  role       text not null default '組員',
  primary key (quarter_id, member_id)
);
-- 不在某季名冊裡 = 該季離隊（歷史打卡紀錄仍保留）

/* ---------- 切換目前季度（一次完成，避免中途沒有目前季度） ---------- */
create function public.set_current_quarter(p_quarter_id bigint) returns void
language plpgsql as $$
begin
  if not exists (select 1 from public.quarters where id = p_quarter_id) then
    raise exception '找不到季度 %', p_quarter_id;
  end if;
  update public.quarters set is_current = false where is_current and id <> p_quarter_id;
  update public.quarters set is_current = true where id = p_quarter_id;
end $$;
/* ---------- 建立新季度，可選擇沿用某一季的名冊（LINE 綁定在 members 上，自動沿用） ---------- */
create function public.create_quarter(p_name text, p_start date, p_end date, p_copy_from bigint) returns bigint
language plpgsql as $$
declare v_id bigint;
begin
  if exists (select 1 from public.quarters where p_start <= end_date and p_end >= start_date) then
    raise exception '日期與既有季度重疊';
  end if;
  insert into public.quarters (name, start_date, end_date) values (btrim(p_name), p_start, p_end) returning id into v_id;
  if p_copy_from is not null then
    insert into public.quarter_members (quarter_id, member_id, group_no, role)
    select v_id, member_id, group_no, role from public.quarter_members where quarter_id = p_copy_from;
  end if;
  return v_id;
end $$;

/* ---------- 整份覆寫某季名冊：[{name, group_no, role}]，新姓名自動建立成員 ---------- */
create function public.save_quarter_roster(p_quarter_id bigint, p_roster jsonb) returns void
language plpgsql as $$
begin
  if not exists (select 1 from public.quarters where id = p_quarter_id) then
    raise exception '找不到季度 %', p_quarter_id;
  end if;
  insert into public.members (name)
  select distinct btrim(r->>'name') from jsonb_array_elements(p_roster) r
  on conflict (name) do nothing;

  delete from public.quarter_members where quarter_id = p_quarter_id;
  insert into public.quarter_members (quarter_id, member_id, group_no, role)
  select p_quarter_id, m.id, (r->>'group_no')::smallint, coalesce(nullif(btrim(r->>'role'), ''), '組員')
  from jsonb_array_elements(p_roster) r
  join public.members m on m.name = btrim(r->>'name');   -- 名冊內姓名重複會撞主鍵，整筆失敗不會存一半
end $$;

revoke execute on function public.set_current_quarter(bigint) from public, anon, authenticated;
revoke execute on function public.create_quarter(text, date, date, bigint) from public, anon, authenticated;
revoke execute on function public.save_quarter_roster(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.set_current_quarter(bigint) to service_role;
grant execute on function public.create_quarter(text, date, date, bigint) to service_role;
grant execute on function public.save_quarter_roster(bigint, jsonb) to service_role;

/* ---------- 每日打卡 ---------- */
create table public.daily_checkins (
  id           bigint generated always as identity primary key,
  member_id    bigint not null references public.members (id) on delete restrict,  -- 有打卡紀錄的成員不能直接刪，保留歷史
  checkin_date date not null,
  is_late      boolean not null default false,          -- 補打卡（過去日期或超過截止時間）
  submitted_at timestamptz not null default now(),      -- 最後一次送出時間（重送會覆蓋）

  -- 早晚心中有渴望
  read_goal    boolean not null default false,          -- 讀目標聲明
  listen_audio boolean not null default false,          -- 聽錄音檔 15 分

  -- 拓展人脈
  fb_post              boolean not null default false,  -- FB 貼文／限動
  stranger_chat        public.count_int,                -- 陌生留言互動
  new_list_count       public.count_int,                -- 新增名單
  new_list_names       text not null default '',

  -- 關係經營
  trust_building       public.count_int,                -- 培養信任（潛在人選）
  trust_building_names text not null default '',
  follow_up            public.count_int,                -- 跟進（顧客／夥伴）
  follow_up_names      text not null default '',

  -- 會面
  meeting_scheduled    public.count_int,                -- 排定會面
  meeting_first        public.count_int,                -- 一訪
  meeting_first_names  text not null default '',
  meeting_ma           public.count_int,                -- 美安會面
  meeting_ma_names     text not null default '',
  meeting_show         public.count_int,                -- 展示計劃 (SHOW)
  meeting_notes        text not null default '',

  -- 業績
  samples              public.count_int,                -- 送試用包
  bv                   numeric(12, 2) not null default 0,
  tickets              public.count_int,                -- 賣票
  new_customer         public.count_int,
  repeat_customer      public.count_int,
  cash_profit          numeric(12, 2) not null default 0,
  sponsor              public.count_int,                -- 推薦店主（招募）

  unique (member_id, checkin_date)                      -- 同日重送 = 覆蓋；也當作個人查詢的索引
);

-- 戰報依日期區間撈全隊資料；歷史紀錄頁依日期由新到舊
create index daily_checkins_date_idx on public.daily_checkins (checkin_date desc, id desc);

-- 開 RLS 且不建任何 policy：anon key 完全讀寫不到，只有 Edge Function（service role）能存取
alter table public.members         enable row level security;
alter table public.quarters        enable row level security;
alter table public.quarter_members enable row level security;
alter table public.daily_checkins  enable row level security;
