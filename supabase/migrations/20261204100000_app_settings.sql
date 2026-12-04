-- 全站系統設定表（key-value），目前用於儲存可自訂的系統／戰隊名稱（team_name）
create table public.app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value)
values ('team_name', 'Power Team')
on conflict (key) do nothing;

-- 開 RLS 且不建 policy：僅 Edge Function（service role）可存取
alter table public.app_settings enable row level security;
