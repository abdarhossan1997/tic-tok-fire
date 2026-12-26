import { Suspense } from "react";
import { Spinner } from "@heroui/react";
import MatchRoom from "@/components/match-room";

async function Room({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <MatchRoom code={code} />;
}

export default function MatchPage({ params }: PageProps<"/match/[code]">) {
  return (
    <Suspense
      fallback={
        <main className="flex flex-1 flex-col items-center justify-center gap-4">
          <Spinner size="lg" />
          <p className="text-muted">Loading match…</p>
        </main>
      }
    >
      <Room params={params} />
    </Suspense>
  );
}
