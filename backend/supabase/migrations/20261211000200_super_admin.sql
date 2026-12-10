-- MAO Super Admin (Dec 11, 2026).
--
-- * profiles.is_super_admin: a level on MAO accounts. Only the Super Admin
--   adds, edits, disables or deletes MAO users and Farmers' Association
--   President accounts, changes Settings (office info; Settings → Lists:
--   add, rename, delete) and sees the Activity Log. Regular MAO users (MAO
--   Staff, e.g. encoders) do everything else — including the quick adds
--   (a new sitio/purok or association from the farmer form).
-- * The current main admin account (the oldest active MAO account) becomes
--   the Super Admin.
-- * There is always at least one active Super Admin, and a Super Admin
--   can't remove their own level (nor disable or delete their own account —
--   the Edge Function refuses that already).
-- * set_mao_user_role(user, super): the Super Admin changes a MAO user's
--   level (Super Admin / MAO Staff).
-- * Who did it: farmers.updated_by and distribution_events.updated_by /
--   updated_at (stamped on every change); the Activity Log says "by <name>"
--   for farmer records, distributions, posts and quantity adjustments.

alter table public.profiles add column if not exists is_super_admin boolean not null default false;

update public.profiles set is_super_admin = true
where id = (
  select id from public.profiles
  where role = 'mao_admin' and is_active and deleted_at is null
  order by created_at, id
  limit 1
)
and not exists (select 1 from public.profiles where is_super_admin and role = 'mao_admin' and is_active and deleted_at is null);

create or replace function public.is_super_admin()
returns boolean
language sql
stable security definer
set search_path = public
as $$
  select coalesce((
    select p.is_super_admin from public.profiles p
    where p.id = auth.uid() and p.role = 'mao_admin' and p.is_active and p.deleted_at is null
  ), false)
$$;
revoke execute on function public.is_super_admin() from anon, public;
grant execute on function public.is_super_admin() to authenticated;

-- At least one active Super Admin; nobody removes their own level.
create or replace function public.keep_one_active_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_was boolean;
  v_is boolean := false;
begin
  v_was := old.is_super_admin and old.role = 'mao_admin' and old.is_active and old.deleted_at is null;
  if tg_op = 'UPDATE' then
    v_is := new.is_super_admin and new.role = 'mao_admin' and new.is_active and new.deleted_at is null;
    if old.is_super_admin and not new.is_super_admin and old.id = auth.uid() then
      raise exception 'You can''t remove your own Super Admin level.';
    end if;
  end if;
  if v_was and not v_is and not exists (
    select 1 from public.profiles p
    where p.id <> old.id and p.is_super_admin and p.role = 'mao_admin' and p.is_active and p.deleted_at is null
  ) then
    raise exception 'There must always be at least one active Super Admin.';
  end if;
  return coalesce(new, old);
end;
$function$;
drop trigger if exists keep_one_active_super_admin on public.profiles;
create trigger keep_one_active_super_admin
  before update of is_super_admin, is_active, deleted_at, role or delete on public.profiles
  for each row execute function public.keep_one_active_super_admin();

-- Only a Super Admin changes another MAO user's level.
create or replace function public.set_mao_user_role(p_user uuid, p_super boolean)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text;
  v_cur boolean;
  v_actor text;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can change MAO user accounts.';
  end if;
  if p_user = auth.uid() then
    raise exception 'You can''t change your own level.';
  end if;
  select full_name, is_super_admin into v_name, v_cur from public.profiles
  where id = p_user and role = 'mao_admin' and deleted_at is null;
  if v_name is null and v_cur is null then
    raise exception 'That MAO user account wasn''t found.';
  end if;
  if v_cur = coalesce(p_super, false) then
    return;
  end if;
  update public.profiles set is_super_admin = coalesce(p_super, false) where id = p_user;
  select full_name into v_actor from public.profiles where id = auth.uid();
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details)
  values (auth.uid(), 'mao_admin', 'profiles', 'update', p_user::text,
          format('%s is now %s (changed by %s)', coalesce(v_name, 'A MAO user'),
                 case when p_super then 'a Super Admin' else 'MAO Staff' end, coalesce(v_actor, 'the Super Admin')),
          jsonb_build_object('old', jsonb_build_object('is_super_admin', v_cur), 'new', jsonb_build_object('is_super_admin', coalesce(p_super, false))),
          jsonb_build_object('id', p_user));
