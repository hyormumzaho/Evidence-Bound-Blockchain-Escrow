import { Nav } from "@/components/Nav";
import { Disclaimer } from "@/components/Disclaimer";
import { VerifierPanel } from "@/components/verifier/VerifierPanel";

export default function VerifierPage() {
  return (
    <main className="space-y-6">
      <header className="space-y-3 border-b border-[var(--border)] pb-6">
        <Nav />
        <p className="text-sm tracking-[0.2em] text-[var(--muted)] uppercase">Independent verifier</p>
        <h1 className="text-3xl font-semibold">Evidence verifier</h1>
        <p className="max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
          Import an evidence export and optional artifact bytes. Membership is checked against the
          configured escrow contract. The database is not consulted.
        </p>
      </header>
      <Disclaimer />
      <VerifierPanel />
    </main>
  );
}
