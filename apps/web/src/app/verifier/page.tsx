import { Nav } from "@/components/Nav";
import { Disclaimer } from "@/components/Disclaimer";
import { VerifierPanel } from "@/components/verifier/VerifierPanel";

export default function VerifierPage() {
  return (
    <main className="space-y-6">
      <header className="space-y-3 border-b border-[var(--border)] pb-6">
        <Nav />
        <p className="text-sm tracking-[0.2em] text-[var(--muted)] uppercase">Stage 3.9</p>
      </header>
      <Disclaimer />
      <VerifierPanel />
    </main>
  );
}
