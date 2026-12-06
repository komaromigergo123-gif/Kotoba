import { ProgressLine } from '../components/LearningSummary';
import { NEXT_GROUP_UNLOCK_LABEL } from './progression';

export function NextGroupUnlock({ percent, detail }: { percent: number; detail: string }) {
  return (
    <div className="next-group-unlock">
      <ProgressLine label={NEXT_GROUP_UNLOCK_LABEL} value={percent} />
      <p className="muted">{detail}</p>
    </div>
  );
}