end;
$function$;
revoke execute on function public.set_mao_user_role(uuid, boolean) from anon, public;
grant execute on function public.set_mao_user_role(uuid, boolean) to authenticated;

-- MAO users, with their level (Super Admin only).
drop function if exists public.list_mao_users();
create function public.list_mao_users()
returns table(id uuid, full_name text, email text, contact_no text, is_active boolean, must_change_password boolean, created_at timestamptz, last_sign_in_at timestamptz, is_me boolean, is_super_admin boolean)
language sql
stable security definer
set search_path = public
as $$
  select p.id, p.full_name, u.email::text, p.contact_no, p.is_active, p.must_change_password, p.created_at, u.last_sign_in_at,
         p.id = auth.uid(), p.is_super_admin
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.role = 'mao_admin' and p.deleted_at is null and public.is_super_admin()
  order by p.is_super_admin desc, p.full_name
$$;
revoke execute on function public.list_mao_users() from anon, public;
grant execute on function public.list_mao_users() to authenticated;

-- ---- Super Admin only: the Activity Log, office info, Settings → Lists ----
drop policy if exists "audit_logs: MAO reads" on public.audit_logs;
create policy "audit_logs: Super Admin reads" on public.audit_logs for select using (public.is_super_admin());

drop policy if exists "org_settings: MAO writes" on public.org_settings;
create policy "org_settings: Super Admin writes" on public.org_settings for update using (public.is_super_admin()) with check (public.is_super_admin());

-- Rename / deactivate / delete in Settings → Lists. Adding a sitio/purok or
-- an association (the farmer form's quick add, the FA President's own
-- barangay) stays as it was.
drop policy if exists "sitios: MAO edits" on public.sitios;
create policy "sitios: Super Admin edits" on public.sitios for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "sitios: MAO deletes" on public.sitios;
create policy "sitios: Super Admin deletes" on public.sitios for delete using (public.is_super_admin());
drop policy if exists "associations: MAO edits" on public.associations;
create policy "associations: Super Admin edits" on public.associations for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "associations: MAO deletes" on public.associations;
create policy "associations: Super Admin deletes" on public.associations for delete using (public.is_super_admin());
drop policy if exists "farmer types: MAO adds" on public.farmer_types;
create policy "farmer types: Super Admin adds" on public.farmer_types for insert with check (public.is_super_admin());
drop policy if exists "farmer types: MAO edits" on public.farmer_types;
create policy "farmer types: Super Admin edits" on public.farmer_types for update using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists "farmer types: MAO deletes" on public.farmer_types;
create policy "farmer types: Super Admin deletes" on public.farmer_types for delete using (public.is_super_admin());
drop policy if exists "barangays: MAO adds" on public.barangays;
create policy "barangays: Super Admin adds" on public.barangays for insert with check (public.is_super_admin() and is_active);
drop policy if exists "barangays: MAO edits" on public.barangays;
create policy "barangays: Super Admin edits" on public.barangays for update using (public.is_super_admin()) with check (public.is_super_admin());

-- ---- Who changed a farmer record / a distribution ----
alter table public.farmers add column if not exists updated_by uuid references public.profiles(id);
alter table public.distribution_events add column if not exists updated_by uuid references public.profiles(id);
alter table public.distribution_events add column if not exists updated_at timestamptz;

create or replace function public.stamp_updated_by()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if auth.uid() is not null then
    new.updated_by := auth.uid();
    if tg_table_name = 'distribution_events' then
      new.updated_at := now();
    end if;
  end if;
  return new;
end;
$function$;
drop trigger if exists stamp_updated_by on public.farmers;
create trigger stamp_updated_by before update on public.farmers for each row execute function public.stamp_updated_by();
drop trigger if exists stamp_updated_by on public.distribution_events;
create trigger stamp_updated_by before update on public.distribution_events for each row execute function public.stamp_updated_by();

