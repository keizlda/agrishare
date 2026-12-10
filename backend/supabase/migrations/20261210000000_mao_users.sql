-- MAO user accounts (Dec 10, 2026).
--
-- The MAO has several staff accounts (Encoder 1, 2, 3 …), each with its own
-- sign-in and the same rights as the MAO Admin (role mao_admin). Accounts are
-- created, disabled, enabled and deleted by the manage-mao-account Edge
-- Function; names and contact numbers are edited here.
--
-- * profiles.is_active: a disabled account (its sign-in is also banned in
--   Auth). profiles.deleted_at: a deleted account — its sign-in is removed,
--   it's hidden from the list, but the profile stays so its name remains on
--   everything it approved, rejected or edited.
-- * current_role(): a disabled or deleted account has no role, so every rule
--   refuses it at once (even with a session that hasn't expired yet).
-- * There is always at least one active MAO account.
-- * Proof of planting: the database records who approved or rejected it.

alter table public.profiles
  add column if not exists is_active boolean not null default true,
  add column if not exists deleted_at timestamptz;
comment on column public.profiles.is_active is 'false = the account is disabled (it can''t sign in).';
comment on column public.profiles.deleted_at is 'Set when a staff account is deleted: its sign-in is removed, the name stays on its records.';

create or replace function public.current_role()
returns public.user_role
language sql stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active and deleted_at is null
$$;

-- At least one active MAO account, always.
create or replace function public.keep_one_active_mao()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_leaving boolean;
begin
  if tg_op = 'DELETE' then
    v_leaving := true;
  else
    v_leaving := new.role <> 'mao_admin' or not new.is_active or new.deleted_at is not null;
  end if;
  if old.role = 'mao_admin' and old.is_active and old.deleted_at is null and v_leaving
     and not exists (
       select 1 from public.profiles p
       where p.role = 'mao_admin' and p.is_active and p.deleted_at is null and p.id <> old.id
     ) then
    raise exception 'There must always be at least one active MAO account.';
  end if;
  return coalesce(new, old);
end;
$function$;
drop trigger if exists keep_one_active_mao on public.profiles;
create trigger keep_one_active_mao
  before update of role, is_active, deleted_at or delete on public.profiles
  for each row execute function public.keep_one_active_mao();

-- MAO Admin: the MAO staff accounts (deleted ones aren't listed).
create or replace function public.list_mao_users()
returns table (id uuid, full_name text, email text, contact_no text, is_active boolean, must_change_password boolean,
               created_at timestamptz, last_sign_in_at timestamptz, is_me boolean)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name, u.email::text, p.contact_no, p.is_active, p.must_change_password,
         p.created_at, u.last_sign_in_at, p.id = auth.uid()
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.role = 'mao_admin' and p.deleted_at is null and public.current_role() = 'mao_admin'
  order by p.is_active desc, p.full_name
$$;
revoke execute on function public.list_mao_users() from anon, public;
grant execute on function public.list_mao_users() to authenticated;

-- MAO Admin: a staff member's name and mobile number (blank = none).
create or replace function public.update_mao_user_details(p_user uuid, p_full_name text, p_contact_no text)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_old public.profiles;
  v_name text := btrim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_contact text := nullif(regexp_replace(coalesce(p_contact_no, ''), '\s', '', 'g'), '');
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only the MAO Admin can change MAO user accounts.';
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
revoke execute on function public.update_mao_user_details(uuid, text, text) from anon, public;
grant execute on function public.update_mao_user_details(uuid, text, text) to authenticated;

-- Proof of planting: who approved or rejected it comes from the database,
-- not from what the browser sends.
create or replace function public.crop_validation_review_stamp()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    new.reviewed_by := coalesce(auth.uid(), new.reviewed_by);
    new.reviewed_at := now();
  end if;
  return new;
end;
$function$;
drop trigger if exists crop_validation_review_stamp on public.crop_validations;
create trigger crop_validation_review_stamp
  before update of status on public.crop_validations
  for each row execute function public.crop_validation_review_stamp();
