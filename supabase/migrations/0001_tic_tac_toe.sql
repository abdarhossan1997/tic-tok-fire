-- Multiplayer Tic-Tac-Toe — schema, RPC functions, RLS, realtime
-- Run in the Supabase SQL Editor (or `supabase db push` once linked).
--
-- Security model:
--   * Players authenticate with Supabase ANONYMOUS sign-in, so every call
--     carries a real auth.uid(). No passwords/accounts are ever stored.
--   * Tables are read-only for clients (SELECT via RLS for match members).
--     ALL mutations go through SECURITY DEFINER functions that re-validate
--     membership, turn order, occupancy and match lifecycle under a row lock.
--   * Room passwords are bcrypt-hashed (pgcrypto) into match_credentials,
--     a table with NO grants to anon/authenticated — it is only reachable
--     inside the definer functions below.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.matches (
  id            text primary key,               -- 6-char share code, e.g. 'K7P2QX'
  status        text not null default 'waiting'
                check (status in ('waiting', 'active', 'completed', 'cancelled', 'expired')),
  board         jsonb not null default '[null,null,null,null,null,null,null,null,null]'::jsonb,
  current_turn  text not null default 'X' check (current_turn in ('X', 'O')),
  winner        text check (winner in ('X', 'O', 'draw')),
  move_count    integer not null default 0,
  has_password  boolean not null default false,
  rematch_x     boolean not null default false,
  rematch_o     boolean not null default false,
  expires_at    timestamptz not null default (now() + interval '24 hours'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.match_players (
  match_id     text not null references public.matches(id) on delete cascade,
  player_id    uuid not null,
  slot         text not null check (slot in ('X', 'O')),
  display_name text not null,
  joined_at    timestamptz not null default now(),
  left_at      timestamptz,
  primary key (match_id, player_id),
  unique (match_id, slot)                   -- hard guarantee: max one player per slot
);

create table if not exists public.match_credentials (
  match_id       text primary key references public.matches(id) on delete cascade,
  password_hash  text not null,
  failed_attempts integer not null default 0,
  locked_until   timestamptz
);

create index if not exists match_players_player_idx on public.match_players(player_id);
create index if not exists matches_expires_idx on public.matches(expires_at) where status in ('waiting', 'active');

-- ---------------------------------------------------------------------------
-- Grants & RLS — clients may only SELECT, and only as match members.
-- ---------------------------------------------------------------------------

revoke all on public.matches            from anon, authenticated;
revoke all on public.match_players      from anon, authenticated;
revoke all on public.match_credentials  from anon, authenticated;

grant select on public.matches      to anon, authenticated;
grant select on public.match_players to anon, authenticated;
-- match_credentials: intentionally no grants.

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'matches'
  ) then
    alter publication supabase_realtime add table public.matches;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'match_players'
  ) then
    alter publication supabase_realtime add table public.match_players;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public._is_member(p_match_id text, p_player uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.match_players
    where match_id = p_match_id and player_id = p_player
  );
$$;

create or replace function public._match_snapshot(p_match_id text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'status', m.status,
    'board', m.board,
    'current_turn', m.current_turn,
    'winner', m.winner,
    'move_count', m.move_count,
    'has_password', m.has_password,
    'rematch_x', m.rematch_x,
    'rematch_o', m.rematch_o,
    'expires_at', m.expires_at,
    'created_at', m.created_at,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'player_id', p.player_id,
        'slot', p.slot,
        'display_name', p.display_name,
        'joined_at', p.joined_at,
        'left_at', p.left_at
      ) order by p.slot)
      from public.match_players p
      where p.match_id = m.id
    ), '[]'::jsonb)
  )
  from public.matches m
  where m.id = p_match_id;
$$;

create or replace function public._expire_if_needed(p_match public.matches)
returns public.matches
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match public.matches := p_match;
begin
  if v_match.expires_at < now() and v_match.status in ('waiting', 'active') then
    update public.matches
      set status = 'expired', updated_at = now()
      where id = v_match.id
      returning * into v_match;
  end if;
  return v_match;
end;
$$;

create or replace function public._clean_name(p_name text)
returns text
language sql immutable security definer
set search_path = ''
as $$
  select left(nullif(btrim(coalesce(p_name, '')), ''), 24);
$$;