-- A new distribution / farmer / post records who made it.
create or replace function public.stamp_created_by()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if new.created_by is null and auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$function$;
drop trigger if exists stamp_created_by on public.farmers;
create trigger stamp_created_by before insert on public.farmers for each row execute function public.stamp_created_by();
drop trigger if exists stamp_created_by on public.distribution_events;
create trigger stamp_created_by before insert on public.distribution_events for each row execute function public.stamp_created_by();
drop trigger if exists stamp_created_by on public.announcements;
create trigger stamp_created_by before insert on public.announcements for each row execute function public.stamp_created_by();

-- ---- Accounts: Super Admin only ----
CREATE OR REPLACE FUNCTION public.update_mao_user_details(p_user uuid, p_full_name text, p_contact_no text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old public.profiles;
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_contact text := nullif(regexp_replace(coalesce(p_contact_no, ''), '\s', '', 'g'), '');
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can change MAO user accounts.';
  end if;
  select * into v_old from public.profiles where id = p_user and role = 'mao_admin' and deleted_at is null;
  if not found then
    raise exception 'That MAO user account wasn''t found.';
  end if;
  if v_name = '' then
    raise exception 'Enter the full name.';
  end if;
  if length(v_name) > 120 then
    raise exception 'Keep the name to 120 characters or fewer.';
  end if;
  if v_contact is not null and v_contact !~ '^09[0-9]{9}$' then
    raise exception 'Enter an 11-digit mobile number starting with 09.';
  end if;
  update public.profiles set full_name = v_name, contact_no = v_contact where id = p_user;
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes)
  values (auth.uid(), 'mao_admin', 'profiles', 'update', p_user::text,
          format('MAO user details changed: %s', v_name),
          jsonb_build_object('old', jsonb_build_object('full_name', v_old.full_name, 'contact_no', v_old.contact_no),
                             'new', jsonb_build_object('full_name', v_name, 'contact_no', v_contact)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.list_fa_presidents()
 RETURNS TABLE(id uuid, full_name text, email text, contact_no text, barangay_id bigint, created_at timestamp with time zone, login_id text, farmer_id bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id, p.full_name, u.email::text, p.contact_no, p.barangay_id, p.created_at,
         case when f.farmer_id is not null then right(regexp_replace(f.rsbsa_no, '\D', '', 'g'), 6) end,
         f.farmer_id
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.farmers f on f.profile_id = p.id and f.deleted_at is null
  where p.role = 'fa_president' and public.is_super_admin()
  order by p.full_name
$function$;

CREATE OR REPLACE FUNCTION public.update_fa_president_details(p_user uuid, p_full_name text, p_contact_no text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old record;
  v_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_contact text := nullif(regexp_replace(coalesce(p_contact_no, ''), '\s', '', 'g'), '');
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can change a Farmers'' Association President''s details.';
  end if;
  if v_name = '' then
    raise exception 'Enter the full name.';
  end if;
  if length(v_name) > 120 then
    raise exception 'Keep the name to 120 characters.';
  end if;
  if v_contact is not null and v_contact !~ '^09\d{9}$' then
    raise exception 'Enter an 11-digit mobile number starting with 09.';
  end if;
  select full_name, contact_no, barangay_id into v_old from public.profiles where id = p_user and role = 'fa_president';
  if not found then
    raise exception 'That Farmers'' Association President account wasn''t found.';
  end if;
  if v_old.full_name is not distinct from v_name and v_old.contact_no is not distinct from v_contact then
    return;
  end if;

  update public.profiles set full_name = v_name, contact_no = v_contact where id = p_user;
  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('full_name', v_name, 'contact_no', v_contact)
  where id = p_user;
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (auth.uid(), 'mao_admin', 'profiles', 'update', p_user::text,
          'Farmers'' Association President details changed: ' || v_name,
          jsonb_build_object('old', jsonb_build_object('full_name', v_old.full_name, 'contact_no', v_old.contact_no),
                             'new', jsonb_build_object('full_name', v_name, 'contact_no', v_contact)),
          jsonb_build_object('id', p_user), v_old.barangay_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_fa_president_barangay(p_user uuid, p_barangay bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name text;
  v_old bigint;
  v_fa text;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can change a Farmers'' Association President''s barangay.';
  end if;
  select name into v_name from public.barangays where id = p_barangay and is_active;
  if v_name is null then
    raise exception 'Choose the barangay from the list.';
  end if;
  select barangay_id, full_name into v_old, v_fa from public.profiles where id = p_user and role = 'fa_president';
  if not found then
    raise exception 'That Farmers'' Association President account wasn''t found.';
  end if;
  if v_old is not distinct from p_barangay then
    return;
  end if;
  update public.profiles set barangay_id = p_barangay where id = p_user;
  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (auth.uid(), 'mao_admin', 'profiles', 'update', p_user::text,
          'Farmers'' Association President ' || coalesce(nullif(v_fa, ''), 'account') || ' assigned to Barangay ' || v_name,
          jsonb_build_object('old', jsonb_build_object('barangay_id', v_old), 'new', jsonb_build_object('barangay_id', p_barangay)),
          jsonb_build_object('id', p_user), p_barangay);
end;
$function$;

-- ---- Settings → Lists: deleting is Super Admin only (the FA President's own sitios/puroks stay) ----
CREATE OR REPLACE FUNCTION public.delete_list_entry(p_list text, p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uses jsonb := public.list_entry_uses(p_list, p_id);
  v_text text := public.list_uses_text(v_uses);
  v_found boolean;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can delete list entries.';
  end if;
  if v_text is not null then
    raise exception 'Can''t delete: % use this. Move them to another entry first.', v_text;
  end if;
  if p_list = 'sitios' then delete from public.sitios where id = p_id;
  elsif p_list = 'associations' then delete from public.associations where id = p_id;
  elsif p_list = 'farmer_types' then delete from public.farmer_types where id = p_id;
  elsif p_list = 'barangays' then delete from public.barangays where id = p_id;
  else raise exception 'Unknown list.';
  end if;
  v_found := found;
  if not v_found then
    raise exception 'That entry is no longer on the list. Refresh to see the current list.';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.remove_sitio(p_id bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sitio record;
  v_text text;
begin
  select id, name, barangay_id into v_sitio from public.sitios where id = p_id;
  if not found then
    raise exception 'That sitio/purok is no longer on the list. Refresh to see the current list.';
  end if;
  if not (public.is_super_admin()
          or (public.current_role() = 'fa_president' and v_sitio.barangay_id = public.my_barangay_id())) then
    raise exception 'Only the Super Admin, or the barangay''s Farmers'' Association President, can delete a sitio/purok.';
  end if;
  v_text := public.list_uses_text(public.list_entry_uses('sitios', p_id));
  if v_text is not null then
    raise exception 'Can''t delete: % use this. Move them to another sitio/purok first.', v_text;
  end if;
  delete from public.sitios where id = p_id;
  return 'deleted';
end;
$function$;

-- ---- Activity Log: "by <name>" for farmer records, distributions and posts ----
CREATE OR REPLACE FUNCTION public.log_audit_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  rec_id text;
  old_data jsonb;
  new_data jsonb;
  actor_role public.user_role;
  v_actor text;
  v_summary text;
  v_farmer text;
  v_filer text;
  v_item text;
  v_label text;
  v_decision text;
begin
  old_data := case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(old) else null end;
  new_data := case when TG_OP in ('INSERT', 'UPDATE') then to_jsonb(new) else null end;
  rec_id := coalesce(
    (new_data ->> 'harvest_report_id'), (old_data ->> 'harvest_report_id'),
    (new_data ->> 'validation_id'), (old_data ->> 'validation_id'),
    (new_data ->> 'association_request_id'), (old_data ->> 'association_request_id'),
    (new_data ->> 'item_id'), (old_data ->> 'item_id'),
    (new_data ->> 'claim_id'), (old_data ->> 'claim_id'),
    (new_data ->> 'event_id'), (old_data ->> 'event_id'),
    (new_data ->> 'event_item_id'), (old_data ->> 'event_item_id'),
    (new_data ->> 'request_id'), (old_data ->> 'request_id'),
    (new_data ->> 'commodity_id'), (old_data ->> 'commodity_id'),
    (new_data ->> 'announcement_id'), (old_data ->> 'announcement_id'),
    (new_data ->> 'farmer_id'), (old_data ->> 'farmer_id'),
    (new_data ->> 'id'), (old_data ->> 'id')
  );
  select role, full_name into actor_role, v_actor from public.profiles where id = auth.uid();
  v_summary := initcap(TG_OP) || ' on ' || TG_TABLE_NAME || coalesce(' (id ' || rec_id || ')', '');

  -- A new farmer request says who filed it and for whom: the farmer
  -- themselves, or the Farmers' Association President for the farmer.
  if TG_TABLE_NAME = 'requests' and TG_OP = 'INSERT' then
    select btrim(f.first_name || ' ' || f.surname) into v_farmer from public.farmers f where f.farmer_id = (new_data ->> 'farmer_id')::bigint;
    select rtrim(rtrim(to_char((new_data ->> 'quantity_requested')::numeric, 'FM999,999,990.00'), '0'), '.') || ' ' || coalesce(c.unit, '') || ' of ' || c.name
      into v_item from public.commodities c where c.commodity_id = (new_data ->> 'commodity_id')::bigint;
    if new_data ->> 'filed_by' is not null then
      select full_name into v_filer from public.profiles where id = (new_data ->> 'filed_by')::uuid;
      v_summary := 'Request filed by ' || coalesce(v_filer, 'the Farmers'' Association President') || ' (Farmers'' Association President) for '
        || coalesce(v_farmer, 'a farmer') || coalesce(': ' || v_item, '');
    else
      v_summary := 'Request submitted by ' || coalesce(v_farmer, 'a farmer') || coalesce(': ' || v_item, '');
    end if;
  end if;

  -- A decision: "Request approved by Ana Cruz: 5 kg of Corn Seeds for Juan Dela Cruz".
  if TG_OP = 'UPDATE' and TG_TABLE_NAME in ('requests', 'crop_validations', 'harvest_reports')
     and (new_data ->> 'status') is distinct from (old_data ->> 'status')
     and (new_data ->> 'status') in ('approved', 'rejected') then
    v_decision := new_data ->> 'status';
    select btrim(f.first_name || ' ' || f.surname) into v_farmer from public.farmers f where f.farmer_id = (new_data ->> 'farmer_id')::bigint;
    if TG_TABLE_NAME = 'requests' then
      select rtrim(rtrim(to_char((new_data ->> 'quantity_requested')::numeric, 'FM999,999,990.00'), '0'), '.') || ' ' || coalesce(c.unit, '') || ' of ' || c.name
        into v_item from public.commodities c where c.commodity_id = (new_data ->> 'commodity_id')::bigint;
      v_summary := 'Request ' || v_decision || ' by ' || coalesce(v_actor, 'the MAO') || coalesce(': ' || v_item, '') || ' for ' || coalesce(v_farmer, 'a farmer');
    else
      v_summary := (case TG_TABLE_NAME when 'crop_validations' then 'Proof of planting ' else 'Harvest report ' end)
        || v_decision || ' by ' || coalesce(v_actor, 'the MAO') || ' for ' || coalesce(v_farmer, 'a farmer');
    end if;
  end if;

  -- The managed lists: "Sitio/Purok added: Purok 6", "Farmers' association
  -- renamed: A → B", "Crop deactivated: Vegetables", "Barangay added: …".
  if TG_TABLE_NAME in ('sitios', 'associations', 'crop_types', 'barangays') then
    v_label := case TG_TABLE_NAME when 'sitios' then 'Sitio/Purok' when 'associations' then 'Farmers'' association' when 'barangays' then 'Barangay' else 'Crop' end;
    if TG_OP = 'INSERT' then
      v_summary := v_label || ' added: ' || (new_data ->> 'name');
    elsif TG_OP = 'DELETE' then
      v_summary := v_label || ' deleted: ' || (old_data ->> 'name');
    elsif (old_data ->> 'name') is distinct from (new_data ->> 'name') then
      v_summary := v_label || ' renamed: ' || (old_data ->> 'name') || ' → ' || (new_data ->> 'name');
    elsif (old_data ->> 'is_active') is distinct from (new_data ->> 'is_active') then
      v_summary := v_label || case when (new_data ->> 'is_active')::boolean then ' reactivated: ' else ' deactivated: ' end || (new_data ->> 'name');
    end if;
  end if;

  -- Farmer records, distributions and posts say who did it.
  if TG_TABLE_NAME = 'farmers' then
    v_farmer := btrim(coalesce(new_data ->> 'first_name', old_data ->> 'first_name', '') || ' ' || coalesce(new_data ->> 'surname', old_data ->> 'surname', ''));
    v_summary := case
      when TG_OP = 'INSERT' then 'Farmer added by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer || coalesce(' (RSBSA ' || (new_data ->> 'rsbsa_no') || ')', '')
      when TG_OP = 'DELETE' then 'Farmer record removed by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      when (old_data ->> 'deleted_at') is null and (new_data ->> 'deleted_at') is not null then 'Farmer deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      when (old_data ->> 'status') is distinct from (new_data ->> 'status') and (old_data - 'status' - 'updated_at' - 'updated_by') = (new_data - 'status' - 'updated_at' - 'updated_by')
        then 'Farmer marked ' || initcap(new_data ->> 'status') || ' by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
      else 'Farmer record edited by ' || coalesce(v_actor, 'the system') || ': ' || v_farmer
    end;
  elsif TG_TABLE_NAME = 'distribution_events' then
    v_item := coalesce(new_data ->> 'program_name', old_data ->> 'program_name', 'a distribution');
    v_summary := case
      when TG_OP = 'INSERT' then 'Distribution created by ' || coalesce(v_actor, 'the system') || ': ' || v_item || coalesce(' (' || to_char((new_data ->> 'event_date')::date, 'Mon FMDD, YYYY') || ')', '')
      when TG_OP = 'DELETE' then 'Distribution removed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when coalesce((old_data ->> 'is_deleted')::boolean, false) = false and coalesce((new_data ->> 'is_deleted')::boolean, false) then 'Distribution deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'status') is distinct from (new_data ->> 'status') and (new_data ->> 'status') = 'completed' then 'Distribution marked completed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      else 'Distribution edited by ' || coalesce(v_actor, 'the system') || ': ' || v_item
    end;
  elsif TG_TABLE_NAME = 'announcements' then
    v_item := '"' || left(split_part(coalesce(new_data ->> 'title', old_data ->> 'title', ''), E'\n', 1), 80) || '"';
    v_summary := case
      when TG_OP = 'INSERT' then 'Post published by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when TG_OP = 'DELETE' then 'Post removed by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'deleted_at') is null and (new_data ->> 'deleted_at') is not null then 'Post deleted by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'forwarded_at') is distinct from (new_data ->> 'forwarded_at') and (new_data ->> 'forwarded_at') is not null then 'Post forwarded to farmers by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      when (old_data ->> 'is_pinned') is distinct from (new_data ->> 'is_pinned') then 'Post ' || case when (new_data ->> 'is_pinned')::boolean then 'pinned' else 'unpinned' end || ' by ' || coalesce(v_actor, 'the system') || ': ' || v_item
      else 'Post edited by ' || coalesce(v_actor, 'the system') || ': ' || v_item
    end;
  end if;

  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
  values (
    auth.uid(), actor_role, TG_TABLE_NAME, lower(TG_OP), rec_id,
    v_summary,
    jsonb_build_object('old', old_data, 'new', new_data),
    coalesce(new_data, old_data),
    public.audit_barangay(TG_TABLE_NAME, coalesce(new_data, old_data))
  );
  return coalesce(new, old);
end;
$function$;

-- ---- Quantity adjustments: "by <name>" ----
CREATE OR REPLACE FUNCTION public.save_distribution_beneficiaries(p_event_id bigint, p_commodity_id bigint, p_beneficiaries jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  b jsonb;
  f jsonb;
  incoming_farmer_ids bigint[];
  v_farmer bigint;
  v_qty numeric;
  v_reason text;
  v_rate numeric;
  v_size numeric;
  v_computed numeric;
  v_adjusted boolean;
  v_unchanged boolean;
  v_found boolean;
  v_name text;
  v_old public.distribution_claims%rowtype;
  v_commodity_rate numeric;
  v_unit text;
  v_step numeric;
  v_spread numeric;
  v_files jsonb;
  v_obj record;
  v_claim bigint;
  v_program text;
  v_event_brgy bigint;
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only MAO Admin can tag distribution beneficiaries.';
  end if;
  select allocation_per_hectare, unit into v_commodity_rate, v_unit from public.commodities where commodity_id = p_commodity_id;
  select program_name, barangay_id into v_program, v_event_brgy from public.distribution_events where event_id = p_event_id;

  select coalesce(array_agg((elem ->> 'farmer_id')::bigint), '{}')
    into incoming_farmer_ids
    from jsonb_array_elements(p_beneficiaries) elem;

  -- No rate: the quantities not marked as adjustments are an equal split of
  -- the rest (they differ by at most one unit, or 0.01). Rows saved before
  -- with the same quantity are left as they are.
  if v_commodity_rate is null then
    v_step := case when public.is_whole_unit(v_unit) then 1 else 0.01 end;
    select max(q) - min(q) into v_spread
    from (
      select (elem ->> 'quantity_received')::numeric q
      from jsonb_array_elements(p_beneficiaries) elem
      where (elem ->> 'adjusted') is distinct from 'true'
        and not exists (
          select 1 from public.distribution_claims c
          where c.event_id = p_event_id and c.commodity_id = p_commodity_id
            and c.farmer_id = (elem ->> 'farmer_id')::bigint and c.quantity_received = (elem ->> 'quantity_received')::numeric)
    ) x;
    if coalesce(v_spread, 0) > v_step then
      raise exception 'The quantities must be an equal split of the total. Use Adjust quantity, with a reason and a document, to give a farmer a different quantity.';
    end if;
  end if;

  delete from public.distribution_claims
  where event_id = p_event_id
    and commodity_id = p_commodity_id
    and not (farmer_id = any (incoming_farmer_ids));

  for b in select * from jsonb_array_elements(p_beneficiaries) loop
    v_farmer := (b ->> 'farmer_id')::bigint;
    v_qty := (b ->> 'quantity_received')::numeric;
    v_reason := nullif(btrim(coalesce(b ->> 'adjustment_reason', '')), '');
    v_files := null;

    select * into v_old from public.distribution_claims
    where event_id = p_event_id and commodity_id = p_commodity_id and farmer_id = v_farmer;
    v_found := found;

    -- A row saved before with the same quantity (and, when the admin chose
    -- "Keep current", the old rate) keeps its farm size, rate and adjustment.
    v_unchanged := v_found and v_old.quantity_received = v_qty
      and (b ->> 'recompute') is distinct from 'true';
    if v_unchanged then
      v_size := coalesce(v_old.farm_size_hectares, public.farmer_farm_size_in(v_farmer, v_event_brgy));
      v_rate := v_old.rate_kg_per_ha;
      v_adjusted := v_old.quantity_adjusted;
      v_reason := coalesce(v_old.adjustment_reason, v_reason);
    else
      v_size := public.farmer_farm_size_in(v_farmer, v_event_brgy);
      -- A rate chosen for this distribution only (the commodity's own rate
      -- unchanged), else the commodity's rate.
      v_rate := coalesce(nullif(b ->> 'rate', '')::numeric, v_commodity_rate);
      if v_rate is not null and (v_rate <= 0 or v_rate > 1000) then
        raise exception 'Enter a rate above 0 and up to 1,000 kg per hectare.';
      end if;
      -- No farm size on record: the computed quantity is 0.
      v_computed := case when v_rate is null then null else round(coalesce(v_size, 0) * v_rate, 2) end;
      v_adjusted := case when v_computed is null then coalesce((b ->> 'adjusted') = 'true', false) else v_qty <> v_computed end;
      if v_adjusted then
        select first_name || ' ' || surname into v_name from public.farmers where farmer_id = v_farmer;
        if v_reason is null or length(v_reason) < 10 then
          raise exception 'Adjusting the quantity of % needs a reason of at least 10 characters.', coalesce(v_name, 'a farmer');
        end if;
        if length(v_reason) > 500 then
          raise exception 'Keep the reason for % to 500 characters or fewer.', coalesce(v_name, 'a farmer');
        end if;
        if jsonb_typeof(b -> 'attachments') is distinct from 'array' or jsonb_array_length(b -> 'attachments') = 0 then
          raise exception 'Adjusting the quantity of % needs at least one supporting document (photo or PDF).', coalesce(v_name, 'a farmer');
        end if;
        v_files := '[]'::jsonb;
        for f in select * from jsonb_array_elements(b -> 'attachments') loop
          select o.name, (o.metadata ->> 'size')::bigint size, o.metadata ->> 'mimetype' mimetype into v_obj
          from storage.objects o
          where o.bucket_id = 'distribution-adjustments' and o.name = f ->> 'path';
          if not found then
            raise exception 'A supporting document for % wasn''t uploaded. Attach it again.', coalesce(v_name, 'a farmer');
          end if;
          if v_obj.size > 10485760 then
            raise exception 'Each supporting document must be 10 MB or smaller.';
          end if;
          if not (v_obj.mimetype like 'image/%' or v_obj.mimetype = 'application/pdf') then
            raise exception 'Supporting documents must be photos or PDF files.';
          end if;
          v_files := v_files || jsonb_build_array(jsonb_build_object(
            'path', v_obj.name, 'name', coalesce(nullif(f ->> 'name', ''), regexp_replace(v_obj.name, '^.*/', '')),
            'size', v_obj.size, 'type', v_obj.mimetype));
        end loop;
      else
        v_reason := null;
      end if;
    end if;

    insert into public.distribution_claims (
      event_id, commodity_id, farmer_id, quantity_received,
      acknowledgement_status, acknowledged_at, duplicate_override_reason, released_by,
      farm_size_hectares, quantity_adjusted, adjustment_reason, rate_kg_per_ha
    ) values (
      p_event_id, p_commodity_id, v_farmer, v_qty,
      coalesce((b ->> 'acknowledgement_status')::public.beneficiary_acknowledgement_status, 'pending'),
      case when (b ->> 'acknowledgement_status') = 'received' then now() else null end,
      nullif(b ->> 'duplicate_override_reason', ''), auth.uid(),
      v_size, v_adjusted, v_reason, v_rate
    )
    on conflict (event_id, commodity_id, farmer_id) do update set
      quantity_received = excluded.quantity_received,
      acknowledgement_status = excluded.acknowledgement_status,
      acknowledged_at = case
        when excluded.acknowledgement_status = 'received' and distribution_claims.acknowledgement_status <> 'received'
          then now()
        when excluded.acknowledgement_status = 'received'
          then distribution_claims.acknowledged_at
        else null
      end,
      duplicate_override_reason = excluded.duplicate_override_reason,
      released_by = excluded.released_by,
      farm_size_hectares = excluded.farm_size_hectares,
      quantity_adjusted = excluded.quantity_adjusted,
      adjustment_reason = excluded.adjustment_reason,
      rate_kg_per_ha = excluded.rate_kg_per_ha
    returning claim_id into v_claim;

    -- A new adjustment: its history, and a line in the Activity Log.
    if v_files is not null then
      insert into public.distribution_claim_adjustments (event_id, claim_id, farmer_id, commodity_id, old_quantity, new_quantity, reason, attachments, adjusted_by)
      values (p_event_id, v_claim, v_farmer, p_commodity_id,
              case when v_found then v_old.quantity_received else v_computed end,
              v_qty, v_reason, v_files, auth.uid());
      insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, details, barangay_id)
      values (auth.uid(), 'mao_admin', 'distribution_claims', 'update', v_claim::text,
              format('Quantity adjusted by %s for %s in %s: %s → %s %s. Reason: %s (%s document%s)',
                     coalesce((select full_name from public.profiles where id = auth.uid()), 'the MAO'), coalesce(v_name, 'a farmer'), coalesce(v_program, 'a distribution'),
                     coalesce(trim_scale(case when v_found then v_old.quantity_received else v_computed end)::text, '—'),
                     trim_scale(v_qty), coalesce(v_unit, ''), v_reason,
                     jsonb_array_length(v_files), case when jsonb_array_length(v_files) = 1 then '' else 's' end),
              jsonb_build_object('old', jsonb_build_object('quantity_received', case when v_found then v_old.quantity_received else v_computed end),
                                 'new', jsonb_build_object('quantity_received', v_qty, 'reason', v_reason, 'attachments', v_files)),
              jsonb_build_object('event_id', p_event_id, 'farmer_id', v_farmer),
              public.farmer_barangay_id(v_farmer));
    end if;
  end loop;
end;
$function$;
