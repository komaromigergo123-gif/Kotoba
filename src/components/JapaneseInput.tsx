import { IconButton } from './ui';
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes, type RefObject } from 'react';
import { toKana } from 'wanakana';

const customKanaMapping = { dzu: 'づ', dzi: 'ぢ' };

// Include hyphens next to kana already committed during incremental conversion.
// Leave standalone punctuation and spaces intact.
export function convertKana(text: string, final = false) {
  return text.replace(
    /[a-zA-Z'][a-zA-Z'-]*|(?<=[\p{Script=Hiragana}\p{Script=Katakana}ー])-+|-+(?=[\p{Script=Hiragana}\p{Script=Katakana}ー])/gu,
    (romaji) => toKana(romaji, { IMEMode: !final, customKanaMapping }),
  );
}
export const finalizeKana = (text: string, enabled: boolean) =>
  enabled ? convertKana(text, true) : text;

function kanaOffset(raw: string, converted: string, offset: number) {
  if (offset === 0) return 0;
  const suffix = convertKana(raw.slice(offset));
  return converted.endsWith(suffix)
    ? converted.length - suffix.length
    : Math.min(converted.length, convertKana(raw.slice(0, offset)).length);
}

function convertedSelection(element: HTMLInputElement, raw: string, converted: string) {
  const start = element.selectionStart ?? raw.length;
  const end = element.selectionEnd ?? start;
  return {
    text: converted,
    start: kanaOffset(raw, converted, start),
    end: kanaOffset(raw, converted, end),
    direction: element.selectionDirection ?? undefined,
  };
}

