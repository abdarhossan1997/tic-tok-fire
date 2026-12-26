export type CellValue = "X" | "O" | null;
export type Board = CellValue[];
export type MatchStatus =
  | "waiting"
  | "active"
  | "completed"
  | "cancelled"
  | "expired";
export type Slot = "X" | "O";
export type Winner = Slot | "draw" | null;

export interface MatchPlayer {
  player_id: string;
  slot: Slot;
  display_name: string;
  joined_at: string;
  left_at: string | null;
}

export interface MatchSnapshot {
  id: string;
  status: MatchStatus;
  board: Board;
  current_turn: Slot;
  winner: Winner;
  move_count: number;
  has_password: boolean;
  rematch_x: boolean;
  rematch_o: boolean;
  expires_at: string;
  created_at: string;
  players: MatchPlayer[];
}

export interface YouInfo {
  player_id: string;
  slot: Slot;
  display_name: string;
  left_at: string | null;
}

export interface MatchState {
  ok: true;
  you: YouInfo;
  match: MatchSnapshot;
  server_time: string;
}

export interface MatchInfo {
  ok: true;
  status: MatchStatus;
  has_password: boolean;
  player_count: number;
  expires_at: string;
}

export type RpcError =
  | "auth_required"
  | "not_found"
  | "expired"
  | "cancelled"
  | "completed"
  | "already_started"
  | "full"
  | "wrong_password"
  | "password_required"
  | "password_too_short"
  | "password_too_long"
  | "locked"
  | "not_a_member"
  | "not_your_turn"
  | "cell_occupied"
  | "invalid_cell"
  | "game_over"
  | "game_not_over"
  | "create_failed"
  | "network";

export const WIN_LINES: readonly (readonly number[])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function winningCells(board: Board, winner: Winner): Set<number> {
  const cells = new Set<number>();
  if (!winner || winner === "draw") return cells;
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (board[a] === winner && board[b] === winner && board[c] === winner) {
      line.forEach((i) => cells.add(i));
    }
  }
  return cells;
}

export function otherSlot(slot: Slot): Slot {
  return slot === "X" ? "O" : "X";
}
