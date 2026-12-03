-- 後台「人員管理」可刪除夥伴：一併從各季名冊移除。
-- 有打卡紀錄的人仍然不能刪（daily_checkins 的外鍵維持 restrict），避免誤刪歷史。
alter table public.quarter_members drop constraint quarter_members_member_id_fkey;
alter table public.quarter_members
  add constraint quarter_members_member_id_fkey foreign key (member_id) references public.members (id) on delete cascade;
