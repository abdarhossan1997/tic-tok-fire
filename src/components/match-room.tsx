"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Avatar,
  Button,
  Chip,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
  Tooltip,
  cn,
  toast,
} from "@heroui/react";
import {
  ArrowLeft,
  Check,
  CircleCheck,
  CirclePlay,
  CircleXmark,
  ClockArrowRotateLeft,
  Copy,
  Lock,
  Medal,
  Person,
  Play,
  TrashBin,
  Volume,
  VolumeXmark,
  Xmark,
} from "@gravity-ui/icons";
import GameBoard from "@/components/game-board";
import Logo from "@/components/logo";
import {
  errorMessage,
  getMatchState,
  joinMatch,
  leaveMatch,
  makeMove,
  requestRematch,
} from "@/lib/api";
import type {
  MatchInfo,
  MatchPlayer,
  MatchSnapshot,
  MatchState,
  Slot,
} from "@/lib/game";
import { otherSlot, winningCells } from "@/lib/game";
import { getStoredName, setStoredName } from "@/lib/player";
import { isSoundEnabled, setSoundEnabled, sounds } from "@/lib/sound";
import { createClient } from "@/lib/supabase/client";

type Phase = "loading" | "member" | "joinable" | "unavailable";
type ConnState = "connecting" | "connected" | "reconnecting";

