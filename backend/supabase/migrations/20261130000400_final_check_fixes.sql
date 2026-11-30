-- Final check fixes (Nov 30, 2026).
--
-- 1. "Forward to farmers" (Farmers' Association President) failed with
--    "function notify_post_audience(...) does not exist": the notification
--    function gained a sixth argument on Nov 27 and the forward still called
--    the old one. Also, farmers could never see a forwarded post (their
--    reading rule only allowed posts addressed to farmers). Now a forward
--    shows the post to the forwarding President's own barangay's farmers
--    (forwarded_barangay_ids) and notifies them; forwarding the same post
--    twice is refused.
-- 2. Signed-out visitors could call farmer_barangay_id / audit_barangay (which
--    barangay a farmer number belongs to). They're for the database's own
--    rules and the activity log only.
-- 3. A deleted distribution is no longer readable by Farmers' Association
--    Presidents and farmers (the apps already hid it).

-- ------------------------------------------------------------ 1. forwarding
alter table public.announcements add column if not exists forwarded_barangay_ids bigint[] not null default '{}';
comment on column public.announcements.forwarded_barangay_ids is 'Barangays whose Farmers'' Association President forwarded this post to their farmers.';

-- Posts forwarded before: the forwarding President's barangay.
update public.announcements a
set forwarded_barangay_ids = array[public.user_barangay_id(a.forwarded_by)]
where a.forwarded_by is not null and public.user_barangay_id(a.forwarded_by) is not null
  and a.forwarded_barangay_ids = '{}';

create or replace function public.forward_announcement_to_farmers(p_announcement_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  a record;
  v_mine bigint := public.my_barangay_id();
begin
  if public.current_role() <> 'fa_president' then
    raise exception 'Only the Farmers'' Association President can forward announcements.';
  end if;
  if v_mine is null then
    raise exception 'Your account has no barangay yet — ask the MAO Admin to assign one.';
  end if;

  select * into a from public.announcements
  where announcement_id = p_announcement_id and audience = 'fa_president' and status = 'published' and deleted_at is null
    and (all_barangays or v_mine = any (barangay_ids));
  if not found then
    raise exception 'Announcement not found or not available to forward.';
  end if;
  if v_mine = any (a.forwarded_barangay_ids) then
    raise exception 'You already forwarded this announcement to your farmers.';
  end if;

  update public.announcements
  set for_all_registered_farmers = true,
      forwarded_barangay_ids = array_append(forwarded_barangay_ids, v_mine),
      forwarded_by = auth.uid(),
      forwarded_at = now()
  where announcement_id = p_announcement_id;

  insert into public.audit_logs (actor_id, user_role, table_name, action, record_id, summary, changes, barangay_id)
  values (
    auth.uid(), 'fa_president', 'announcements', 'forward', p_announcement_id::text,
    'Forwarded announcement "' || a.title || '" to farmers',
    jsonb_build_object('old', to_jsonb(a), 'new', jsonb_build_object('forwarded_barangay_ids', a.forwarded_barangay_ids || v_mine)),
    v_mine
  );

  -- The farmers of the forwarding President's barangay.
  perform public.notify_post_audience(a.title, false, array[v_mine], true, false, null::bigint[]);
end;
$function$;
revoke execute on function public.forward_announcement_to_farmers(bigint) from anon, public;
grant execute on function public.forward_announcement_to_farmers(bigint) to authenticated;

-- Farmers also see a post their own President forwarded to them.
drop policy if exists "announcements: audience reads published" on public.announcements;
create policy "announcements: audience reads published" on public.announcements
  for select to authenticated
  using (
    status = 'published' and deleted_at is null
    and (
      (audience in ('farmers', 'everyone') and (select public.current_role()) = 'farmer'
        and (target_farmer_ids is null or (select public.current_farmer_id()) = any (target_farmer_ids)))
      or (audience = 'fa_president' and (select public.current_role()) = 'farmer'
        and (select public.my_barangay_id()) = any (forwarded_barangay_ids))
      or (audience in ('fa_president', 'everyone') and (select public.current_role()) = 'fa_president')
    )
    and (all_barangays or (select public.my_barangay_id()) = any (barangay_ids))
  );

-- ------------------------------------------------------------ 2. signed out
revoke execute on function public.farmer_barangay_id(bigint) from anon, public;
grant execute on function public.farmer_barangay_id(bigint) to authenticated;
revoke execute on function public.audit_barangay(text, jsonb) from anon, public;
grant execute on function public.audit_barangay(text, jsonb) to authenticated;

-- ------------------------------------------------------------ 3. deleted distributions
drop policy if exists "events: MAO all, FA President own barangay, farmer own barangay or tagged" on public.distribution_events;
create policy "events: MAO all, FA President own barangay, farmer own barangay or tagged" on public.distribution_events for select
  using (
    public.current_role() = 'mao_admin'
    or (not coalesce(is_deleted, false) and (
      (public.current_role() = 'fa_president' and coalesce(barangay_id, public.barangay_id_for(barangay)) = public.my_barangay_id())
      or (public.current_role() = 'farmer' and (
        coalesce(barangay_id, public.barangay_id_for(barangay)) = public.my_barangay_id()
        or exists (select 1 from public.distribution_claims c where c.event_id = distribution_events.event_id and c.farmer_id = public.current_farmer_id())))
    ))
  );
