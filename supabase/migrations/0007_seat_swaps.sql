-- Poker Tracker: the host can reorder the table. Run after 0006_avatars.sql.
--
-- Adds the seats_swapped event ({ a, b }: two players trade seats, between
-- hands). Only the host can add it; append_event already refuses anything
-- but actions and avatars from other phones, so only the type list changes.
--
-- Same rules as src/sync/rules.ts.

create or replace function public._check_event(p_event jsonb) returns void
language plpgsql immutable as $$
begin
  if jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'Each event must be an object';
  end if;
  if (p_event ->> 'type') is null or (p_event ->> 'type') not in (
    'game_created', 'player_joined', 'player_avatar', 'seats_swapped', 'rebuy', 'player_left', 'player_sat_out',
    'player_returned', 'hand_started', 'action', 'hand_fast_entry', 'pot_awarded', 'game_ended'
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
