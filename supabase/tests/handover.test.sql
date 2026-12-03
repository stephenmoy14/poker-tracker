\set ON_ERROR_STOP 1
\set QUIET 1
-- Tests for 0004_host_handover.sql. Run after rooms.test.sql (reuses its t.* helpers).

\set host  'bbbbbbbb-1111-1111-1111-111111111111'
\set annp  'bbbbbbbb-2222-2222-2222-222222222222'
\set benp  'bbbbbbbb-3333-3333-3333-333333333333'
\set outsider 'bbbbbbbb-4444-4444-4444-444444444444'

set role authenticated;
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select room_id, code from create_room('Handover', '[
  {"id":"k1","type":"game_created","config":{"smallBlind":10,"bigBlind":25,"unit":5,"currency":"USD","maxSeats":10}},
  {"id":"k2","type":"player_joined","playerId":"ann","name":"Ann","seat":1,"buyIn":1000}
]'::jsonb) \gset
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select join_room(:'code') \gset x_
select set_config('request.jwt.claim.sub', :'benp', false) \gset x_
select join_room(:'code') \gset x_

-- Heartbeat and presence
select t.check((select count(*) from jsonb_object_keys(heartbeat(:'room_id'))) = 3, 'heartbeat lists every phone in the room');
select t.check((heartbeat(:'room_id') -> :'host' ->> 'seenAgo')::int = 0, 'a phone that just joined counts as seen now');
select t.check((select bool_and(m ? 'seenAgo') from jsonb_array_elements(room_snapshot(:'room_id') -> 'members') m), 'the snapshot says when each phone was last seen');
select set_config('request.jwt.claim.sub', :'outsider', false) \gset x_
select t.expect_error(format('select heartbeat(%L)', :'room_id'), 'not in this game');

-- Claiming while the host is still around
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select t.expect_error(format('select claim_host(%L)', :'room_id'), 'connected again');
reset role;
update room_members set last_seen = now() - interval '40 seconds' where room_id = :'room_id' and uid = :'host';
set role authenticated;
select t.check((heartbeat(:'room_id') -> :'host' ->> 'seenAgo')::int between 39 and 41, 'heartbeat reports how long the host has been quiet');
select t.expect_error(format('select claim_host(%L)', :'room_id'), 'connected again');

-- The host's phone comes back before 50 seconds: claiming is refused again.
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select heartbeat(:'room_id') \gset x_
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select t.check((heartbeat(:'room_id') -> :'host' ->> 'seenAgo')::int = 0, 'the host checking in resets the clock');

-- Silent 50+ seconds: Ann claims.
reset role;
update room_members set last_seen = now() - interval '60 seconds' where room_id = :'room_id' and uid = :'host';
set role authenticated;
select claim_host(:'room_id');
select t.check((select is_host from room_members where room_id = :'room_id' and uid = :'annp'), 'Ann claimed host after the host went quiet');
select t.check((select count(*) from room_members where room_id = :'room_id' and is_host) = 1, 'still exactly one host');
select t.check((select host_uid from rooms where id = :'room_id') = :'annp', 'rooms.host_uid follows');
select t.expect_error(format('select claim_host(%L)', :'room_id'), 'already the host');

-- Ben was a moment too late: Ann is the host now and she's online.
select set_config('request.jwt.claim.sub', :'benp', false) \gset x_
select t.expect_error(format('select claim_host(%L)', :'room_id'), 'connected again');

-- The old host lost host powers.
select set_config('request.jwt.claim.sub', :'host', false) \gset x_
select t.expect_error(format('select replace_log(%L, 1, %L)', :'room_id', '[{"id":"k1","type":"game_created"}]'), 'Only the host');
select t.expect_error(format('select transfer_host(%L, %L)', :'room_id', :'host'), 'Only the host');

-- Hand-over by the host
select set_config('request.jwt.claim.sub', :'annp', false) \gset x_
select t.expect_error(format('select transfer_host(%L, %L)', :'room_id', :'annp'), 'already the host');
select t.expect_error(format('select transfer_host(%L, %L)', :'room_id', :'outsider'), 'isn''t in this game');
select transfer_host(:'room_id', :'benp');
select t.check((select uid from room_members where room_id = :'room_id' and is_host) = :'benp', 'Ann handed host to Ben');
select t.expect_error(format('select transfer_host(%L, %L)', :'room_id', :'annp'), 'Only the host');

-- Two hosts can't exist even by direct write (index).
reset role;
select t.expect_error(format('update room_members set is_host = true where room_id = %L and uid = %L', :'room_id', :'annp'), 'room_members_one_host');
set role authenticated;
select t.expect_error(format('select _make_host(%L, %L)', :'room_id', :'annp'), 'permission denied');
reset role;
\echo ALL HANDOVER TESTS PASSED
