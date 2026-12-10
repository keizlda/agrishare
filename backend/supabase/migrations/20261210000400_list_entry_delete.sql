-- Settings lists: an entry still in use can't be deleted (Dec 10, 2026).
--
-- Settings shows one list at a time; an entry is edited (and deleted) in its
-- Edit window, and there are no deactivate / reactivate buttons any more
-- (entries deactivated before stay hidden from the dropdowns).
-- * list_entry_uses(list, id): what uses an entry — farmers (by id, and by
--   the older text name for sitios/puroks and associations), and for a
--   barangay also its sitios/puroks, farmers' associations, distributions,
--   posts and Farmers' Association President.
-- * delete_list_entry(list, id): refuses while anything uses it ("Can't
--   delete: 5 farmers use this. Move them to another entry first."). A
--   barangay no one uses can now be deleted too.
-- * remove_sitio (the Farmers' Association President's Sitios/Puroks
--   window): the same rule — a sitio/purok in use is no longer hidden
--   instead; it can't be deleted.

create or replace function public.list_entry_uses(p_list text, p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v jsonb;
  v_name text;
  v_brgy bigint;
begin
  if p_list = 'sitios' then
    select name, barangay_id into v_name, v_brgy from public.sitios where id = p_id;
    if not (public.current_role() = 'mao_admin' or (public.current_role() = 'fa_president' and v_brgy = public.my_barangay_id())) then
      raise exception 'Only the MAO Admin can manage the lists.';
    end if;
    select jsonb_build_object('farmers', count(distinct u.farmer_id)) into v
    from (
      select a.farmer_id from public.addresses a
      where a.sitio_id = p_id
         or (a.sitio_id is null and coalesce(a.barangay_id, public.barangay_id_for(a.barangay)) = v_brgy
             and public.list_name_key(a.street) = public.list_name_key(v_name))
      union all
      select p.farmer_id from public.farm_parcels p where p.sitio_id = p_id
    ) u;
    return v;
  end if;
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only the MAO Admin can manage the lists.';
  end if;
  if p_list = 'associations' then
    select name into v_name from public.associations where id = p_id;
    select jsonb_build_object('farmers', count(*)) into v from public.farmers f
    where f.association_id = p_id
       or (f.association_id is null and f.deleted_at is null and public.list_name_key(f.org_affiliation) = public.list_name_key(v_name));
  elsif p_list = 'farmer_types' then
    select jsonb_build_object('farmers', count(*)) into v from public.farmer_farmer_types where farmer_type_id = p_id;
  elsif p_list = 'barangays' then
    select jsonb_build_object(
      'farmers', (select count(distinct a.farmer_id) from public.addresses a where a.barangay_id = p_id),
      'sitios', (select count(*) from public.sitios where barangay_id = p_id),
      'associations', (select count(*) from public.associations where barangay_id = p_id),
      'distributions', (select count(*) from public.distribution_events where barangay_id = p_id),
      'posts', (select count(*) from public.announcements where p_id = any (barangay_ids)),
      'presidents', (select count(*) from public.profiles where barangay_id = p_id)
    ) into v;
  else
    raise exception 'Unknown list.';
  end if;
  return v;
end;
$function$;
revoke execute on function public.list_entry_uses(text, bigint) from anon, public;
grant execute on function public.list_entry_uses(text, bigint) to authenticated;

-- "5 farmers", "45 farmers, 6 sitios/puroks and 1 Farmers' Association President"
create or replace function public.list_uses_text(p_uses jsonb)
returns text
language sql
immutable
as $$
  with parts as (
    select n, ord, case key
             when 'farmers' then case when n = 1 then '1 farmer' else n || ' farmers' end
             when 'sitios' then n || case when n = 1 then ' sitio/purok' else ' sitios/puroks' end
             when 'associations' then n || case when n = 1 then ' farmers'' association' else ' farmers'' associations' end
             when 'distributions' then n || case when n = 1 then ' distribution' else ' distributions' end
             when 'posts' then n || case when n = 1 then ' post' else ' posts' end
             when 'presidents' then n || case when n = 1 then ' Farmers'' Association President' else ' Farmers'' Association Presidents' end
           end as label
    from jsonb_each_text(p_uses) e(key, val)
    cross join lateral (select e.val::int as n) c
    join (values ('farmers', 1), ('sitios', 2), ('associations', 3), ('distributions', 4), ('posts', 5), ('presidents', 6)) o(k, ord) on o.k = e.key
    where e.val::int > 0
  ), ordered as (select label, row_number() over (order by ord) rn, count(*) over () total from parts)
  select case
           when max(total) is null then null
           when max(total) = 1 then max(label)
           else string_agg(label, ', ' order by rn) filter (where rn < total) || ' and ' || max(label) filter (where rn = total)
         end
  from ordered
$$;

create or replace function public.delete_list_entry(p_list text, p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uses jsonb := public.list_entry_uses(p_list, p_id);
  v_text text := public.list_uses_text(v_uses);
  v_found boolean;
begin
  if public.current_role() is distinct from 'mao_admin' then
    raise exception 'Only the MAO Admin can delete list entries.';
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
revoke execute on function public.delete_list_entry(text, bigint) from anon, public;
grant execute on function public.delete_list_entry(text, bigint) to authenticated;

-- The Farmers' Association President's Sitios/Puroks window: a sitio/purok
-- in use can't be deleted (it was hidden instead before).
create or replace function public.remove_sitio(p_id bigint)
returns text
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_sitio record;
  v_text text;
begin
  select id, name, barangay_id into v_sitio from public.sitios where id = p_id;
  if not found then
    raise exception 'That sitio/purok is no longer on the list. Refresh to see the current list.';
  end if;
  if not (public.current_role() = 'mao_admin'
          or (public.current_role() = 'fa_president' and v_sitio.barangay_id = public.my_barangay_id())) then
    raise exception 'You can only manage your own barangay''s sitios/puroks.';
  end if;
  v_text := public.list_uses_text(public.list_entry_uses('sitios', p_id));
  if v_text is not null then
    raise exception 'Can''t delete: % use this. Move them to another sitio/purok first.', v_text;
  end if;
  delete from public.sitios where id = p_id;
  return 'deleted';
end;
$function$;
