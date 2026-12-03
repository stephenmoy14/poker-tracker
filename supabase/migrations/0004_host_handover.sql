-- Poker Tracker: handing over the host role. Run after 0003_keepalive.sql.
--
-- There's always exactly one host per room (now enforced by an index).
--
--  1. heartbeat(): every phone calls it every 10 seconds while the game is
--     open. It records that the phone is online and returns how many seconds
--     ago each phone in the room was last heard from, by the server's clock.
--     It writes to room_members only (not rooms), so it doesn't wake up every
--     phone over Realtime.
--  2. transfer_host(): the host hands hosting to another phone in the room.
--  3. claim_host(): anyone in the room becomes host if the host's phone has
--     been silent for at least 50 seconds. (Phones show a "connection lost"
--     banner after 25 seconds and offer the button 30 seconds later; the
--     server's limit is a little lower so that a phone offering the button
--     is never refused over timing.) If two phones claim at once, the room
--     lock means the first wins and the second is told the host is back.
--
-- Same rules as src/sync/rules.ts (transferRefusal, claimHostRefusal).

alter table public.room_members
  add column last_seen timestamptz not null default now();

create unique index room_members_one_host on public.room_members (room_id) where is_host;

create function public._seen_ago(p_at timestamptz) returns int
language sql stable as $$
  select greatest(0, floor(extract(epoch from clock_timestamp() - p_at)))::int;
$$;

create function public.heartbeat(p_room uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
  v jsonb;
begin
  -- Skips the write if this phone checked in during the last few seconds
  -- (keeps a misbehaving phone from hammering the table).
  update room_members set last_seen = clock_timestamp()
  where room_id = p_room and uid = v_uid and last_seen < clock_timestamp() - interval '3 seconds';
  if not exists (select 1 from room_members where room_id = p_room and uid = v_uid) then
    raise exception 'forbidden: You''re not in this game';
  end if;
  select jsonb_object_agg(uid::text, _seen_ago(last_seen)) into v
  from room_members where room_id = p_room;
  return v;
end $$;

-- Replaces 0001's version: members now include seenAgo.
create or replace function public.room_snapshot(p_room uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
  v jsonb;
begin
  if not exists (select 1 from room_members where room_id = p_room and uid = v_uid) then
    raise exception 'forbidden: You''re not in this game';
  end if;
  select jsonb_build_object(
    'roomId', r.id,
    'code', r.code,
    'name', r.name,
    'version', r.version,
    'me', v_uid,
    'events', coalesce((select jsonb_agg(e.body order by e.seq) from events e where e.room_id = r.id), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'uid', m.uid, 'isHost', m.is_host, 'playerId', m.player_id, 'seenAgo', _seen_ago(m.last_seen)
             ) order by m.joined_at)
      from room_members m where m.room_id = r.id), '[]'::jsonb)
  ) into v
  from rooms r where r.id = p_room;
  return v;
end $$;

-- Moves the host role to p_to. Two statements so the one-host index never
-- sees two hosts, even for a moment.
create function public._make_host(p_room uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update room_members set is_host = false where room_id = p_room and is_host;
  update room_members set is_host = true, last_seen = clock_timestamp() where room_id = p_room and uid = p_to;
  update rooms set host_uid = p_to, updated_at = now() where id = p_room; -- tells other phones
end $$;

create function public.transfer_host(p_room uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, null);
begin
  if not m.is_host then raise exception 'forbidden: Only the host can do that'; end if;
  if not exists (select 1 from room_members where room_id = p_room and uid = p_to) then
    raise exception 'forbidden: That phone isn''t in this game';
  end if;
  if p_to = m.uid then raise exception 'forbidden: You''re already the host'; end if;
  perform _make_host(p_room, p_to);
end $$;

create function public.claim_host(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, null);
  v_host_seen timestamptz;
begin
  if m.is_host then raise exception 'forbidden: You''re already the host'; end if;
  select last_seen into v_host_seen from room_members where room_id = p_room and is_host;
  if v_host_seen is not null and _seen_ago(v_host_seen) < 50 then
    raise exception 'forbidden: The host''s phone is connected again';
  end if;
  perform _make_host(p_room, m.uid);
end $$;

revoke execute on function public._seen_ago(timestamptz), public._make_host(uuid, uuid)
  from public, anon, authenticated;
revoke execute on function public.heartbeat(uuid), public.transfer_host(uuid, uuid), public.claim_host(uuid)
  from public, anon;
grant execute on function public.heartbeat(uuid), public.transfer_host(uuid, uuid), public.claim_host(uuid)
  to authenticated;
