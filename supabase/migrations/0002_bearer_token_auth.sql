-- Migration 0002 — bearer-token player identity (replaces anonymous auth)
--
-- Anonymous sign-ins are disabled on this project, so auth.uid() is always
-- NULL. This migration switches every RPC to an explicit player identity:
--   * match_players.player_id  — client-generated UUID, identifies the seat
--   * player_credentials.token_hash — SHA-256 of a client-generated secret
--     stored ONLY in this table (no client grants), so a match member can
--     see the opponent's player_id but can never impersonate them.
--
-- Because RLS can no longer verify membership, table SELECT grants are
-- revoked entirely (prevents enumeration of all matches). Clients sync via
-- Realtime Broadcast + polling instead of postgres_changes.

create table if not exists public.player_credentials (
  match_id   text not null,
  player_id  uuid not null,
  token_hash text not null,
  primary key (match_id, player_id),
  foreign key (match_id, player_id)
    references public.match_players (match_id, player_id) on delete cascade
);

alter table public.player_credentials enable row level security;
revoke all on public.player_credentials from anon, authenticated;

-- Lock down direct table reads: no SELECT for clients at all.
revoke select on public.matches       from anon, authenticated;
revoke select on public.match_players from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public._token_hash(p_token text)
returns text
language sql immutable security definer
set search_path = ''
as $$
  select encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

-- Returns the caller's player row only when player_id AND token both match.
create or replace function public._check_player(
  p_match_id text,
  p_player_id uuid,
  p_token text
)
returns public.match_players
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_row public.match_players;
begin
  if p_player_id is null or p_token is null or length(p_token) < 16 then
    return null;
  end if;
  select mp.* into v_row
  from public.match_players mp
  join public.player_credentials pc
    on pc.match_id = mp.match_id and pc.player_id = mp.player_id
  where mp.match_id = p_match_id
    and mp.player_id = p_player_id
    and pc.token_hash = public._token_hash(p_token);
  if not found then
    return null;
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Replace all RPCs with (player_id, token) signatures.
-- ---------------------------------------------------------------------------

drop function if exists public.create_match(text, text);
drop function if exists public.join_match(text, text, text);
drop function if exists public.get_match_state(text);
drop function if exists public.make_move(text, integer);
drop function if exists public.request_rematch(text);
drop function if exists public.leave_match(text);

