import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, IconButton } from '../components/ui';
import type { Session } from '../domain/models';
import { examSectionNames } from '../progression/policy';

const TILE_WIDTH = 44;
const TILE_GAP = 8;

export function ExamNavigator({
  session,
  busy,
  onSelect,
}: {
  session: Session & { exam: NonNullable<Session['exam']> };
  busy: boolean;
  onSelect: (index: number) => void;
}) {
  const { questions, index, exam } = session;
  const [expanded, setExpanded] = useState(false);
  const [capacity, setCapacity] = useState(1);
  const [range, setRange] = useState<{ index: number; start: number }>();
  const windowRef = useRef<HTMLDivElement>(null);
  const gridId = useId();
  useLayoutEffect(() => {
    const node = windowRef.current;
    if (!node) return;
    const measure = () => {
      if (!node.clientWidth) return;
      setCapacity(
        Math.max(
          1,
          Math.min(9, Math.floor((node.clientWidth + TILE_GAP) / (TILE_WIDTH + TILE_GAP))),
        ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded]);

  const lastStart = Math.max(0, questions.length - capacity);
  const nearest = Math.max(0, index - Math.floor(capacity / 2));
  const start = Math.min(range?.index === index ? range.start : nearest, lastStart);
  const end = Math.min(start + capacity, questions.length);
  function tile(position: number) {
    const question = questions[position];
    const response = exam.responses[question.id];
    const state =
      response?.kind === 'answer'
        ? 'answered'
        : response?.kind === 'skip'
          ? 'skipped'
          : 'unanswered';
    return (
      <button
        key={question.id}
        type="button"
        className="exam-marker"
        data-state={state}
        aria-current={position === index ? 'step' : undefined}
        aria-label={`Question ${position + 1}, ${state}`}
        disabled={busy}
        onClick={() => {
          if (position === index) return;
          setExpanded(false);
          onSelect(position);
        }}
      >
        {position + 1}
      </button>
    );
  }
  let first = 0;
  return (
    <nav className="exam-markers" aria-label="Exam questions">
      {!expanded && (
        <div className="exam-marker-range">
          <IconButton
            aria-label="Show earlier questions"
            tooltip="Show earlier questions"
            disabled={!start || busy}
            onClick={() => setRange({ index, start: Math.max(0, start - capacity) })}
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </IconButton>
          <div className="exam-marker-window" ref={windowRef}>
            {questions.slice(start, end).map((_, offset) => tile(start + offset))}
          </div>
          <IconButton
            aria-label="Show later questions"
            tooltip="Show later questions"
            disabled={end === questions.length || busy}
            onClick={() => setRange({ index, start: Math.min(lastStart, start + capacity) })}
          >
            <ChevronRight size={18} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      <Button
        variant="ghost"
        className="exam-marker-expand"
        aria-expanded={expanded}
        aria-controls={gridId}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Fewer questions' : 'All questions'}{' '}
        <ChevronDown size={16} aria-hidden="true" />
      </Button>
      <div id={gridId} className="exam-marker-grid" hidden={!expanded}>
        {expanded &&
          exam.sections.map((section) => {
            const sectionStart = first;
            first += section.count;
            const name = examSectionNames[section.exercise];
            return (
              <div
                key={section.exercise}
                className="exam-marker-section"
                role="group"
                aria-label={name}
              >
                <span className="exam-marker-name" aria-hidden="true">
                  {name}
                </span>
                <div className="exam-marker-list">
                  {questions
                    .slice(sectionStart, first)
                    .map((_, offset) => tile(sectionStart + offset))}
                </div>
              </div>
            );
          })}
      </div>
    </nav>
  );
}
