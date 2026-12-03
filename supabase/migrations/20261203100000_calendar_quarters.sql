-- 季度改為「日曆季度」（Q1 = 1/1～3/31 …），由打卡日期自動決定用哪一季名冊；不再有「目前季度」開關。
-- 名冊沒建立的季度不能打卡。週戰報仍是週六～週五，但在季度邊界切開。

drop function public.set_current_quarter(bigint);
drop function public.create_quarter(text, date, date, bigint);
drop function public.save_quarter_roster(bigint, jsonb);
drop index public.quarters_one_current;
alter table public.quarters drop column is_current;

-- 拿掉美安週（週六開始、週五結束、整週數）的檢查
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.quarters'::regclass and contype = 'c' loop
    execute format('alter table public.quarters drop constraint %I', c.conname);
  end loop;
end $$;

-- 既有季度依名稱（yyyy.Qn）改成日曆起訖日，例如 2026.Q4 → 2026-10-01～2026-12-31
update public.quarters
set start_date = make_date(left(name, 4)::int, (right(name, 1)::int - 1) * 3 + 1, 1),
    end_date   = (make_date(left(name, 4)::int, (right(name, 1)::int - 1) * 3 + 1, 1) + interval '3 months' - interval '1 day')::date;

alter table public.quarters
  add constraint quarters_calendar check (
    name = to_char(start_date, 'YYYY') || '.Q' || extract(quarter from start_date)
    and start_date = date_trunc('quarter', start_date)::date
    and end_date = (start_date + interval '3 months' - interval '1 day')::date
  );

/* ---------- 整份覆寫某季名冊（季度不存在就建立）：p_quarter = 'yyyy.Qn'，p_roster = [{name, group_no, role}] ---------- */
create function public.save_quarter_roster(p_quarter text, p_roster jsonb) returns bigint
language plpgsql as $$
declare
  v_start date;
  v_id bigint;
begin
  if p_quarter !~ '^\d{4}\.Q[1-4]$' then
    raise exception '季度名稱格式錯誤：%', p_quarter;
  end if;
  v_start := make_date(left(p_quarter, 4)::int, (right(p_quarter, 1)::int - 1) * 3 + 1, 1);
  insert into public.quarters (name, start_date, end_date)
  values (p_quarter, v_start, (v_start + interval '3 months' - interval '1 day')::date)
  on conflict (name) do nothing;
  select id into v_id from public.quarters where name = p_quarter;

  insert into public.members (name)
  select distinct btrim(r->>'name') from jsonb_array_elements(p_roster) r
  on conflict (name) do nothing;

  delete from public.quarter_members where quarter_id = v_id;
  insert into public.quarter_members (quarter_id, member_id, group_no, role)
  select v_id, m.id, (r->>'group_no')::smallint, coalesce(nullif(btrim(r->>'role'), ''), '組員')
  from jsonb_array_elements(p_roster) r
  join public.members m on m.name = btrim(r->>'name');   -- 名冊內姓名重複會撞主鍵，整筆失敗不會存一半
  return v_id;
end $$;

revoke execute on function public.save_quarter_roster(text, jsonb) from public, anon, authenticated;
grant execute on function public.save_quarter_roster(text, jsonb) to service_role;
