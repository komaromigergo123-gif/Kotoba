import type { ReactNode } from 'react';
import { preparationPercent } from '../guided/progression';

export function ProgressLine({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail?: ReactNode;
}) {
  return (
    <div className="progress-line">
      <div>
        <strong>{label}</strong>
        <span>{detail ?? preparationPercent(value)}</span>
      </div>
      <progress aria-label={label} max={100} value={value} />
    </div>
  );
}

export function SummaryMetric({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="summary-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}