interface PresenceEntry {
  player_id?: string;
  slot?: Slot;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function matchUrl(code: string) {
  if (typeof window === "undefined") return `/match/${code}`;
  return `${window.location.origin}/match/${code}`;
}

export default function MatchRoom({ code }: { code: string }) {
  const router = useRouter();
  const normalizedCode = code.toUpperCase();

  const [phase, setPhase] = useState<Phase>("loading");
  const [state, setState] = useState<MatchState | null>(null);
  const [unavailable, setUnavailable] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const [joinInfo, setJoinInfo] = useState<MatchInfo | null>(null);
  const [joinName, setJoinName] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joinPending, setJoinPending] = useState(false);
  const [conn, setConn] = useState<ConnState>("connecting");
  const [pendingMove, setPendingMove] = useState<number | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leavePending, setLeavePending] = useState(false);
  const [presence, setPresence] = useState<Record<string, PresenceEntry[]>>({});
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => {
    const id = requestAnimationFrame(() => setSoundOn(isSoundEnabled()));
    return () => cancelAnimationFrame(id);
  }, []);
  const channelRef = useRef<ReturnType<
    ReturnType<typeof createClient>["channel"]
  > | null>(null);
  const refreshingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return false;
    refreshingRef.current = true;
    try {
      const res = await getMatchState(normalizedCode);
      if (res.ok && res.you && res.match) {
        setState(res as unknown as MatchState);
        setPhase("member");
        return true;
      }
      return false;
    } finally {
      refreshingRef.current = false;
    }
  }, [normalizedCode]);

  const notifyChange = useCallback(() => {
    void channelRef.current?.send({
      type: "broadcast",
      event: "state-changed",
      payload: {},
    });
  }, []);

  // Initial load: load membership state for this browser's identity.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await getMatchState(normalizedCode);
      if (cancelled) return;
      if (res.ok && res.you && res.match) {
        setState(res as unknown as MatchState);
        setPhase("member");
        return;
      }
      const err = res.ok ? "network" : String(res.error ?? "network");
      if (err === "not_a_member" && res.info && res.info.ok) {
        const info = res.info;
        if (
          info.ok &&
          info.status === "waiting" &&
          info.player_count < 2
        ) {
          setJoinInfo(info);
          setJoinName(getStoredName());
          setPhase("joinable");
          return;
        }
        setUnavailable(describeInfo(info));
      } else {
        setUnavailable({
          title: "Match unavailable",
          message: errorMessage(err),
        });
      }
      setPhase("unavailable");
    })();
    return () => {
      cancelled = true;
    };
  }, [normalizedCode]);

  // Realtime-ish sync: broadcast pings for instant updates, presence for
  // online status, and a slow poll as the resilience fallback (table SELECT
  // is locked down, so postgres_changes is not available).
  const myId = state?.you.player_id;
  const mySlot = state?.you.slot;

  useEffect(() => {
    if (phase !== "member" || !myId || !mySlot) return;
    const supabase = createClient();

    const channel = supabase
      .channel(`room:${normalizedCode}`, {
        config: { presence: { key: myId } },
      })
      .on("broadcast", { event: "state-changed" }, () => void refresh())
      .on("presence", { event: "sync" }, () => {
        setPresence(
          channel.presenceState() as Record<string, PresenceEntry[]>,
        );
      })
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") setConn("connected");
        else if (status !== "CHANNEL_ERROR") setConn("reconnecting");
      });

    channelRef.current = channel;
    void channel.track({ player_id: myId, slot: mySlot });

    const poll = window.setInterval(() => void refresh(), 2500);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);

    return () => {
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [phase, normalizedCode, myId, mySlot, refresh]);

  const match = state?.match ?? null;
  const you = state?.you ?? null;

  const opponent = useMemo(() => {
    if (!match || !you) return null;
    return (
      match.players.find(
        (p) => p.slot === otherSlot(you.slot) && p.player_id !== you.player_id,
      ) ?? null
    );
  }, [match, you]);

  const opponentOnline = useMemo(() => {
    const myId = you?.player_id;
    return Object.keys(presence).some((k) => k !== myId);
  }, [presence, you?.player_id]);

  // Gameplay sounds: opponent moves, turn handoff, and match results.
  const soundRef = useRef<{
    count: number;
    status: string;
    winner: string | null;
  } | null>(null);
  useEffect(() => {
    if (!match || !you) return;
    const prev = soundRef.current;
    soundRef.current = {
      count: match.move_count,
      status: match.status,
      winner: match.winner,
    };
    if (!prev) return;
    if (match.move_count > prev.count && match.status === "active") {
      const mover = match.current_turn === "X" ? "O" : "X";
      if (mover !== you.slot) {
        sounds.opponentMove();
        if (match.current_turn === you.slot) sounds.yourTurn();
      }
    }
    if (prev.status !== "completed" && match.status === "completed") {
      if (match.winner === "draw") sounds.draw();
      else if (match.winner === you.slot) sounds.win();
      else sounds.lose();
    }
  }, [match, you]);

  async function handleCellClick(cell: number) {
    if (!match || !you || pendingMove !== null) return;
    if (match.status !== "active" || match.current_turn !== you.slot) return;
    if (match.board[cell] !== null) return;
    setPendingMove(cell);
    try {
      const res = await makeMove(normalizedCode, cell);
      if (res.ok && res.match) {
        sounds.move();
        setState((prev) =>
          prev ? { ...prev, match: res.match as MatchSnapshot } : prev,
        );
        notifyChange();
      } else {
        toast.danger(errorMessage(res.ok ? "network" : res.error));
      }
    } finally {
      setPendingMove(null);
    }
  }

  async function handleRematch() {
    const res = await requestRematch(normalizedCode);
    if (res.ok && res.match) {
      setState((prev) =>
        prev ? { ...prev, match: res.match as MatchSnapshot } : prev,
      );
      notifyChange();
    } else {
      toast.danger(errorMessage(res.ok ? "network" : res.error));
    }
  }

  async function handleJoin() {
    if (joinPending) return;
    setJoinPending(true);
    try {
      const name = joinName.trim() || getStoredName() || "Player";
      const res = await joinMatch(
        normalizedCode,
        name,
        joinInfo?.has_password ? joinPassword : undefined,
      );
      if (!res.ok) {
        toast.danger(errorMessage(res.error));
        return;
      }
      setStoredName(name);
      sounds.join();
      await refresh();
    } finally {
      setJoinPending(false);
    }
  }

  async function handleLeave() {
    if (leavePending) return;
    setLeavePending(true);
    try {
      await leaveMatch(normalizedCode);
      notifyChange();
      router.push("/");
    } finally {
      setLeavePending(false);
      setLeaveOpen(false);
    }
  }

  function copyLink() {
    void navigator.clipboard.writeText(matchUrl(normalizedCode));
    toast.success("Match link copied to clipboard");
  }

  function copyCode() {
    void navigator.clipboard.writeText(normalizedCode);
    toast.success("Match code copied to clipboard");
  }

  function toggleSound() {
    setSoundOn((prev) => {
      const next = !prev;
      setSoundEnabled(next);
      return next;
    });
    sounds.click();
  }

  // ---- Render ------------------------------------------------------------

  if (phase === "loading") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4">
        <Spinner size="lg" />
        <p className="text-muted">Entering match {normalizedCode}…</p>
      </main>
    );
  }

  if (phase === "joinable" && joinInfo) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
        <header className="glass flex items-center justify-between gap-3 rounded-2xl border border-separator/50 px-3 py-2.5">
          <Button
            isIconOnly
            aria-label="Back to home"
            onPress={() => router.push("/")}
            variant="tertiary"
          >
            <ArrowLeft />
          </Button>
          <Chip
            variant="soft"
            className="border border-separator/60 bg-background/60 px-4 py-1.5 font-mono text-base font-bold tracking-[0.3em]"
          >
            {normalizedCode}
          </Chip>
          <span className="w-9" />
        </header>
        <JoinPanel
          info={joinInfo}
          code={normalizedCode}
          name={joinName}
          password={joinPassword}
          pending={joinPending}
          onName={setJoinName}
          onPassword={setJoinPassword}
          onJoin={handleJoin}
        />
      </main>
    );
  }

  if (phase === "unavailable" || !match || !you) {
    return (
      <UnavailablePanel
        title={unavailable?.title ?? "Match unavailable"}
        message={unavailable?.message ?? "This match could not be loaded."}
        code={normalizedCode}
        onHome={() => router.push("/")}
      />
    );
  }

  const highlight = winningCells(match.board, match.winner);
  const myTurn =
    match.status === "active" && match.current_turn === you.slot;
  const interactive = myTurn && pendingMove === null && !you.left_at;
  const opponentLeft = !!opponent?.left_at;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6">
      {/* Top bar */}
      <motion.header
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="glass flex items-center justify-between gap-3 rounded-2xl border border-separator/50 px-3 py-2.5"
      >
        <Button
          isIconOnly
          aria-label="Back to home"
          onPress={() => router.push("/")}
          variant="tertiary"
        >
          <ArrowLeft />
        </Button>
        <div className="flex items-center gap-2">
          <Chip
            variant="soft"
            className="border border-separator/60 bg-background/60 px-4 py-1.5 font-mono text-base font-bold tracking-[0.3em]"
          >
            {normalizedCode}
          </Chip>
          {match.has_password ? (
            <Chip size="sm" variant="soft" color="accent">
              <Lock aria-hidden="true" className="size-3" />
              Private
            </Chip>
          ) : null}
          <Tooltip delay={0}>
            <Button isIconOnly aria-label="Copy match link" onPress={copyLink} variant="tertiary" size="sm">
              <Copy />
            </Button>
            <Tooltip.Content>Copy match link</Tooltip.Content>
          </Tooltip>
          <Tooltip delay={0}>
            <Button
              isIconOnly
              aria-label={soundOn ? "Mute sounds" : "Unmute sounds"}
              onPress={toggleSound}
              variant="tertiary"
              size="sm"
            >
              {soundOn ? <Volume /> : <VolumeXmark />}
            </Button>
            <Tooltip.Content>{soundOn ? "Mute sounds" : "Unmute sounds"}</Tooltip.Content>
          </Tooltip>
        </div>
        <Button
          size="sm"
          variant="danger-soft"
          onPress={() => setLeaveOpen(true)}
        >
          <TrashBin aria-hidden="true" />
          <span className="hidden sm:inline">Leave</span>
        </Button>
      </motion.header>

      {conn !== "connected" ? (
        <div className="flex justify-center">
          <Chip color="warning" variant="soft">
            <Spinner size="sm" color="current" />
            Reconnecting…
          </Chip>
        </div>
      ) : null}

      {match.status === "waiting" ? (
        <LobbyPanel
          code={normalizedCode}
          match={match}
          you={you}
          onCopy={copyCode}
        />
      ) : match.status === "cancelled" || match.status === "expired" ? (
        <UnavailablePanel
          title={
            match.status === "cancelled"
              ? "Match cancelled"
              : "Match expired"
          }
          message={
            match.status === "cancelled"
              ? "This match is no longer available."
              : "This match has expired. Create a new one to keep playing."
          }
          code={normalizedCode}
          onHome={() => router.push("/")}
        />
      ) : (
        <GamePanel
          match={match}
          you={you}
          opponent={opponent}
          opponentOnline={opponentOnline}
          highlight={highlight}
          interactive={interactive}
          pendingMove={pendingMove}
          onCellClick={handleCellClick}
          onRematch={handleRematch}
          opponentLeft={opponentLeft}
        />
      )}

      {/* Leave confirmation */}
      <Modal.Backdrop isOpen={leaveOpen} onOpenChange={setLeaveOpen}>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-[400px]">
              <Modal.Header>
                <Modal.Heading>Leave this match?</Modal.Heading>
              </Modal.Header>
              <Modal.Body>
                <p className="text-muted">
                  {match.status === "active"
                    ? "If you leave now, your opponent wins by forfeit."
                    : "You can rejoin later with the same browser while the match is still open."}
                </p>
              </Modal.Body>
              <Modal.Footer>
                <Button variant="secondary" onPress={() => setLeaveOpen(false)}>
                  Stay
                </Button>
                <Button
                  variant="danger"
                  isPending={leavePending}
                  onPress={handleLeave}
                >
                  {({ isPending }) => (
                    <>
                      {isPending ? <Spinner size="sm" color="current" /> : <Xmark />}
                      Leave match
                    </>
                  )}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
      </Modal.Backdrop>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sub-panels
