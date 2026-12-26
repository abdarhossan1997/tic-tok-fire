-- Alternate which slot moves first on every rematch.

alter table public.matches
  add column if not exists starter_slot text not null default 'X';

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
          starter_slot = case when starter_slot = 'X' then 'O' else 'X' end,
          current_turn = case when starter_slot = 'X' then 'O' else 'X' end,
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
