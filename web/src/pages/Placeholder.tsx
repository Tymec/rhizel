import { strings } from "../strings";

export function Placeholder({ title }: { title: string }) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="muted">{strings.placeholder.comingSoon}</p>
    </section>
  );
}
