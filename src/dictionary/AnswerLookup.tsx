import { Search } from 'lucide-react';
import { useEffect, useState, useRef, type RefObject } from 'react';
import { useApp } from '../app/context';
import { Button, Dialog } from '../components/ui';
import { dictionaryMatches, libraryMatches, queryKey } from './lookup';
import { dictionaryVersion, type Entry } from './shard';

type Query = { answer: string; isEnglish: boolean };

export function AnswerLookup({ answer, isEnglish, field = false }: Query & { field?: boolean }) {
  const heading = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={field ? 'lookup-field' : 'lookup-inline'}
        aria-label={`Look up ${answer}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {!field && <span>{answer}</span>}
        <Search size={18} aria-hidden="true" />
      </button>
      {open && (
        <Dialog
          open={open}
          onOpenChange={setOpen}
          initialFocus={heading}
          finalFocus={() => trigger.current}
          className="dictionary-dialog"
          title="Dictionary"
        >
          <Matches heading={heading} answer={answer} isEnglish={isEnglish} />
        </Dialog>
      )}
    </>
  );
}

type Result = { source: 'Your vocabulary' | 'JMdict'; entries: Entry[] } | { error: string };
function Matches({
  answer,
  isEnglish,
  heading,
}: Query & { heading: RefObject<HTMLElement | null> }) {
  const { words } = useApp();
  const [external, setExternal] = useState(false);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    setResult(undefined);
    const request = new AbortController();
    const key = queryKey(answer, isEnglish);
    const load = async (): Promise<Result> => {
      if (!external) {
        const entries = await libraryMatches(words, key, isEnglish, request.signal);
        if (entries.length || isEnglish || request.signal.aborted)
          return { source: 'Your vocabulary', entries };
      }
      return { source: 'JMdict', entries: await dictionaryMatches(key, request.signal) };
    };
    const timer = setTimeout(() => {
      request.abort();
      setResult({ error: 'Dictionary timed out.' });
    }, 8000);
    void load()
      .then((data) => {
        if (!request.signal.aborted) setResult(data);
      })
      .catch(() => {
        if (!request.signal.aborted)
          setResult({
            error: navigator.onLine
              ? 'Dictionary unavailable.'
              : 'Offline. This part of JMdict hasn’t been saved yet.',
          });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [answer, isEnglish, words, external, retry]);
  return (
    <div className="dictionary-results stack">
      <strong ref={heading} tabIndex={-1} lang={isEnglish ? 'en' : 'ja'}>
        {answer}
      </strong>
      {!result ? (
        <p role="status">Looking up…</p>
      ) : 'error' in result ? (
        <>
          <p role="status">{result.error}</p>
          <Button type="button" variant="secondary" onClick={() => setRetry(retry + 1)}>
            Try again
          </Button>
        </>
      ) : (
        <>
          {result.entries.length ? (
            <>
              <p className="muted" role="status">
                {result.source}
                {isEnglish && ' · Matching meanings can differ in context.'}
              </p>
              <ul>
                {result.entries.map(({ spelling, reading, meanings }, i) => (
                  <li key={i}>
                    <div lang="ja">
                      <strong>{spelling}</strong>
                      {reading && spelling !== reading && <span className="muted"> {reading}</span>}
                    </div>
                    <p>{meanings.join(' / ')}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p role="status">
              {isEnglish ? 'No matching meaning in your vocabulary.' : 'No matching word found.'}
            </p>
          )}
          {result.source === 'Your vocabulary' && !isEnglish && (
            <Button type="button" variant="secondary" onClick={() => setExternal(true)}>
              Check JMdict for other matches
            </Button>
          )}
          {result.source === 'JMdict' && (
            <small className="muted">
              Adapted from{' '}
              <a
                href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project"
                target="_blank"
                rel="noreferrer"
              >
                JMdict
              </a>{' '}
              ({dictionaryVersion}), © Electronic Dictionary Research and Development Group.{' '}
              <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noreferrer">
                EDRDG licence
              </a>{' '}
              ·{' '}
              <a
                href="https://creativecommons.org/licenses/by-sa/4.0/"
                target="_blank"
                rel="noreferrer"
              >
                CC BY-SA 4.0
              </a>
            </small>
          )}
        </>
      )}
    </div>
  );
}
