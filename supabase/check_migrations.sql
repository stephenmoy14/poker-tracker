-- Paste into Supabase → SQL Editor → Run. Each column says whether that
-- migration has been run on this project. Run any that say false, in
-- number order, once each. Read-only: changes nothing.
select
  to_regclass('public.rooms') is not null                                  as "0001_rooms",
  to_regproc('public._check_event') is not null                            as "0002_hardening",
  to_regproc('public.ping') is not null                                    as "0003_keepalive",
  to_regproc('public.heartbeat') is not null                               as "0004_host_handover",
  to_regproc('public.set_away') is not null                                as "0005_expiry_limits_away",
  coalesce(position('player_avatar' in
    pg_get_functiondef(to_regproc('public._check_event'))) > 0, false)     as "0006_avatars",
  coalesce(position('seats_swapped' in
    pg_get_functiondef(to_regproc('public._check_event'))) > 0, false)     as "0007_seat_swaps";
