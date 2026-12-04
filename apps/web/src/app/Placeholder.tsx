export function Placeholder({ title, milestone }: { title: string; milestone: string }) {
  return (
    <section>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-muted-foreground">Arrives in {milestone} (docs/ROADMAP.md).</p>
    </section>
  );
}
