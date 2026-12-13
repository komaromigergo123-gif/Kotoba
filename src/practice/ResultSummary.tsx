import type { ReactNode } from 'react';

export function ResultHeading({ title, subtitle }: { title?: string; subtitle?: string }) {
  return (
    <div className="results-heading">
      <h1>Session results</h1>
      {title && (
        <p>
          <strong>{title}</strong>
        </p>
      )}
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

export function ResultMetric({
  label,
  value,
  children,
  className,
}: {
  className?: string;
  label: string;
  value: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={className}>
      <span>{label}</span>
      <strong>{value}</strong>
      {children}
    </div>
  );
}
