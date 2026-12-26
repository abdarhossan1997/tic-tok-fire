<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Project notes

- Multiplayer tic-tac-toe. DB schema + RPCs live in `supabase/migrations/` (0001 schema, 0002 bearer-token auth — both applied to the live project). Anonymous Supabase Auth is NOT used: players get a client-generated `player_id` + secret `token` (localStorage, SHA-256 hashed into `player_credentials`); every RPC validates both. Table SELECT is fully revoked — sync is Realtime Broadcast + 2.5s polling + presence (see `src/components/match-room.tsx`).
- All game mutations go through SECURITY DEFINER RPCs (`create_match`, `join_match`, `make_move`, `request_rematch`, `leave_match`, `get_match_state`, `get_match_info`). Room passwords are bcrypt-hashed in `match_credentials` (no client grants); max 5 open matches per player.
- Verify backend with `node scripts/e2e.mjs` (needs `.env.local`); UI checks with `npx tsc --noEmit`, `npx eslint src`, `npm run build`.
