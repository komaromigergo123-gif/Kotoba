import { useId, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button, IconButton } from '../components/ui';
import { tagKey, tagName, uniqueTags } from '../domain/tags';

export function TagEditor({
  value,
  onChange,
  options,
  allowCreate = true,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  options: string[];
  allowCreate?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState(-1);
  const selected = new Set(value.map(tagKey));
  const key = tagKey(query);
  const matches = options.filter((tag) => !selected.has(tagKey(tag)) && tagKey(tag).includes(key));
  const create =
    allowCreate && key && !selected.has(key) && !options.some((tag) => tagKey(tag) === key);
  const choices = [...matches.slice(0, 7), ...(create ? [tagName(query)] : [])];
  const open = visible && choices.length > 0;
  function add(tag: string) {
    onChange(uniqueTags([...value, tag]));
    setQuery('');
    setActive(-1);
    setVisible(false);
  }
  return (
    <div className="field tag-editor full">
      <label htmlFor={id}>Tags</label>
      {!!value.length && (
        <div className="tag-chips">
          {value.map((tag) => (
            <span className="tag-chip" key={tagKey(tag)}>
              {tag}
              <IconButton
                tooltip={`Remove tag ${tag}`}
                aria-label={`Remove tag ${tag}`}
                onClick={() => onChange(value.filter((item) => tagKey(item) !== tagKey(tag)))}
              >
                <X size={14} />
              </IconButton>
            </span>
          ))}
        </div>
      )}
      <div className="tag-combobox">
        <div className="inline">
          <input
            id={id}
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            placeholder={allowCreate ? 'Find or create a tag…' : 'Find a tag…'}
            aria-expanded={open}
            aria-controls={open ? id + '-options' : undefined}
            aria-activedescendant={open && active >= 0 ? id + '-' + active : undefined}
            value={query}
            onFocus={() => setVisible(true)}
            onBlur={() => setVisible(false)}
            onChange={(event) => {
              setQuery(event.target.value);
              setVisible(true);
              setActive(-1);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if (!choices.length) return;
                event.preventDefault();
                setVisible(true);
                setActive((index) =>
                  event.key === 'ArrowDown'
                    ? (index + 1) % choices.length
                    : index <= 0
                      ? choices.length - 1
                      : index - 1,
                );
              }
              if (event.key === 'Enter' && key) {
                event.preventDefault();
                const tag =
                  choices[active] ?? choices.find((item) => tagKey(item) === key) ?? choices[0];
                if (tag) add(tag);
              }
              if (event.key === 'Escape' && open) {
                event.stopPropagation();
                setVisible(false);
              }
            }}
          />
          {!!key && !!choices.length && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => add(choices.find((item) => tagKey(item) === key) ?? choices[0])}
            >
              <Plus size={16} /> Add tag
            </Button>
          )}
        </div>
        {open && (
          <ul
            id={id + '-options'}
            role="listbox"
            aria-label="Available tags"
            className="tag-options"
          >
            {choices.map((tag, index) => (
              <li
                id={id + '-' + index}
                key={tagKey(tag)}
                role="option"
                aria-selected={index === active}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => add(tag)}
              >
                {create && index === choices.length - 1 ? `Create “${tag}”` : tag}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
