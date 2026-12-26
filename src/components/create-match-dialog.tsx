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
import { Lock, Plus } from "@gravity-ui/icons";
import { createMatch, errorMessage } from "@/lib/api";
import { getStoredName, setStoredName } from "@/lib/player";

export default function CreateMatchDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const displayName = name.trim() || getStoredName() || "Player";
      const res = await createMatch(displayName, password);
      if (!res.ok || !res.code) {
        setError(errorMessage(res.ok ? "create_failed" : res.error));
        return;
      }
      setStoredName(displayName);
      onOpenChange(false);
      router.push(`/match/${res.code}`);
    } finally {
      setPending(false);
    }
  }

  return (
      <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
        <Modal.Container>
          <Modal.Dialog className="sm:max-w-[420px]">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
                <Plus className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a match</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField name="display-name" onChange={setName} value={name}>
                <Label>Display name</Label>
                <Input
                  fullWidth
                  maxLength={24}
                  placeholder="e.g. Alex"
                  autoComplete="off"
                />
              </TextField>
              <TextField name="match-password" onChange={setPassword} value={password}>
                <Label>Password (optional)</Label>
                <Input
                  fullWidth
                  maxLength={64}
                  placeholder="Leave empty for a public match"
                  type="password"
                  autoComplete="new-password"
                />
              </TextField>
              <p className="flex items-start gap-2 text-sm text-muted">
                <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                Anyone with the match code can join. Set a password only if you
                want to keep the lobby private.
              </p>
              {error ? (
                <p className="text-sm text-danger" role="alert">
                  {error}
                </p>
              ) : null}
            </Modal.Body>
            <Modal.Footer>
              <Button
                isPending={pending}
                onPress={handleCreate}
                className="w-full"
              >
                {({ isPending }) => (
                  <>
                    {isPending ? <Spinner color="current" size="sm" /> : <Plus />}
                    {isPending ? "Creating…" : "Create match"}
                  </>
                )}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
  );
}