create or replace function public.create_match(
  p_player_id uuid,
  p_token text,
  p_display_name text,
  p_password text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name    text := public._clean_name(p_display_name);
  v_pass    text := nullif(btrim(coalesce(p_password, '')), '');
  v_code    text;
  v_attempt int := 0;
  v_open    int;
begin
  if p_player_id is null or p_token is null or length(p_token) < 16 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  v_name := coalesce(v_name, 'Player');
  if length(v_pass) > 64 then
    return jsonb_build_object('ok', false, 'error', 'password_too_long');
  end if;
  if v_pass is not null and length(v_pass) < 4 then
    return jsonb_build_object('ok', false, 'error', 'password_too_short');
  end if;

  -- Abuse dampener: at most 5 open matches per player identity.
  select count(*) into v_open
  from public.match_players mp
  join public.matches m on m.id = mp.match_id
  where mp.player_id = p_player_id
    and mp.left_at is null
    and m.status in ('waiting', 'active');
  if v_open >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many_matches');
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_code := (
      select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', floor(random() * 31 + 1)::int, 1), '')
      from generate_series(1, 6)
    );
    begin
      insert into public.matches (id, has_password)
      values (v_code, v_pass is not null);
      exit;
    exception when unique_violation then
      if v_attempt >= 8 then
        return jsonb_build_object('ok', false, 'error', 'create_failed');
      end if;
    end;
  end loop;

  if v_pass is not null then
    insert into public.match_credentials (match_id, password_hash)
    values (v_code, extensions.crypt(v_pass, extensions.gen_salt('bf')));
  end if;

  insert into public.match_players (match_id, player_id, slot, display_name)
  values (v_code, p_player_id, 'X', v_name);

  insert into public.player_credentials (match_id, player_id, token_hash)
  values (v_code, p_player_id, public._token_hash(p_token));

  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;

create or replace function public.join_match(
  p_code text,
  p_player_id uuid,
  p_token text,
  p_display_name text,
  p_password text default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match    public.matches;
  v_name     text := public._clean_name(p_display_name);
  v_pass     text := nullif(btrim(coalesce(p_password, '')), '');
  v_cred     public.match_credentials;
  v_count    int;
  v_existing public.match_players;
begin
  if p_player_id is null or p_token is null or length(p_token) < 16 then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  -- Idempotent rejoin: an existing member with the right token gets back in.
  select * into v_existing from public.match_players
    where match_id = v_match.id and player_id = p_player_id;
  if found then
    if public._check_player(v_match.id, p_player_id, p_token) is null then
      return jsonb_build_object('ok', false, 'error', 'unauthorized');
    end if;
    update public.match_players set left_at = null
      where match_id = v_match.id and player_id = p_player_id;
    return jsonb_build_object('ok', true, 'rejoined', true);
  end if;

  if v_match.status = 'expired' then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;
  if v_match.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'cancelled');
  end if;
  if v_match.status = 'completed' then
    return jsonb_build_object('ok', false, 'error', 'completed');
  end if;
  if v_match.status <> 'waiting' then
    return jsonb_build_object('ok', false, 'error', 'already_started');
  end if;

  select count(*) into v_count from public.match_players
    where match_id = v_match.id and left_at is null;
  if v_count >= 2 then
    return jsonb_build_object('ok', false, 'error', 'full');
  end if;

  if v_match.has_password then
    select * into v_cred from public.match_credentials where match_id = v_match.id;
    if v_cred.locked_until is not null and v_cred.locked_until > now() then
      return jsonb_build_object('ok', false, 'error', 'locked');
    end if;
    if v_pass is null or extensions.crypt(v_pass, v_cred.password_hash) <> v_cred.password_hash then
      update public.match_credentials
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5
                                then now() + interval '60 seconds' else locked_until end
        where match_id = v_match.id;
      return jsonb_build_object('ok', false, 'error', 'wrong_password');
    end if;
    update public.match_credentials
      set failed_attempts = 0, locked_until = null
      where match_id = v_match.id;
  end if;

  v_name := coalesce(v_name, 'Player');

  insert into public.match_players (match_id, player_id, slot, display_name)
  values (v_match.id, p_player_id, 'O', v_name)
  on conflict (match_id, slot) do nothing;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'full');
  end if;

  insert into public.player_credentials (match_id, player_id, token_hash)
  values (v_match.id, p_player_id, public._token_hash(p_token));

  update public.matches
    set status = 'active',
        expires_at = now() + interval '24 hours',
        updated_at = now()
    where id = v_match.id;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.get_match_state(
  p_code text,
  p_player_id uuid,
  p_token text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match public.matches;
  v_you   public.match_players;
begin
  select * into v_match from public.matches where id = upper(btrim(p_code));
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = p_player_id;
  if not found or public._check_player(v_match.id, p_player_id, p_token) is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_member',
      'info', public.get_match_info(v_match.id));
  end if;

  return jsonb_build_object(
    'ok', true,
    'you', jsonb_build_object(
      'player_id', v_you.player_id,
      'slot', v_you.slot,
      'display_name', v_you.display_name,
      'left_at', v_you.left_at
    ),
    'match', public._match_snapshot(v_match.id),
    'server_time', now()
  );
end;
$$;

create or replace function public.make_move(
  p_code text,
  p_player_id uuid,
  p_token text,
  p_cell integer
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match  public.matches;
  v_you    public.match_players;
  v_board  jsonb;
  v_winner text;
begin
  if p_cell is null or p_cell < 0 or p_cell > 8 then
    return jsonb_build_object('ok', false, 'error', 'invalid_cell');
  end if;

  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = p_player_id;
  if not found or v_you.left_at is not null
     or public._check_player(v_match.id, p_player_id, p_token) is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_member');
  end if;
  if v_match.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'game_over');
  end if;
  if v_you.slot <> v_match.current_turn then
    return jsonb_build_object('ok', false, 'error', 'not_your_turn');
  end if;

  v_board := v_match.board;
  if v_board ->> p_cell is not null then
    return jsonb_build_object('ok', false, 'error', 'cell_occupied');
  end if;

  v_board := jsonb_set(v_board, array[p_cell::text], to_jsonb(v_you.slot::text));
  v_winner := public._winner_for(v_board);

  if v_winner is not null then
    update public.matches
      set board = v_board, move_count = move_count + 1,
          winner = v_winner, status = 'completed', updated_at = now()
      where id = v_match.id;
  elsif v_match.move_count + 1 >= 9 then
    update public.matches
      set board = v_board, move_count = move_count + 1,
          winner = 'draw', status = 'completed', updated_at = now()
      where id = v_match.id;
  else
    update public.matches
      set board = v_board, move_count = move_count + 1,
          current_turn = case when current_turn = 'X' then 'O' else 'X' end,
          updated_at = now()
      where id = v_match.id;
  end if;

  return jsonb_build_object('ok', true, 'match', public._match_snapshot(v_match.id));
