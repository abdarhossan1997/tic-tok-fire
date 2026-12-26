"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  Button,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import { ArrowRight, CirclePlay, Lock } from "@gravity-ui/icons";
import { errorMessage, getMatchInfo, joinMatch } from "@/lib/api";
import type { MatchInfo } from "@/lib/game";
import { getStoredName, setStoredName } from "@/lib/player";

const CODE_PATTERN = /^[A-Z2-9]{6}$/;

export default function JoinMatchDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<MatchInfo | null>(null);

  const normalizedCode = code.trim().toUpperCase();
  const codeValid = CODE_PATTERN.test(normalizedCode);

  function reset() {
    setCode("");
    setName("");
    setPassword("");
    setError(null);
    setInfo(null);
    setPending(false);
  }

  async function handleLookup() {
    if (pending || !codeValid) return;
    setPending(true);
    setError(null);
    try {
      const res = await getMatchInfo(normalizedCode);
      if (!res.ok) {
        setError(errorMessage(res.error));
        return;
      }
      const matchInfo = res as unknown as MatchInfo;
      if (matchInfo.status !== "waiting") {
        setError(
          matchInfo.status === "active"
            ? "This match has already started."
            : matchInfo.status === "completed"
              ? "This match has already finished."
              : matchInfo.status === "cancelled"
                ? "This match was cancelled."
                : "This match has expired.",
        );
        return;
      }
      if (matchInfo.player_count >= 2) {
        setError("This match already has two players.");
        return;
      }
      const displayName = name.trim() || getStoredName() || "Player";
      setStoredName(displayName);
      setInfo(matchInfo);

      if (!matchInfo.has_password) {
        await doJoin(displayName);
      }
    } finally {
      setPending(false);
    }
  }

  async function doJoin(displayName: string) {
    setPending(true);
    setError(null);
    try {
      const res = await joinMatch(
        normalizedCode,
        displayName,
        info?.has_password ? password : undefined,
      );
      if (!res.ok) {
        setError(errorMessage(res.error));
        return;
      }
      onOpenChange(false);
      reset();
      router.push(`/match/${normalizedCode}`);
    } finally {
      setPending(false);
    }
  }

  async function handleJoinWithPassword() {
    const displayName = name.trim() || getStoredName() || "Player";
    await doJoin(displayName);
  }

  return (
      <Modal.Backdrop
        isOpen={isOpen}
        onOpenChange={(open) => {
          if (!open) reset();
          onOpenChange(open);
        }}
      >
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[420px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                <CirclePlay className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Join a match</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                name="match-code"
                onChange={(v) => setCode(v.toUpperCase())}
                value={code}
              >
                <Label>Match code</Label>
                <Input
                  fullWidth
                  maxLength={6}
                  placeholder="e.g. K7P2QX"
                  className="font-mono uppercase tracking-[0.3em]"
                  autoComplete="off"
                  autoCapitalize="characters"
                />
              </TextField>
              <TextField name="display-name" onChange={setName} value={name}>
                <Label>Display name</Label>
                <Input
                  fullWidth
                  maxLength={24}
                  placeholder="e.g. Sam"
                  autoComplete="off"
                />
              </TextField>
              {info?.has_password ? (
                <TextField
                  name="match-password"
                  onChange={setPassword}
                  value={password}
                >
                  <Label>Password</Label>
                  <Input
                    fullWidth
                    maxLength={64}
                    placeholder="Enter the match password"
                    type="password"
                    autoComplete="off"
                  />
                </TextField>
              ) : null}
              {info?.has_password ? (
                <p className="flex items-center gap-2 text-sm text-muted">
                  <Lock aria-hidden="true" className="size-4" />
                  This match is password-protected.
                </p>
              ) : null}
              {error ? (
                <p className="text-sm text-danger" role="alert">
                  {error}
                </p>
              ) : null}
            </Modal.Body>
            <Modal.Footer>
              <Button
                isDisabled={!codeValid}
                isPending={pending}
                onPress={
                  info?.has_password ? handleJoinWithPassword : handleLookup
                }
                className="w-full"
              >
                {({ isPending }) => (
                  <>
                    {isPending ? (
                      <Spinner color="current" size="sm" />
                    ) : info?.has_password ? (
                      <Lock />
                    ) : (
                      <ArrowRight />
                    )}
                    {isPending
                      ? "Joining…"
                      : info?.has_password
                        ? "Join match"
                        : "Find match"}
                  </>
                )}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
  );
}
