"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Button, Card, Chip } from "@heroui/react";
import {
  CirclePlay,
  Link,
  Lock,
  Plus,
  ShieldCheck,
  Persons,
  Thunderbolt,
} from "@gravity-ui/icons";
import CreateMatchDialog from "@/components/create-match-dialog";
import JoinMatchDialog from "@/components/join-match-dialog";
import Logo from "@/components/logo";

const fadeUp = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
};

export default function HomeExperience() {
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);

  return (
    <main className="relative flex flex-1 flex-col items-center justify-center gap-12 overflow-hidden px-6 py-24">
      <div className="relative flex flex-col items-center gap-6 text-center">
        <motion.div {...fadeUp} transition={{ duration: 0.5 }}>
          <Logo size="lg" />
        </motion.div>

        <motion.div
          {...fadeUp}
          transition={{ duration: 0.5, delay: 0.08 }}
          className="flex flex-col items-center gap-4"
        >
          <Chip color="accent" variant="soft" size="sm">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            No sign-up required
          </Chip>
          <h1 className="max-w-2xl text-4xl font-bold leading-tight tracking-tight sm:text-6xl">
            Tic-tac-toe,
            <br />
            <span className="text-gradient">played live.</span>
          </h1>
          <p className="max-w-md text-base text-muted sm:text-lg">
            Create a match, share the code, and play instantly. Optional
            passwords keep private games private — no accounts, no downloads.
          </p>
        </motion.div>
      </div>

      <motion.div
        {...fadeUp}
        transition={{ duration: 0.5, delay: 0.18 }}
        className="grid w-full max-w-2xl gap-5 sm:grid-cols-2"
      >
        <Card className="border border-separator/50 bg-surface/60 transition-colors hover:border-accent/50">
          <Card.Header className="flex flex-col items-start gap-4">
            <span className="grid size-12 place-items-center rounded-xl bg-accent/15 text-accent">
              <Plus aria-hidden="true" className="size-6" />
            </span>
            <div className="flex flex-col gap-1.5">
              <Card.Title className="text-xl">Create a match</Card.Title>
              <Card.Description className="text-sm leading-relaxed">
                Start a new game and get a shareable match code. Add a password
                if you want a private lobby.
              </Card.Description>
            </div>
          </Card.Header>
          <Card.Footer>
            <Button className="w-full" onPress={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              Create match
            </Button>
          </Card.Footer>
        </Card>

        <Card className="border border-separator/50 bg-surface/60 transition-colors hover:border-accent/50">
          <Card.Header className="flex flex-col items-start gap-4">
            <span className="grid size-12 place-items-center rounded-xl bg-[var(--o-color)]/15 text-[var(--o-color)]">
              <CirclePlay aria-hidden="true" className="size-6" />
            </span>
            <div className="flex flex-col gap-1.5">
              <Card.Title className="text-xl">Join a match</Card.Title>
              <Card.Description className="text-sm leading-relaxed">
                Enter a friend&apos;s six-character match code to jump straight
                into the lobby.
              </Card.Description>
            </div>
          </Card.Header>
          <Card.Footer>
            <Button
              className="w-full"
              onPress={() => setJoinOpen(true)}
              variant="secondary"
            >
              <Link aria-hidden="true" />
              Join match
            </Button>
          </Card.Footer>
        </Card>
      </motion.div>

      <motion.div
        {...fadeUp}
        transition={{ duration: 0.5, delay: 0.28 }}
        className="flex flex-wrap items-center justify-center gap-x-7 gap-y-3 text-sm text-muted"
      >
        <span className="flex items-center gap-1.5">
          <Thunderbolt aria-hidden="true" className="size-4" />
          Instant play
        </span>
        <span className="flex items-center gap-1.5">
          <Lock aria-hidden="true" className="size-4" />
          Optional password rooms
        </span>
        <span className="flex items-center gap-1.5">
          <Persons aria-hidden="true" className="size-4" />
          Live presence
        </span>
      </motion.div>

      <CreateMatchDialog isOpen={createOpen} onOpenChange={setCreateOpen} />
      <JoinMatchDialog isOpen={joinOpen} onOpenChange={setJoinOpen} />
    </main>
  );
}
