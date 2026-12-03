-- Poker Tracker: avatars. Run after 0005_expiry_limits_away.sql.
--
-- Adds the player_avatar event ({ playerId, avatar: { color, emoji? } }).
-- A phone linked to a player may add it for that player (like actions), and
-- undo it if it's the last event. The host may do anything, as before.
-- player_joined may also carry an avatar; that needs no change here.
--
-- Same rules as src/sync/rules.ts. Bodies below are 0002_hardening.sql's
-- with only the event-type lists changed.

create or replace function public._check_event(p_event jsonb) returns void
language plpgsql immutable as $$
begin
  if jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'Each event must be an object';
  end if;
  if (p_event ->> 'type') is null or (p_event ->> 'type') not in (
    'game_created', 'player_joined', 'player_avatar', 'rebuy', 'player_left', 'player_sat_out', 'player_returned',
    'hand_started', 'action', 'hand_fast_entry', 'pot_awarded', 'game_ended'
  ) then
    raise exception 'Unknown event type';
  end if;
  if jsonb_typeof(p_event -> 'id') is distinct from 'string'
     or length(p_event ->> 'id') not between 1 and 64 then
    raise exception 'Each event needs an id of 1 to 64 characters';
  end if;
  if octet_length(p_event::text) > 8192 then
    raise exception 'That event is too large';
  end if;
end $$;

create or replace function public.append_event(p_room uuid, p_expected_version bigint, p_event jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, p_expected_version);
  v_event jsonb;
begin
  perform _check_event(p_event);
  if not m.is_host then
    if m.player_id is null then
      raise exception 'forbidden: Pick which player you are to take part';
    elsif p_event ->> 'type' not in ('action', 'player_avatar') then
      raise exception 'forbidden: Only the host can do that';
    elsif p_event ->> 'playerId' is distinct from m.player_id then
      raise exception 'forbidden: You can only act for your own seat';
    end if;
  end if;
  if exists (select 1 from events where room_id = p_room and body ->> 'id' = p_event ->> 'id') then
    raise exception 'That event was already added';
  end if;
  if (select count(*) from events where room_id = p_room) >= 20000 then
    raise exception 'This game''s log is full (20,000 events)';
  end if;
  -- Who entered it and when, from the server's point of view.
  v_event := (p_event - 'by' - 'at')
    || jsonb_build_object('by', case when m.is_host then 'host' else m.player_id end, 'at', _now_ms());
  insert into events (room_id, seq, body, created_by)
  values (p_room, (select coalesce(max(seq) + 1, 0) from events where room_id = p_room), v_event, m.uid);
  return _bump(p_room);
end $$;

create or replace function public.undo_last(p_room uuid, p_expected_version bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_limited boolean := _limit_writes();
  m room_members := _lock_room(p_room, p_expected_version);
  v_seq int;
  v_last jsonb;
begin
  select seq, body into v_seq, v_last from events where room_id = p_room order by seq desc limit 1;
  if v_last is null or v_last ->> 'type' = 'game_created' then
    raise exception 'forbidden: Nothing to undo';
  end if;
  if not m.is_host and not (v_last ->> 'type' in ('action', 'player_avatar') and m.player_id is not null
                            and v_last ->> 'playerId' = m.player_id) then
    raise exception 'forbidden: Only the host can undo that';
  end if;
  delete from events where room_id = p_room and seq = v_seq;
  return _bump(p_room);
end $$;
