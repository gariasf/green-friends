import type { ReactNode } from 'react';

export function Breadcrumbs({ trail }: { trail: [label: string, href?: string][] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumbs">
      {trail.map(([label, href], index) => (
        <span key={label + index}>
          {index > 0 && <span aria-hidden="true"> / </span>}
          {href ? <a href={href}>{label}</a> : <span aria-current="page">{label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function Section({
  id,
  title,
  note,
  children,
}: {
  id?: string;
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section" id={id}>
      <header className="section-head">
        <h2>{title}</h2>
        {note && <span className="quiet">{note}</span>}
      </header>
      {children}
    </section>
  );
}

export function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [value: T, words: string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="toggle" role="group" aria-label={label}>
      {options.map(([option, words]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {words}
        </button>
      ))}
    </div>
  );
}
