import { Suspense } from "react";
import { Button, Card, Chip } from "@heroui/react";
import { Database, Globe, Rocket, ShieldCheck } from "@gravity-ui/icons";
import SupabaseStatus from "@/components/supabase-status";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-10 px-6 py-24">
      <div className="flex flex-col items-center gap-4 text-center">
        <Chip color="accent" variant="soft">
          Supabase + Next.js + HeroUI
        </Chip>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Raiyan Project
        </h1>
        <p className="max-w-md text-muted">
          A production-ready starter with Next.js, HeroUI components, Gravity
          UI icons, and Supabase authentication and data.
        </p>
      </div>

      <div className="grid w-full max-w-3xl gap-4 sm:grid-cols-3">
        <Card>
          <Card.Header>
            <Database aria-hidden="true" className="size-6 text-accent" />
            <Card.Title>Supabase</Card.Title>
            <Card.Description>
              <Suspense fallback="Connecting…">
                <SupabaseStatus />
              </Suspense>
            </Card.Description>
          </Card.Header>
        </Card>
        <Card>
          <Card.Header>
            <Globe aria-hidden="true" className="size-6 text-accent" />
            <Card.Title>HeroUI</Card.Title>
            <Card.Description>
              Accessible React components styled with Tailwind CSS v4.
            </Card.Description>
          </Card.Header>
        </Card>
        <Card>
          <Card.Header>
            <ShieldCheck aria-hidden="true" className="size-6 text-accent" />
            <Card.Title>Gravity UI</Card.Title>
            <Card.Description>
              A consistent icon set from the Gravity design system.
            </Card.Description>
          </Card.Header>
        </Card>
      </div>

      <div className="flex gap-3">
        <Button>
          <Rocket aria-hidden="true" />
          Get Started
        </Button>
        <Button variant="outline">Documentation</Button>
      </div>
    </main>
  );
}
