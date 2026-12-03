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

export function ActivityCard({
  title,
  summary,
  icon,
  children,
}: {
  title: string;
  summary?: ReactNode;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="activity-card">
      <span className="activity-icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        <h3>{title}</h3>
        {summary && <p>{summary}</p>}
      </div>
      {children}
    </article>
  );
}