-- Win detection shared with the client (0-indexed cells).
create or replace function public._winner_for(p_board jsonb)
returns text
language sql immutable security definer
set search_path = ''
as $$
  select case
    when p_board->>0 = p_board->>1 and p_board->>1 = p_board->>2 and p_board->>0 is not null then p_board->>0
    when p_board->>3 = p_board->>4 and p_board->>4 = p_board->>5 and p_board->>3 is not null then p_board->>3
    when p_board->>6 = p_board->>7 and p_board->>7 = p_board->>8 and p_board->>6 is not null then p_board->>6
    when p_board->>0 = p_board->>3 and p_board->>3 = p_board->>6 and p_board->>0 is not null then p_board->>0
    when p_board->>1 = p_board->>4 and p_board->>4 = p_board->>7 and p_board->>1 is not null then p_board->>1
    when p_board->>2 = p_board->>5 and p_board->>5 = p_board->>8 and p_board->>2 is not null then p_board->>2
    when p_board->>0 = p_board->>4 and p_board->>4 = p_board->>8 and p_board->>0 is not null then p_board->>0
    when p_board->>2 = p_board->>4 and p_board->>4 = p_board->>6 and p_board->>2 is not null then p_board->>2
    else null
  end;
$$;

-- ---------------------------------------------------------------------------
-- RLS (enabled after helpers exist, since policies call _is_member)
-- ---------------------------------------------------------------------------

alter table public.matches           enable row level security;
alter table public.match_players     enable row level security;
alter table public.match_credentials enable row level security;

-- Policies go through the SECURITY DEFINER helper so the match_players
-- policy does not recurse into its own table's RLS.
create policy "members read matches"
  on public.matches for select to authenticated
  using (public._is_member(matches.id, auth.uid()));

create policy "members read players"
  on public.match_players for select to authenticated
  using (public._is_member(match_players.match_id, auth.uid()));

-- No INSERT/UPDATE/DELETE policies exist: writes are impossible except
-- through the SECURITY DEFINER functions below.

-- ---------------------------------------------------------------------------
-- create_match(display_name, password?) -> { ok, code } | { ok:false, error }
-- ---------------------------------------------------------------------------

