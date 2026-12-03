-- Poker Tracker: expiry, a per-host game limit, deleting games, and telling
-- a locked phone from a dead one. Run after 0004_host_handover.sql.
--
--  1. Expiry: a shared game is deleted 14 days after anyone last had it open
--     (the latest room_members.last_seen, which every open phone refreshes
--     with its heartbeat). Cleanup runs in ping() (called daily by the
--     keep-alive GitHub Action) and whenever a game is created.
--  2. Limit: a phone can host at most 5 unfinished games (no game_ended
--     event) at once.
--  3. delete_room(): the host deletes the game for everyone.
--  4. set_away(): a phone says "going to sleep" when its page is hidden
--     (screen locked, app switched) or "closed" when the page is closed.
--     The host's phone being away means others wait 5 minutes before they
--     can take over, instead of the usual ~1 minute for a phone that just
--     vanished. p_at is the phone's own clock, so a late "away" can't
--     override a later "closed" from the same phone. Any heartbeat clears it.
--
-- Same rules as src/sync/rules.ts.

alter table public.room_members
  add column away boolean not null default false,
  add column away_at bigint;

-- ── Expiry ──

create function public._delete_expired_rooms() returns void
language sql security definer set search_path = public as $$
  delete from rooms r
  where coalesce((select max(m.last_seen) from room_members m where m.room_id = r.id), r.updated_at)
        < now() - interval '14 days';
  delete from rate_limit_hits where at < clock_timestamp() - interval '1 hour';
$$;

-- Replaces 0003's version: also cleans up. Callable with the public key;
-- it can only ever delete expired games.
create or replace function public.ping() returns text
language plpgsql volatile security definer set search_path = public as $$
begin
  perform _delete_expired_rooms();
  return 'ok';
end $$;

-- ── Creating a game: cleanup and the 5-game limit, then 0002's create_room ──

alter function public.create_room(text, jsonb) rename to _create_room_unlimited;
revoke execute on function public._create_room_unlimited(text, jsonb) from public, anon, authenticated;

create function public.create_room(p_name text, p_events jsonb)
returns table (room_id uuid, code text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
begin
  perform _delete_expired_rooms();
  if (select count(*) from room_members m
      where m.uid = v_uid and m.is_host
        and not exists (select 1 from events e
                        where e.room_id = m.room_id and e.body ->> 'type' = 'game_ended')) >= 5 then
    raise exception 'You''re already hosting 5 unfinished shared games. End one (or delete it under Phones & seats) first.';
  end if;
  return query select * from _create_room_unlimited(p_name, p_events);
end $$;

-- ── Deleting a game ──

create function public.delete_room(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, null);
begin
  if not m.is_host then raise exception 'forbidden: Only the host can do that'; end if;
  delete from rooms where id = p_room; -- members and events go with it
end $$;

-- A deleted (or expired) game says so, rather than "you're not in this game".
create function public._require_room(p_room uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from rooms where id = p_room) then
    raise exception 'forbidden: This game was deleted, or expired after 14 days with nobody opening it.';
  end if;
end $$;

-- ── Away ──

create function public.set_away(p_room uuid, p_away boolean, p_at bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
begin
  update room_members
  set away = p_away, away_at = p_at, last_seen = clock_timestamp()
  where room_id = p_room and uid = v_uid and coalesce(away_at, 0) <= p_at;
end $$;

-- Replaces 0004's versions: away in presence and snapshots, a heartbeat
-- clears it, a new host isn't away, and claiming waits longer for a
-- host whose phone is only asleep.

create or replace function public.heartbeat(p_room uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
  v jsonb;
begin
  perform _require_room(p_room);
  update room_members set last_seen = clock_timestamp(), away = false, away_at = null
  where room_id = p_room and uid = v_uid
    and (away or last_seen < clock_timestamp() - interval '3 seconds');
  if not exists (select 1 from room_members where room_id = p_room and uid = v_uid) then
    raise exception 'forbidden: You''re not in this game';
  end if;
  select jsonb_object_agg(uid::text, jsonb_build_object('seenAgo', _seen_ago(last_seen), 'away', away)) into v
  from room_members where room_id = p_room;
  return v;
end $$;

create or replace function public.room_snapshot(p_room uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := _require_uid();
  v jsonb;
begin
  perform _require_room(p_room);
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
               'uid', m.uid, 'isHost', m.is_host, 'playerId', m.player_id,
               'seenAgo', _seen_ago(m.last_seen), 'away', m.away
             ) order by m.joined_at)
      from room_members m where m.room_id = r.id), '[]'::jsonb)
  ) into v
  from rooms r where r.id = p_room;
  return v;
end $$;

create or replace function public._make_host(p_room uuid, p_to uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update room_members set is_host = false where room_id = p_room and is_host;
  update room_members set is_host = true, last_seen = clock_timestamp(), away = false, away_at = null
  where room_id = p_room and uid = p_to;
  update rooms set host_uid = p_to, updated_at = now() where id = p_room;
end $$;

create or replace function public.claim_host(p_room uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, null);
  h room_members;
begin
  if m.is_host then raise exception 'forbidden: You''re already the host'; end if;
  select * into h from room_members where room_id = p_room and is_host;
  if h.uid is not null then
    if h.away and _seen_ago(h.last_seen) < 290 then
      raise exception 'forbidden: The host''s phone is only locked. Anyone can take over after 5 minutes.';
    elsif not h.away and _seen_ago(h.last_seen) < 50 then
      raise exception 'forbidden: The host''s phone is connected again';
    end if;
  end if;
  perform _make_host(p_room, m.uid);
end $$;

revoke execute on function public._delete_expired_rooms(), public._require_room(uuid)
  from public, anon, authenticated;
revoke execute on function public.delete_room(uuid), public.set_away(uuid, boolean, bigint), public.create_room(text, jsonb)
  from public, anon;
grant execute on function public.delete_room(uuid), public.set_away(uuid, boolean, bigint), public.create_room(text, jsonb)
  to authenticated;
