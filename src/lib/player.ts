const NAME_KEY = "ttt:display-name";
const PLAYER_ID_KEY = "ttt:player-id";
const PLAYER_TOKEN_KEY = "ttt:player-token";

export interface PlayerIdentity {
  playerId: string;
  token: string;
}

export function getStoredName(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(NAME_KEY) ?? "";
}

export function setStoredName(name: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(NAME_KEY, name);
}

/**
 * Returns the player's persistent anonymous identity. The token is a secret
 * capability: the database stores only its SHA-256 hash, and every mutating
 * RPC requires both values. Losing the token means losing the seat.
 */
export function getIdentity(): PlayerIdentity {
  let playerId = window.localStorage.getItem(PLAYER_ID_KEY);
  let token = window.localStorage.getItem(PLAYER_TOKEN_KEY);
  if (!playerId || !token) {
    playerId = crypto.randomUUID();
    token = crypto.randomUUID();
    window.localStorage.setItem(PLAYER_ID_KEY, playerId);
    window.localStorage.setItem(PLAYER_TOKEN_KEY, token);
  }
  return { playerId, token };
}
