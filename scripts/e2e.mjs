// End-to-end backend test for the tic-tac-toe RPCs.
// Simulates independent players (distinct player_id + token pairs) against
// the live Supabase project. Run: node scripts/e2e.mjs
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key || key === "your-anon-key-here") {
  console.error("Missing Supabase env vars in .env.local");
  process.exit(1);
}

const sb = createClient(url, key, { auth: { persistSession: false } });

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}

function player(name) {
  return {
    name,
    playerId: randomUUID(),
    token: randomUUID(),
    args(extra = {}) {
      return { p_player_id: this.playerId, p_token: this.token, ...extra };
    },
  };
}

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) return { ok: false, error: `rpc_error:${error.message}` };
  return data;
}

// ---------------------------------------------------------------------------
console.log("\n== 1. Create unprotected match ==");
const A = player("Alice");
const B = player("Bob");
let res = await rpc("create_match", A.args({ p_display_name: "Alice" }));
check("create ok", res.ok === true, JSON.stringify(res));
const code = res.code;
check("code is 6 chars", typeof code === "string" && code.length === 6);

res = await rpc("get_match_state", { p_code: code, ...A.args() });
check("creator state: waiting + slot X", res.ok && res.match.status === "waiting" && res.you.slot === "X");

console.log("\n== 2. Join scenarios ==");
res = await rpc("get_match_info", { p_code: "ZZZZZZ" });
check("nonexistent code -> not_found", res.ok === false && res.error === "not_found");

res = await rpc("join_match", B.args({ p_code: code, p_display_name: "Bob" }));
check("join ok", res.ok === true, JSON.stringify(res));

res = await rpc("get_match_state", { p_code: code, ...B.args() });
check("joiner state: active + slot O", res.ok && res.match.status === "active" && res.you.slot === "O");
check("both players listed", res.match.players.length === 2);

const C = player("Carol");
res = await rpc("join_match", C.args({ p_code: code, p_display_name: "Carol" }));
check("third player rejected", res.ok === false, JSON.stringify(res));

res = await rpc("get_match_state", { p_code: code, ...C.args() });
check("non-member state -> not_a_member", res.ok === false && res.error === "not_a_member");

console.log("\n== 3. Password-protected match ==");
const D = player("Dave");
const E = player("Erin");
const F = player("Frank");
res = await rpc("create_match", D.args({ p_display_name: "Dave", p_password: "s3cret" }));
check("protected create ok", res.ok === true);
const pcode = res.code;

res = await rpc("get_match_info", { p_code: pcode });
check("info shows has_password", res.ok && res.has_password === true);

res = await rpc("join_match", E.args({ p_code: pcode, p_display_name: "Erin", p_password: "wrong" }));
check("wrong password rejected", res.ok === false && res.error === "wrong_password", JSON.stringify(res));

res = await rpc("join_match", E.args({ p_code: pcode, p_display_name: "Erin", p_password: "s3cret" }));
check("correct password joins", res.ok === true, JSON.stringify(res));

res = await rpc("join_match", F.args({ p_code: pcode, p_display_name: "Frank" }));
check("full protected match rejects", res.ok === false, JSON.stringify(res));

console.log("\n== 4. Gameplay: out-of-turn, occupied, X win ==");
async function stateOf(p) {
  const r = await rpc("get_match_state", { p_code: code, ...p.args() });
  return r.match;
}
async function move(p, cell) {
  return rpc("make_move", { p_code: code, ...p.args(), p_cell: cell });
}

let m = await stateOf(A);
check("X to move first", m.current_turn === "X");

res = await move(B, 0);
check("O move out of turn rejected", res.ok === false && res.error === "not_your_turn", JSON.stringify(res));

res = await move(A, 0);
check("X move 0 ok", res.ok === true);
res = await move(A, 1);
check("repeat move rejected", res.ok === false && res.error === "not_your_turn", JSON.stringify(res));
res = await move(B, 0);
check("occupied cell rejected", res.ok === false && res.error === "cell_occupied", JSON.stringify(res));

// Deterministic X win on the 0-4-8 diagonal: X{0,4,8}, O plays 3 then 1.
await move(B, 3);
await move(A, 4);
await move(B, 1);
res = await move(A, 8);
check("X wins on diagonal", res.ok === true);
m = await stateOf(A);
check("status completed + winner X", m.status === "completed" && m.winner === "X", `status=${m.status} winner=${m.winner}`);
check("board shows X at 0,4,8", m.board[0] === "X" && m.board[4] === "X" && m.board[8] === "X");

res = await move(B, 2);
check("move after game over rejected", res.ok === false && res.error === "game_over", JSON.stringify(res));

console.log("\n== 5. Rematch ==");
res = await rpc("request_rematch", { p_code: code, ...A.args() });
check("A rematch request ok", res.ok === true);
res = await rpc("get_match_state", { p_code: code, ...B.args() });
check("B sees rematch flag for A", res.match.rematch_x === true || res.match.rematch_o === true);
res = await rpc("request_rematch", { p_code: code, ...B.args() });
check("B accepts -> game resets", res.ok && res.match.status === "active" && res.match.move_count === 0, JSON.stringify(res.match?.status));

console.log("\n== 6. Leave forfeit ==");
const G = player("Gus");
const H = player("Hana");
res = await rpc("create_match", G.args({ p_display_name: "Gus" }));
const gcode = res.code;
await rpc("join_match", H.args({ p_code: gcode, p_display_name: "Hana" }));
res = await rpc("leave_match", { p_code: gcode, ...H.args() });
check("leave ok", res.ok === true);
res = await rpc("get_match_state", { p_code: gcode, ...G.args() });
check("opponent wins by forfeit", res.match.status === "completed" && res.match.winner === "X", `winner=${res.match.winner}`);

console.log("\n== 7. Unauthorized access ==");
res = await rpc("make_move", { p_code: gcode, p_player_id: randomUUID(), p_token: randomUUID(), p_cell: 0 });
check("random identity rejected", res.ok === false);
res = await rpc("make_move", { p_code: gcode, ...G.args(), p_cell: 99 });
check("invalid cell rejected", res.ok === false && res.error === "invalid_cell");
res = await rpc("get_match_state", { p_code: gcode, ...G.args(), p_token: randomUUID() });
check("wrong token rejected", res.ok === false && res.error === "not_a_member");

console.log("\n== 8. Rate limit ==");
const spam = player("Spammer");
let created = 0;
for (let i = 0; i < 7; i++) {
  const r = await rpc("create_match", spam.args({ p_display_name: `S${i}` }));
  if (r.ok) created++;
}
check("max 5 open matches enforced", created === 5, `created=${created}`);

console.log(`\n===== RESULT: ${passed} passed, ${failed} failed =====\n`);
process.exit(failed ? 1 : 0);