end;
$$;

create or replace function public.request_rematch(
  p_code text,
  p_player_id uuid,
  p_token text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match public.matches;
  v_you   public.match_players;
begin
  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = p_player_id;
  if not found or v_you.left_at is not null
     or public._check_player(v_match.id, p_player_id, p_token) is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_member');
  end if;
  if v_match.status <> 'completed' then
    return jsonb_build_object('ok', false, 'error', 'game_not_over');
  end if;

  if v_you.slot = 'X' then
    update public.matches set rematch_x = not rematch_x where id = v_match.id;
  else
    update public.matches set rematch_o = not rematch_o where id = v_match.id;
  end if;

  select * into v_match from public.matches where id = v_match.id;

  if v_match.rematch_x and v_match.rematch_o then
    update public.matches
      set status = 'active',
          board = '[null,null,null,null,null,null,null,null,null]'::jsonb,
          current_turn = 'X',
          winner = null,
          move_count = 0,
          rematch_x = false,
          rematch_o = false,
          expires_at = now() + interval '24 hours',
          updated_at = now()
      where id = v_match.id;
  end if;

  return jsonb_build_object('ok', true, 'match', public._match_snapshot(v_match.id));
end;
$$;

create or replace function public.leave_match(
  p_code text,
  p_player_id uuid,
  p_token text
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match  public.matches;
  v_you    public.match_players;
  v_others int;
  v_opp    text;
begin
  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = p_player_id;
  if not found then
    return jsonb_build_object('ok', true);
  end if;
  if public._check_player(v_match.id, p_player_id, p_token) is null then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  update public.match_players set left_at = now()
    where match_id = v_match.id and player_id = p_player_id;

  select count(*) into v_others from public.match_players
    where match_id = v_match.id and left_at is null and player_id <> p_player_id;

  if v_match.status = 'waiting' then
    if v_others = 0 then
      update public.matches set status = 'cancelled', updated_at = now() where id = v_match.id;
    end if;
  elsif v_match.status = 'active' then
    if v_others = 1 then
      select slot into v_opp from public.match_players
        where match_id = v_match.id and left_at is null and player_id <> p_player_id;
      update public.matches
        set status = 'completed', winner = v_opp, updated_at = now()
        where id = v_match.id;
    elsif v_others = 0 then
      update public.matches set status = 'cancelled', updated_at = now() where id = v_match.id;
    end if;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- Old helper and the auth.uid()-based policies are obsolete: clients no
-- longer hold Supabase sessions, so membership is enforced inside the RPCs.
drop policy if exists "members read matches"  on public.matches;
drop policy if exists "members read players" on public.match_players;
drop function if exists public._is_member(text, uuid);

-- Grants for the new signatures.
revoke all on function public._token_hash(text)        from public, anon, authenticated;
revoke all on function public._check_player(text, uuid, text) from public, anon, authenticated;
revoke all on function public.create_match(uuid, text, text, text)   from public;
revoke all on function public.join_match(text, uuid, text, text, text) from public;
revoke all on function public.get_match_state(text, uuid, text)      from public;
revoke all on function public.make_move(text, uuid, text, integer)   from public;
revoke all on function public.request_rematch(text, uuid, text)      from public;
revoke all on function public.leave_match(text, uuid, text)          from public;

grant execute on function public.create_match(uuid, text, text, text)     to anon, authenticated;
grant execute on function public.join_match(text, uuid, text, text, text) to anon, authenticated;
grant execute on function public.get_match_state(text, uuid, text)        to anon, authenticated;
grant execute on function public.make_move(text, uuid, text, integer)     to anon, authenticated;
grant execute on function public.request_rematch(text, uuid, text)        to anon, authenticated;
grant execute on function public.leave_match(text, uuid, text)            to anon, authenticated;
