import { createClient } from "@/lib/supabase/client";
import { getIdentity } from "@/lib/player";
import type {
  MatchInfo,
  MatchSnapshot,
  MatchState,
  RpcError,
} from "@/lib/game";

type RpcResult =
  | { ok: true; [key: string]: unknown }
  | { ok: false; error: RpcError | string };

async function call<T extends RpcResult>(
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    console.error(`[rpc ${fn}]`, error);
    return { ok: false, error: "network" } as T;
  }
  return data as T;
}

function identityArgs() {
  const { playerId, token } = getIdentity();
  return { p_player_id: playerId, p_token: token };
}

export function createMatch(
  displayName: string,
  password?: string,
): Promise<RpcResult & { code?: string }> {
  return call("create_match", {
    ...identityArgs(),
    p_display_name: displayName,
    p_password: password || null,
  });
}

export function getMatchInfo(code: string): Promise<RpcResult & Partial<MatchInfo>> {
  return call("get_match_info", { p_code: code });
}

export function joinMatch(
  code: string,
  displayName: string,
  password?: string,
): Promise<RpcResult> {
  return call("join_match", {
    p_code: code,
    ...identityArgs(),
    p_display_name: displayName,
    p_password: password || null,
  });
}

export function getMatchState(
  code: string,
): Promise<RpcResult & Partial<MatchState> & { info?: MatchInfo | { ok: false } }> {
  return call("get_match_state", { p_code: code, ...identityArgs() });
}

export function makeMove(
  code: string,
  cell: number,
): Promise<RpcResult & { match?: MatchSnapshot }> {
  return call("make_move", { p_code: code, ...identityArgs(), p_cell: cell });
}

export function requestRematch(
  code: string,
): Promise<RpcResult & { match?: MatchSnapshot }> {
  return call("request_rematch", { p_code: code, ...identityArgs() });
}

export function leaveMatch(code: string): Promise<RpcResult> {
  return call("leave_match", { p_code: code, ...identityArgs() });
}

export const ERROR_MESSAGES: Record<string, string> = {
  auth_required: "Your session could not be established. Please refresh and try again.",
  unauthorized: "Could not verify your player session. Try reloading the page.",
  not_found: "No match found with that code. Check for typos and try again.",
  expired: "This match has expired.",
  cancelled: "This match was cancelled.",
  completed: "This match has already finished.",
  already_started: "This match has already started.",
  full: "This match already has two players.",
  wrong_password: "Incorrect password. Please try again.",
  password_required: "This match requires a password.",
  password_too_short: "Password must be at least 4 characters.",
  password_too_long: "Password must be at most 64 characters.",
  locked: "Too many failed attempts. Please wait a minute and try again.",
  not_a_member: "You are not a player in this match.",
  not_your_turn: "It's not your turn yet.",
  cell_occupied: "That cell is already taken.",
  invalid_cell: "Invalid move.",
  game_over: "The game is already over.",
  game_not_over: "The game is not finished yet.",
  create_failed: "Could not create the match. Please try again.",
  too_many_matches: "You already have 5 open matches. Finish or leave one first.",
  network: "Network error. Check your connection and try again.",
};

export function errorMessage(error: unknown): string {
  if (typeof error === "string" && ERROR_MESSAGES[error]) {
    return ERROR_MESSAGES[error];
  }
  return "Something went wrong. Please try again.";
}
