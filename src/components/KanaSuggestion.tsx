import { useId, useState } from 'react';
import { Button } from './ui';

/**
 * A kana answer suggested for an inflected blank (v0.17.0, issue #22 30A), such as すくった for
 * 救った: editable, and accepted only when the learner confirms it.
 */
export function KanaSuggestion({
  surface,
  suggestion,
  acceptLabel = 'Accept this too',
  declineLabel = 'Not now',
  onAccept,
  onDecline,
}: {
  surface: string;
  suggestion?: string;
  acceptLabel?: string;
  declineLabel?: string;
  /** Returns why the value cannot be added, if it cannot. */
  onAccept: (value: string) => string | undefined | void;
  onDecline: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(suggestion ?? '');
  const [error, setError] = useState('');
  const accept = () => {
    const text = value.trim();
    if (!text) return setError('Type the kana spelling.');
    if (!/^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(text))
      return setError('Use kana only.');
    setError(onAccept(text) ?? '');
  };
  return (
    <div className="kana-suggestion">
      <label htmlFor={id}>
        Kana spelling of <span lang="ja">{surface}</span>
      </label>
      <div className="inline">
        <input
          id={id}
          lang="ja"
          value={value}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setValue(event.target.value);
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            event.preventDefault();
            accept();
          }}
        />
        <Button type="button" variant="secondary" onClick={accept}>
          {acceptLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onDecline}>
          {declineLabel}
        </Button>
      </div>
      {error && (
        <p className="error field-hint" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