// ---------------------------------------------------------------------------

function describeInfo(info: MatchInfo): { title: string; message: string } {
  switch (info.status) {
    case "active":
      return { title: "Match in progress", message: "This match has already started." };
    case "completed":
      return { title: "Match finished", message: "This match has already finished." };
    case "cancelled":
      return { title: "Match cancelled", message: "This match is no longer available." };
    case "expired":
      return { title: "Match expired", message: "This match has expired." };
    default:
      return { title: "Match full", message: "This match already has two players." };
  }
}

function UnavailablePanel({
  title,
  message,
  code,
  onHome,
}: {
  title: string;
  message: string;
  code: string;
  onHome: () => void;
}) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-20 text-center">
      <Logo />
      <span className="grid size-14 place-items-center rounded-2xl bg-danger-soft text-danger-soft-foreground">
        <CircleXmark aria-hidden="true" className="size-7" />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="max-w-sm text-muted">
          {message}{" "}
          <span className="font-mono">{code}</span>
        </p>
      </div>
      <Button onPress={onHome}>
        <ArrowLeft aria-hidden="true" />
        Back to home
      </Button>
    </main>
  );
}

function PlayerBadge({
  player,
  isYou,
  isTurn,
  online,
  dimmed,
}: {
  player: MatchPlayer;
  isYou: boolean;
  isTurn: boolean;
  online: boolean | null;
  dimmed?: boolean;
}) {
  return (
    <div
      className={
        "flex items-center gap-3 rounded-2xl border px-4 py-3 transition-all duration-300 " +
        (isTurn
          ? "border-accent/70 bg-accent-soft/60 shadow-[0_0_28px_-6px_var(--accent)]"
          : "border-separator/60 bg-surface/50") +
        (dimmed ? " opacity-50" : "")
      }
    >
      <div className="relative">
        <Avatar size="md">
          <Avatar.Fallback>{initials(player.display_name) || player.slot}</Avatar.Fallback>
        </Avatar>
        {online !== null ? (
          <span
            className={
              "absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-background " +
              (online ? "bg-success" : "bg-muted")
            }
            title={online ? "Online" : "Offline"}
          />
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-semibold">
          {player.display_name}
          {isYou ? <span className="ml-1.5 text-xs font-normal text-muted">(you)</span> : null}
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <span
            className={
              "font-black " +
              (player.slot === "X" ? "text-[var(--x-color)]" : "text-[var(--o-color)]")
            }
          >
            {player.slot}
          </span>
          {isTurn ? (
            <Chip size="sm" color="accent" variant="soft">
              turn
            </Chip>
          ) : null}
          {player.left_at ? <span>left</span> : null}
        </span>
      </div>
    </div>
  );
}

function LobbyPanel({
  code,
  match,
  you,
  onCopy,
}: {
  code: string;
  match: MatchSnapshot;
  you: MatchState["you"];
  onCopy: () => void;
}) {
  const url = matchUrl(code);
  return (
    <motion.section
      initial={{ opacity: 0, y: 20, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 200, damping: 22 }}
      className="glass relative mx-auto flex w-full max-w-lg flex-col items-center gap-7 overflow-hidden rounded-3xl border border-separator/50 p-8 text-center sm:p-10"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 size-64 -translate-x-1/2 rounded-full bg-accent/20 blur-3xl"
      />
      <div className="relative flex flex-col items-center gap-3">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="waiting-dot size-2 rounded-full bg-accent" />
          <span className="waiting-dot size-2 rounded-full bg-accent" />
          <span className="waiting-dot size-2 rounded-full bg-accent" />
        </div>
        <Chip color="warning" variant="soft" className="px-4 py-1.5 text-sm font-semibold">
          Waiting for opponent
        </Chip>
      </div>

      <div className="relative flex flex-col items-center gap-2">
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-muted">
          Share this match code
        </p>
        <button
          type="button"
          onClick={onCopy}
          className="group relative flex items-center gap-4 rounded-3xl border border-accent/40 bg-background/70 px-8 py-5 font-mono text-4xl font-black tracking-[0.3em] text-accent shadow-[0_0_40px_-10px_var(--accent)] transition-all hover:border-accent hover:shadow-[0_0_50px_-8px_var(--accent)]"
          aria-label="Copy match code"
        >
          {code}
          <Copy className="size-6 text-muted transition-colors group-hover:text-accent" />
        </button>
        <p className="max-w-xs truncate text-xs text-muted">{url}</p>
      </div>

      <div className="relative grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
        <PlayerBadge
          player={{
            player_id: you.player_id,
            slot: you.slot,
            display_name: you.display_name,
            joined_at: "",
            left_at: you.left_at,
          }}
          isYou
          isTurn={false}
          online={true}
        />
        <span className="text-xs font-bold tracking-widest text-muted">VS</span>
        <div className="flex items-center gap-3 rounded-2xl border border-dashed border-separator/70 px-4 py-3 opacity-70">
          <Avatar size="md">
            <Avatar.Fallback>
              <Person className="size-5" />
            </Avatar.Fallback>
          </Avatar>
          <div className="flex flex-col">
            <span className="text-sm font-semibold text-muted">Opponent</span>
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <span className="waiting-dot size-1.5 rounded-full bg-muted" />
              joining…
            </span>
          </div>
        </div>
      </div>

      <p className="relative flex items-center gap-2 text-xs text-muted">
        <ClockArrowRotateLeft aria-hidden="true" className="size-3.5" />
        Match expires {new Date(match.expires_at).toLocaleString()}
      </p>
    </motion.section>
  );
}

function GamePanel({
  match,
  you,
  opponent,
  opponentOnline,
  highlight,
  interactive,
  pendingMove,
  onCellClick,
  onRematch,
  opponentLeft,
}: {
  match: MatchSnapshot;
  you: MatchState["you"];
  opponent: MatchPlayer | null;
  opponentOnline: boolean;
  highlight: Set<number>;
  interactive: boolean;
  pendingMove: number | null;
  onCellClick: (cell: number) => void;
  onRematch: () => void;
  opponentLeft: boolean;
}) {
  const myPlayer: MatchPlayer = {
    player_id: you.player_id,
    slot: you.slot,
    display_name: you.display_name,
    joined_at: "",
    left_at: you.left_at,
  };

  const myFlag = you.slot === "X" ? match.rematch_x : match.rematch_o;
  const oppFlag =
    you.slot === "X" ? match.rematch_o : match.rematch_x;

  const statusText = (() => {
    if (match.status === "completed") {
      if (match.winner === "draw") return "It's a draw";
      if (match.winner === you.slot) return "You win!";
      return `${opponent?.display_name ?? "Opponent"} wins`;
    }
    if (match.current_turn === you.slot) return "Your move";
    return `${opponent?.display_name ?? "Opponent"}’s move`;
  })();

  return (
    <section className="flex flex-col items-center gap-6">
      {/* Players */}
      <div className="grid w-full max-w-xl grid-cols-2 gap-3">
        <PlayerBadge
          player={myPlayer}
          isYou
          isTurn={match.status === "active" && match.current_turn === you.slot}
          online={true}
          dimmed={!!you.left_at}
        />
        {opponent ? (
          <PlayerBadge
            player={opponent}
            isYou={false}
            isTurn={match.status === "active" && match.current_turn === opponent.slot}
            online={opponentOnline}
            dimmed={!!opponent.left_at}
          />
        ) : (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-separator/70 px-4 py-3 text-sm text-muted">
            <Spinner size="sm" />
            Finding opponent…
          </div>
        )}
      </div>

      <div
        className={cn(
          "flex items-center gap-2 rounded-full border px-5 py-2 backdrop-blur transition-shadow",
          match.status === "active"
            ? "border-accent/30 bg-surface/60 shadow-[0_0_20px_-6px_var(--accent)]"
            : "border-separator/60 bg-surface/60",
        )}
        aria-live="polite"
      >
        {match.status === "active" ? (
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>
        ) : null}
        <span className="text-sm font-semibold tracking-wide">{statusText}</span>
      </div>

      <GameBoard
        board={match.board}
        highlight={highlight}
        interactive={interactive}
        hoverMark={
          match.status === "active" && match.current_turn === you.slot
            ? you.slot
            : null
        }
        onCellClick={onCellClick}
      />
      {pendingMove !== null ? (
        <p className="text-xs text-muted">Placing your move…</p>
      ) : null}

      {match.status === "completed" ? (
        <div
          className="glass flex w-full max-w-xl flex-col items-center gap-5 rounded-3xl border border-separator/50 p-6 text-center sm:p-8"
        >
          <ResultBanner match={match} you={you} opponent={opponent} />
          {opponentLeft ? (
            <p className="text-sm text-muted">
              Your opponent left the match, so a rematch isn’t possible.
            </p>
          ) : oppFlag && !myFlag ? (
            <div className="flex flex-col items-center gap-3">
              <p className="flex items-center gap-2 text-sm text-muted">
                <CirclePlay aria-hidden="true" className="size-4 text-accent" />
                {opponent?.display_name ?? "Your opponent"} wants a rematch.
              </p>
              <Button onPress={onRematch}>
                <Check aria-hidden="true" />
                Accept rematch
              </Button>
            </div>
          ) : myFlag ? (
            <div className="flex flex-col items-center gap-3">
              <Chip color="accent" variant="soft">
                <Spinner size="sm" color="current" />
                Waiting for {opponent?.display_name ?? "opponent"} to accept…
              </Chip>
              <Button variant="tertiary" size="sm" onPress={onRematch}>
                Cancel request
              </Button>
            </div>
          ) : (
            <Button onPress={onRematch}>
              <ClockArrowRotateLeft aria-hidden="true" />
              Request rematch
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}

function ResultBanner({
  match,
  you,
  opponent,
}: {
  match: MatchSnapshot;
  you: MatchState["you"];
  opponent: MatchPlayer | null;
}) {
  if (match.winner === "draw") {
    return (
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 18 }}
        className="flex flex-col items-center gap-2"
      >
        <CircleCheck aria-hidden="true" className="size-12 text-warning" />
        <h2 className="text-3xl font-bold tracking-tight">Draw</h2>
        <p className="text-sm text-muted">Nobody blinked. Impressive.</p>
      </motion.div>
    );
  }
  const iWon = match.winner === you.slot;
  return (
    <motion.div
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 18 }}
      className="flex flex-col items-center gap-2"
    >
      {iWon ? (
        <Medal aria-hidden="true" className="size-12 text-warning" />
      ) : (
        <CircleXmark aria-hidden="true" className="size-12 text-danger" />
      )}
      <h2 className="text-gradient text-3xl font-bold tracking-tight">
        {iWon ? "You win!" : `${opponent?.display_name ?? "Opponent"} wins`}
      </h2>
      <p className="text-sm text-muted">
        {match.winner === "X" ? "X" : "O"} takes the game in {match.move_count}{" "}
        moves.
      </p>
    </motion.div>
  );
}

function JoinPanel({
  info,
  code,
  name,
  password,
  pending,
  onName,
  onPassword,
  onJoin,
}: {
  info: MatchInfo;
  code: string;
  name: string;
  password: string;
  pending: boolean;
  onName: (v: string) => void;
  onPassword: (v: string) => void;
  onJoin: () => void;
}) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="glass mx-auto flex w-full max-w-md flex-col gap-5 rounded-3xl border border-separator/50 p-6 sm:p-8"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent-soft-foreground">
          <Play aria-hidden="true" className="size-5" />
        </span>
        <div>
          <h2 className="font-semibold">You&apos;ve been invited</h2>
          <p className="font-mono text-xs tracking-[0.25em] text-muted">{code}</p>
        </div>
      </div>
      <TextField name="join-name" onChange={onName} value={name}>
        <Label>Display name</Label>
        <Input fullWidth maxLength={24} placeholder="Your name" autoComplete="off" />
      </TextField>
      {info.has_password ? (
        <TextField name="join-password" onChange={onPassword} value={password}>
          <Label>Password</Label>
          <Input
            fullWidth
            maxLength={64}
            type="password"
            placeholder="Match password"
            autoComplete="off"
          />
        </TextField>
      ) : null}
      {info.has_password ? (
        <p className="flex items-center gap-2 text-xs text-muted">
          <Lock aria-hidden="true" className="size-3.5" />
          This match is password-protected.
        </p>
      ) : null}
      <Button isPending={pending} onPress={onJoin} className="w-full">
        {({ isPending }) => (
          <>
            {isPending ? <Spinner size="sm" color="current" /> : <CirclePlay />}
            {isPending ? "Joining…" : "Join game"}
          </>
        )}
      </Button>
    </motion.section>
  );
}
