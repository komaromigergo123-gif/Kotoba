import { IconButton } from './ui';
import { useLayoutEffect, useRef, type InputHTMLAttributes, type RefObject } from 'react';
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
  showToggle = true,
  onCompositionStart,
  onCompositionEnd,
  onKeyDown,
  ...props
}: Props) {
  const composing = useRef(false);
  const selection = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (selection.current && inputRef.current === document.activeElement) {
      inputRef.current?.setSelectionRange(...selection.current);
      selection.current = null;
    }
  }, [value, inputRef]);
  return (
    <div className="japanese-input">
      <input
        {...props}
        ref={inputRef}
        value={value}
        onChange={(e) => {
          const element = e.currentTarget;
          const raw = element.value;
          if (!enabled || composing.current || (e.nativeEvent as InputEvent).isComposing) {
            onValueChange(raw);
            return;
          }
          const start = element.selectionStart ?? raw.length;
          const end = element.selectionEnd ?? start;
          const converted = convertKana(raw);
          selection.current = [
            convertKana(raw.slice(0, start)).length,
            convertKana(raw.slice(0, end)).length,
          ];
          onValueChange(converted);
          // React can skip a render when an edit converts back to the same value.
          if (converted === value) {
            element.value = converted;
            element.setSelectionRange(...selection.current);
            selection.current = null;
          }
        }}
        onCompositionStart={(e) => {
          composing.current = true;
          onCompositionStart?.(e);
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          onValueChange(e.currentTarget.value);
          onCompositionEnd?.(e);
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
