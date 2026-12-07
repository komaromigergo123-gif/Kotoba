import { IconButton } from './ui';
import { useRef, type InputHTMLAttributes, type RefObject } from 'react';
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
  function updateValue(element: HTMLInputElement) {
    const raw = element.value;
    const converted = enabled ? convertKana(raw) : raw;
    if (converted !== raw) {
      const start = element.selectionStart ?? raw.length;
      const end = element.selectionEnd ?? start;
      const direction = element.selectionDirection ?? undefined;
      const mapOffset = (offset: number) => {
        if (offset === 0) return 0;
        const suffix = convertKana(raw.slice(offset));
        return converted.endsWith(suffix)
          ? converted.length - suffix.length
          : Math.min(converted.length, convertKana(raw.slice(0, offset)).length);
      };
      // Apply the committed edit even if React sees the same final state. Update the DOM
      // before restoring the selection so shrinking a syllable doesn't move the caret.
      element.value = converted;
      element.setSelectionRange(mapOffset(start), mapOffset(end), direction);
    }
    onValueChange(converted);
  }
  return (
    <div className="japanese-input">
      <input
        {...props}
        ref={inputRef}
        value={value}
        autoComplete={showToggle ? 'off' : props.autoComplete}
        autoCorrect={showToggle ? 'off' : props.autoCorrect}
        autoCapitalize={showToggle ? 'off' : props.autoCapitalize}
        spellCheck={showToggle ? false : props.spellCheck}
        onChange={(e) => {
          if (composing.current || (e.nativeEvent as InputEvent).isComposing)
            onValueChange(e.currentTarget.value);
          else updateValue(e.currentTarget);
        }}
        onCompositionStart={(e) => {
          composing.current = true;
          onCompositionStart?.(e);
        }}
        onCompositionEnd={(e) => {
          composing.current = false;
          updateValue(e.currentTarget);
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