const romajiComposition = /^[a-zA-Z'-]+$/;
const nativeComposition = /[^\u0000-\u007f]/;

function insertConvertedText(element: HTMLInputElement, event: InputEvent) {
  const {
    value,
    selectionStart: start,
    selectionEnd: end,
    selectionDirection: direction,
  } = element;
  if (start === null || end === null || !event.data) return;
  const raw = value.slice(0, start) + event.data + value.slice(end);
  const converted = convertKana(raw);
  if (converted === raw) return;

  // Use one native replacement for the changed portion when available. Assigning .value
  // after the edit discards Blink's text undo history, even for an unrelated part of the input.
  let head = 0;
  while (head < start && value[head] === converted[head]) head++;
  let tail = 0;
  while (
    tail < value.length - end &&
    tail < converted.length - head &&
    value[value.length - 1 - tail] === converted[converted.length - 1 - tail]
  )
    tail++;
  element.setSelectionRange(head, value.length - tail);
  try {
    if (document.execCommand('insertText', false, converted.slice(head, converted.length - tail))) {
      event.preventDefault();
      const caret = kanaOffset(raw, converted, start + event.data.length);
      element.setSelectionRange(caret, caret);
      return;
    }
  } catch {
    // Let the browser apply the original edit if it declines the replacement command.
  }
  element.setSelectionRange(start, end, direction ?? undefined);
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onValueChange: (value: string) => void;
  enabled: boolean;
  onToggle: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  showToggle?: boolean;
};
export function JapaneseInput({
  value,
  onValueChange,
  enabled,
  onToggle,
  inputRef,
  children,
  showToggle = true,
  onCompositionStart,
  onCompositionUpdate,
  onCompositionEnd,
  onBlur,
  onSelect,
  onKeyDown,
  ...props
}: Props) {
  const composing = useRef(false);
  const compositionText = useRef('');
  const nativeIme = useRef(false);
  const [preview, setPreview] = useState<ReturnType<typeof convertedSelection>>();
  const previewScroller = useRef<HTMLDivElement>(null);
  const previewCaret = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = inputRef.current;
    if (!element || !enabled || !document.queryCommandSupported?.('insertText')) return;
    let replacing = false;
    const beforeInput = (event: InputEvent) => {
      if (
        replacing ||
        composing.current ||
        event.isComposing ||
        !event.cancelable ||
        (event.inputType !== 'insertText' && event.inputType !== 'insertFromPaste')
      )
        return;
      replacing = true;
      try {
        insertConvertedText(element, event);
      } finally {
        replacing = false;
      }
    };
    element.addEventListener('beforeinput', beforeInput);
    return () => element.removeEventListener('beforeinput', beforeInput);
  }, [enabled, inputRef]);
  useLayoutEffect(() => {
    const scroller = previewScroller.current;
    const caret = previewCaret.current;
    if (!scroller || !caret) return;
    const field = scroller.getBoundingClientRect();
    const edge = caret.getBoundingClientRect();
    if (edge.left < field.left) scroller.scrollLeft += edge.left - field.left;
    else if (edge.right > field.right) scroller.scrollLeft += edge.right - field.right;
  }, [preview]);

  function recordComposition(text: string) {
    compositionText.current = text;
    if (nativeComposition.test(text)) nativeIme.current = true;
  }

  function updateValue(element: HTMLInputElement) {
    setPreview(undefined);
    const raw = element.value;
    const converted = enabled ? convertKana(raw) : raw;
    if (converted !== raw) {
      const { start, end, direction } = convertedSelection(element, raw, converted);
      // Apply the committed edit even if React sees the same final state. Update the DOM
      // before restoring the selection so shrinking a syllable doesn't move the caret.
      element.value = converted;
      element.setSelectionRange(start, end, direction);
    }
    onValueChange(converted);
  }

  const visiblePreview = enabled ? preview : undefined;
  return (
    <div className="japanese-input">
      <input
        {...props}
        ref={inputRef}
        value={value}
        data-kana-preview={visiblePreview ? '' : undefined}
        autoComplete={enabled ? 'off' : props.autoComplete}
        autoCorrect={enabled ? 'off' : props.autoCorrect}
        autoCapitalize={enabled ? 'off' : props.autoCapitalize}
        spellCheck={enabled ? false : props.spellCheck}
        onChange={(e) => {
          const element = e.currentTarget;
          const event = e.nativeEvent as InputEvent;
          if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
            setPreview(undefined);
            onValueChange(element.value);
            return;
          }
          const compositionEdit = event.inputType === 'insertCompositionText';
          if (!composing.current && !event.isComposing && !compositionEdit) {
            updateValue(element);
            return;
          }
          if ((compositionEdit || event.isComposing) && typeof event.data === 'string')
            recordComposition(event.data);
          const raw = element.value;
          const converted =
            enabled && !nativeIme.current && romajiComposition.test(compositionText.current)
              ? convertKana(raw)
              : raw;
          // Blink sends non-cancelable composition edits and can replay the entire
          // candidate if script replaces the input value mid-composition. Keep its
          // text/range intact and render the converted view until the IME commits.
          setPreview(converted === raw ? undefined : convertedSelection(element, raw, converted));
          onValueChange(raw);
        }}
        onCompositionStart={(e) => {
          composing.current = true;
          compositionText.current = '';
          nativeIme.current = false;
          onCompositionStart?.(e);
        }}
        onCompositionUpdate={(e) => {
          recordComposition(e.data);
          onCompositionUpdate?.(e);
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          if (nativeIme.current || nativeComposition.test(e.data)) {
            setPreview(undefined);
            onValueChange(e.currentTarget.value);
          } else {
            updateValue(e.currentTarget);
          }
          compositionText.current = '';
          nativeIme.current = false;
          onCompositionEnd?.(e);
        }}
        onSelect={(e) => {
          if (visiblePreview)
            setPreview(
              convertedSelection(e.currentTarget, e.currentTarget.value, visiblePreview.text),
            );
          onSelect?.(e);
        }}
        onBlur={(e) => {
          if (visiblePreview) updateValue(e.currentTarget);
          composing.current = false;
          compositionText.current = '';
          nativeIme.current = false;
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (
            e.key === 'Enter' &&
            (composing.current ||
              e.nativeEvent.isComposing ||
              e.nativeEvent.keyCode === 229 ||
              e.repeat)
          )
            e.preventDefault();
          onKeyDown?.(e);
        }}
      />
      {visiblePreview && (
        <div className="kana-composition-preview" aria-hidden="true">
          <div className="kana-composition-scroll" ref={previewScroller}>
            {visiblePreview.text.slice(0, visiblePreview.start)}
            {visiblePreview.start !== visiblePreview.end ? (
              <span className="kana-composition-selection" ref={previewCaret}>
                {visiblePreview.text.slice(visiblePreview.start, visiblePreview.end)}
              </span>
            ) : (
              <span className="kana-composition-caret" ref={previewCaret} />
            )}
            {visiblePreview.text.slice(visiblePreview.end)}
          </div>
        </div>
      )}
      {children}
      {showToggle && (
        <IconButton
          className="kana-toggle"
          aria-label="Convert romaji to kana"
          aria-pressed={enabled}
          disabled={props.disabled}
          onClick={() => {
            onToggle();
            inputRef.current?.focus();
          }}
          tooltip="Convert romaji to kana"
        >
          <span lang="ja">あ</span> / A
        </IconButton>
      )}
    </div>
  );
}
