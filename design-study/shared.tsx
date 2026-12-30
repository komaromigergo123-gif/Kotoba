import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Volume2, Square, X } from 'lucide-react';
import type { Design, Screen } from './catalog';
import type { Session, Word } from './study';
import type { Preferences, Patch } from './appearance';
export type Model = {
  d: Design;
  p: Preferences;
  patch: Patch;
  page: Screen;
  go: (s: Screen) => void;
  list: Word[];
  edit: (id: number, sentence?: boolean) => void;
  save: (id: number, w: Word) => void;
  pack: number;
  choose: (index: number) => void;
  sessionPack: number;
  session: Session;
  update: (s: Session) => void;
  begin: (s: Session, scope: number) => void;
  resume: () => void;
  active: boolean;
};
export const Context = createContext<Model | null>(null);
export function useStudy() {
  return useContext(Context)!;
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialogBody">
        <div className="row dialogTitle">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Speak({ text }: { text: string }) {
  const [state, set] = useState('');
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (state !== 'playing') set('');
    }, 3000);
    return () => clearTimeout(timer);
  }, [state]);
  useEffect(
    () => () => {
      if (current.current) {
        current.current = null;
        window.speechSynthesis?.cancel();
      }
    },
    [text],
  );
  function play() {
    const engine = window.speechSynthesis;
    if (!engine) {
      set('Speech unavailable');
      return;
    }
    engine.cancel();
    if (state === 'playing') {
      set('');
      return;
    }
    const voice = engine
      .getVoices()
      .find((v) => v.localService && v.lang.toLowerCase().startsWith('ja'));
    if (!voice) {
      set('Install a Japanese voice for playback');
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    current.current = utter;
    utter.lang = 'ja-JP';
    utter.voice = voice;
    utter.rate = 0.9;
    utter.onend = () => {
      if (utter === current.current) set('');
    };
    utter.onerror = (e) => {
      if (utter === current.current)
        set(['canceled', 'interrupted'].includes(e.error) ? '' : 'Playback unavailable');
    };
    set('playing');
    engine.speak(utter);
  }
  return (
    <span className="audio">
      <button
        type="button"
        className="icon"
        aria-label={state === 'playing' ? 'Stop audio' : 'Listen to ' + text}
        onClick={play}
      >
        {state === 'playing' ? <Square /> : <Volume2 />}
      </button>
      {state && state !== 'playing' && (
        <span className="notice" role="status">
          {state}
        </span>
      )}
    </span>
  );
}
export function Bar({ value, total = 100, name }: { value: number; total?: number; name: string }) {
  return (
    <div
      className="bar"
      role="progressbar"
      aria-label={name}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={total}
    >
      <i style={{ width: (100 * value) / total + '%' }} />
    </div>
  );
}
