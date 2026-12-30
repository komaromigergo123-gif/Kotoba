import { lazy, Suspense, type ReactNode } from 'react';
import { usePreferences } from '../appearance/store';

const Cat = lazy(() => import('../appearance/illustrations').then((m) => ({ default: m.Cat })));

export function ResultHeading({ title, subtitle }: { title?: string; subtitle?: string }) {
  const { cat } = usePreferences();
  return (
    <div className="results-heading">
      <h1>Session results</h1>
      {title && (
        <p>
          <strong>{title}</strong>
        </p>
      )}
      {subtitle && <p>{subtitle}</p>}
      {cat && (
        <Suspense>
          <Cat />
        </Suspense>
      )}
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
