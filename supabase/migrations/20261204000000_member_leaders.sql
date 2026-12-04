-- 夥伴與 Leader 的固定多對多關聯（跨季、跨組永久有效）
-- 一個夥伴可以設定多位 Leader；Leader 必為 members 表中的已註冊人員，且不可為自己。
create table public.member_leaders (
  member_id  bigint not null references public.members (id) on delete cascade,
  leader_id  bigint not null references public.members (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (member_id, leader_id),
  check (member_id <> leader_id)
);

-- 方便查詢「某位 Leader 名下的所有夥伴」與判斷某人是否為 Leader
create index member_leaders_leader_idx on public.member_leaders (leader_id);

-- 開 RLS 且不建 policy：僅 Edge Function（service role）可存取
alter table public.member_leaders enable row level security;