create or replace function public.create_match(p_display_name text, p_password text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_name    text := public._clean_name(p_display_name);
  v_pass    text := nullif(btrim(coalesce(p_password, '')), '');
  v_code    text;
  v_attempt int := 0;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;
  v_name := coalesce(v_name, 'Player');
  if length(v_pass) > 64 then
    return jsonb_build_object('ok', false, 'error', 'password_too_long');
  end if;
  if v_pass is not null and length(v_pass) < 4 then
    return jsonb_build_object('ok', false, 'error', 'password_too_short');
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
  values (v_code, v_uid, 'X', v_name);

  return jsonb_build_object('ok', true, 'code', v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- get_match_info(code) -> safe public info for the join screen (no secrets)
-- ---------------------------------------------------------------------------

create or replace function public.get_match_info(p_code text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_match public.matches;
begin
  select * into v_match from public.matches where id = upper(btrim(p_code));
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  return jsonb_build_object(
    'ok', true,
    'status', v_match.status,
    'has_password', v_match.has_password,
    'player_count', (select count(*) from public.match_players where match_id = v_match.id and left_at is null),
    'expires_at', v_match.expires_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- join_match(code, display_name, password?) -> { ok } | { ok:false, error }
-- Serialized per-match via SELECT ... FOR UPDATE so simultaneous joins are safe.
-- ---------------------------------------------------------------------------

create or replace function public.join_match(p_code text, p_display_name text, p_password text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_match    public.matches;
  v_name     text := public._clean_name(p_display_name);
  v_pass     text := nullif(btrim(coalesce(p_password, '')), '');
  v_cred     public.match_credentials;
  v_count    int;
  v_existing public.match_players;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;

  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  -- Idempotent rejoin: an existing member always gets back in.
  select * into v_existing from public.match_players
    where match_id = v_match.id and player_id = v_uid;
  if found then
    update public.match_players set left_at = null where match_id = v_match.id and player_id = v_uid;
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

  -- Password check (only when the match is protected).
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
  values (v_match.id, v_uid, 'O', v_name)
  on conflict (match_id, slot) do nothing;

  if not found then
    -- Slot was taken between the count check and insert (defensive; the
    -- FOR UPDATE lock makes this unreachable in practice).
    return jsonb_build_object('ok', false, 'error', 'full');
  end if;

  update public.matches
    set status = 'active',
        expires_at = now() + interval '24 hours',
        updated_at = now()
    where id = v_match.id;

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- get_match_state(code) -> full state for members; error otherwise.
-- ---------------------------------------------------------------------------

create or replace function public.get_match_state(p_code text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_match public.matches;
  v_you   public.match_players;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;

  select * into v_match from public.matches where id = upper(btrim(p_code));
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = v_uid;
  if not found then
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

-- ---------------------------------------------------------------------------
-- make_move(code, cell_index 0-8) -> { ok, match } | { ok:false, error }
-- ---------------------------------------------------------------------------

create or replace function public.make_move(p_code text, p_cell integer)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_match  public.matches;
  v_you    public.match_players;
  v_board  jsonb;
  v_winner text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;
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
    where match_id = v_match.id and player_id = v_uid;
  if not found or v_you.left_at is not null then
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
      set board = v_board,
          move_count = move_count + 1,
          winner = v_winner,
          status = 'completed',
          updated_at = now()
      where id = v_match.id;
  elsif v_match.move_count + 1 >= 9 then
    update public.matches
      set board = v_board,
          move_count = move_count + 1,
          winner = 'draw',
          status = 'completed',
          updated_at = now()
      where id = v_match.id;
  else
    update public.matches
      set board = v_board,
          move_count = move_count + 1,
          current_turn = case when current_turn = 'X' then 'O' else 'X' end,
          updated_at = now()
      where id = v_match.id;
  end if;

  return jsonb_build_object('ok', true, 'match', public._match_snapshot(v_match.id));
end;
$$;

-- ---------------------------------------------------------------------------
-- request_rematch(code) -> toggles caller's flag; auto-resets when both agree.
-- ---------------------------------------------------------------------------

create or replace function public.request_rematch(p_code text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_match public.matches;
  v_you   public.match_players;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;

  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  v_match := public._expire_if_needed(v_match);

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = v_uid;
  if not found or v_you.left_at is not null then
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

  -- Both players agreed: reset the board atomically.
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

-- ---------------------------------------------------------------------------
-- leave_match(code) -> removes caller; may cancel/complete the match.
-- ---------------------------------------------------------------------------

create or replace function public.leave_match(p_code text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_match  public.matches;
  v_you    public.match_players;
  v_others int;
  v_opp    text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'auth_required');
  end if;

  select * into v_match from public.matches
    where id = upper(btrim(p_code))
    for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select * into v_you from public.match_players
    where match_id = v_match.id and player_id = v_uid;
  if not found then
    return jsonb_build_object('ok', true);  -- already gone
  end if;

  update public.match_players set left_at = now()
    where match_id = v_match.id and player_id = v_uid;

  select count(*) into v_others from public.match_players
    where match_id = v_match.id and left_at is null and player_id <> v_uid;

  if v_match.status = 'waiting' then
    if v_others = 0 then
      update public.matches set status = 'cancelled', updated_at = now() where id = v_match.id;
    end if;
  elsif v_match.status = 'active' then
    if v_others = 1 then
      -- Remaining player wins by forfeit.
      select slot into v_opp from public.match_players
        where match_id = v_match.id and left_at is null and player_id <> v_uid;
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

-- ---------------------------------------------------------------------------
-- Grants: only the public RPC surface is callable.
-- ---------------------------------------------------------------------------

revoke all on function public.create_match(text, text)            from public;
revoke all on function public.get_match_info(text)                from public;
revoke all on function public.join_match(text, text, text)        from public;
revoke all on function public.get_match_state(text)               from public;
revoke all on function public.make_move(text, integer)            from public;
revoke all on function public.request_rematch(text)               from public;
revoke all on function public.leave_match(text)                   from public;
revoke all on function public._match_snapshot(text)               from public, anon, authenticated;
revoke all on function public._expire_if_needed(public.matches)   from public, anon, authenticated;
revoke all on function public._clean_name(text)                   from public, anon, authenticated;
revoke all on function public._winner_for(jsonb)                  from public, anon, authenticated;

grant execute on function public.create_match(text, text)          to anon, authenticated;
grant execute on function public.get_match_info(text)              to anon, authenticated;
grant execute on function public.join_match(text, text, text)      to anon, authenticated;
grant execute on function public.get_match_state(text)             to anon, authenticated;
grant execute on function public.make_move(text, integer)          to anon, authenticated;
grant execute on function public.request_rematch(text)             to anon, authenticated;
grant execute on function public.leave_match(text)                 to anon, authenticated;
-- _is_member must stay callable: RLS policies evaluate it as the querying role.
grant execute on function public._is_member(text, uuid)            to authenticated;
