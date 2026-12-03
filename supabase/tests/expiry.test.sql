\set ON_ERROR_STOP 1
\set QUIET 1
-- Tests for 0005_expiry_limits_away.sql. Run after rooms.test.sql (reuses its t.* helpers).

\set host  'cccccccc-1111-1111-1111-111111111111'
\set annp  'cccccccc-2222-2222-2222-222222222222'
\set busy  'cccccccc-3333-3333-3333-333333333333'

set role authenticated;
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select room_id, code from create_room('Expiry', '[
  {"id":"x1","type":"game_created","config":{"smallBlind":10,"bigBlind":25,"unit":5,"currency":"USD","maxSeats":10}},
  {"id":"x2","type":"player_joined","playerId":"ann","name":"Ann","seat":1,"buyIn":1000}
]'::jsonb) \gset
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select join_room(:'code') \gset x_
select claim_player(:'room_id', 'ann');

-- ── Away ──
select t.check(not (heartbeat(:'room_id') -> :'host' ->> 'away')::boolean, 'phones start not away');
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select set_away(:'room_id', true, 1000);
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select t.check((heartbeat(:'room_id') -> :'host' ->> 'away')::boolean, 'the host''s phone said it was going to sleep');
select t.check((select bool_or((m ->> 'away')::boolean) from jsonb_array_elements(room_snapshot(:'room_id') -> 'members') m), 'the snapshot shows it too');

-- Away for 2 minutes: still too soon (5 minutes for a locked phone).
reset role;
update room_members set last_seen = now() - interval '120 seconds' where room_id = :'room_id' and uid = :'host';
set role authenticated;
select t.expect_error(format('select claim_host(%L)', :'room_id'), 'only locked');
-- Away for 5 minutes: Ann can take over.
reset role;
update room_members set last_seen = now() - interval '300 seconds' where room_id = :'room_id' and uid = :'host';
set role authenticated;
select claim_host(:'room_id');
select t.check((select is_host from room_members where room_id = :'room_id' and uid = :'annp'), 'Ann took over after the host was asleep 5 minutes');
select t.check(not (select away from room_members where room_id = :'room_id' and uid = :'annp'), 'the new host isn''t away');
select transfer_host(:'room_id', :'host');

-- A late "away" can't undo a later "closed"; a heartbeat clears away.
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select set_away(:'room_id', false, 3000);
select set_away(:'room_id', true, 2000);
select t.check(not (select away from room_members where room_id = :'room_id' and uid = :'host'), 'an older away message arriving late is ignored');
select set_away(:'room_id', true, 4000);
select heartbeat(:'room_id') \gset x_
select t.check(not (select away from room_members where room_id = :'room_id' and uid = :'host'), 'a heartbeat means awake again');
-- A closed (not away) host: the short wait applies.
select set_away(:'room_id', false, 5000);
reset role;
update room_members set last_seen = now() - interval '60 seconds' where room_id = :'room_id' and uid = :'host';
set role authenticated;
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select claim_host(:'room_id');
select t.check((select is_host from room_members where room_id = :'room_id' and uid = :'annp'), 'a closed host can be replaced after a minute');

-- ── Deleting ──
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select t.expect_error(format('select delete_room(%L)', :'room_id'), 'Only the host');
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select delete_room(:'room_id');
reset role;
select t.check(not exists (select 1 from events where room_id = :'room_id'), 'deleting a game removes its events');
set role authenticated;
select t.expect_error(format('select room_snapshot(%L)', :'room_id'), 'was deleted');
select t.expect_error(format('select heartbeat(%L)', :'room_id'), 'was deleted');
select t.check(join_room(:'code') is null, 'its code no longer works');

-- ── 5 unfinished games per host ──
select set_config('request.jwt.claim.sub', :'busy', false) \gset x_
select set_config('t.cfg', '{"id":"g","type":"game_created","config":{"smallBlind":10,"bigBlind":25,"unit":5,"currency":"USD","maxSeats":10}}', false) \gset x_
select room_id as first_room from create_room('One', jsonb_build_array(current_setting('t.cfg')::jsonb)) \gset
do $$ begin for i in 2..5 loop perform create_room('More', jsonb_build_array(current_setting('t.cfg')::jsonb)); end loop; end $$;
select t.expect_error(format('select create_room(%L, %L)', 'Six', jsonb_build_array(current_setting('t.cfg')::jsonb)), 'already hosting 5');
-- Ending one frees a slot.
select append_event(:'first_room', 1, '{"id":"end","type":"game_ended"}') \gset x_
select t.check((select count(*) from create_room('Six', jsonb_build_array(current_setting('t.cfg')::jsonb))) = 1, 'ending a game frees a slot');
select t.expect_error(format('select create_room(%L, %L)', 'Seven', jsonb_build_array(current_setting('t.cfg')::jsonb)), 'already hosting 5');
select t.expect_error('select _create_room_unlimited(''x'', ''[]'')', 'permission denied');

-- ── Expiry ──
reset role;
update room_members set last_seen = now() - interval '15 days' where room_id = :'first_room';
update room_members set last_seen = now() - interval '13 days'
  where uid = :'busy' and room_id <> :'first_room' and room_id = (select room_id from room_members where uid = :'busy' and room_id <> :'first_room' limit 1);
set role anon;
select t.check(ping() = 'ok', 'the daily ping still answers');
reset role;
select t.check(not exists (select 1 from rooms where id = :'first_room'), 'a game nobody opened for 14 days is deleted');
select t.check((select count(*) from room_members where uid = :'busy') = 5, 'games opened within 14 days stay');
\echo ALL EXPIRY TESTS PASSED
