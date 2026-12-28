import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { isImeKeyEvent } from '../../lib/keyboard';
import { CheckIcon, ChevronDownIcon } from './icons';
import { usePopover } from './usePopover';

type Props = {
  id: string;
  value: string;
  models: string[];
  disabled?: boolean;
  'aria-describedby'?: string;
  onChange: (value: string) => void;
};

/** 可手动输入的模型选择框；加载过模型后，输入内容会即时筛选列表。 */
export function ModelCombobox({ id, value, models, disabled = false, onChange, ...aria }: Props) {
  const listId = `${id}-options`;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const opensUpward = usePopover(open, rootRef, () => setOpen(false));
  const hasModels = models.length > 0;

  const visibleModels = useMemo(() => {
    const query = value.trim().toLowerCase();
    if (!filtering || !query) return models;
    return models.filter((model) => model.toLowerCase().includes(query));
  }, [filtering, models, value]);

  useEffect(() => {
    setOpen(false);
    setFiltering(false);
  }, [models]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  function openAll() {
    setFiltering(false);
    setActiveIndex(models.indexOf(value));
    setOpen(true);
  }

  function choose(model: string) {
    onChange(model);
    setOpen(false);
    setFiltering(false);
    inputRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!hasModels || isImeKeyEvent({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openAll();
        return;
      }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => Math.min(Math.max(index + step, 0), visibleModels.length - 1));
    } else if (event.key === 'Enter' && open) {
      // 列表展开时回车用于选中，不提交表单。
      event.preventDefault();
      const model = visibleModels[activeIndex];
      if (model) choose(model);
      else setOpen(false);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={`model-combobox${hasModels ? ' has-models' : ''}`}>
      <input
        ref={inputRef}
        id={id}
        className="ui-input"
        disabled={disabled}
        value={value}
        autoComplete="off"
        spellCheck={false}
        role={hasModels ? 'combobox' : undefined}
        aria-expanded={hasModels ? open : undefined}
        aria-controls={hasModels && open ? listId : undefined}
        aria-autocomplete={hasModels ? 'list' : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          if (hasModels) {
            setFiltering(true);
            setActiveIndex(-1);
            setOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
        {...aria}
      />
      {hasModels && (
        <button
          type="button"
          className="model-combobox-toggle"
          disabled={disabled}
          aria-label={open ? '收起模型列表' : '展开模型列表'}
          onClick={() => (open ? setOpen(false) : openAll())}
        >
          <ChevronDownIcon />
        </button>
      )}
      {hasModels && open && (
        <ul
          ref={listRef}
          id={listId}
          className={`ui-popover-list${opensUpward ? ' is-upward' : ''}`}
          role="listbox"
          aria-label="已加载模型"
        >
          {visibleModels.map((model, index) => (
            <li
              key={model}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={model === value}
              className={index === activeIndex ? 'is-active' : undefined}
              onPointerMove={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(model)}
            >
              <span>{model}</span>
              {model === value && <CheckIcon />}
            </li>
          ))}
          {visibleModels.length === 0 && (
            <li className="ui-popover-empty" role="presentation">
              没有匹配的模型，将按输入的名称使用
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
