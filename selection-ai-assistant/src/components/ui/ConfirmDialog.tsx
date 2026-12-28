import { useEffect, useId, useRef, type KeyboardEvent } from 'react';

type DialogAction = {
  label: string;
  tone?: 'primary' | 'danger';
  onSelect: () => void;
};

type Props = {
  title: string;
  description: string;
  actions: DialogAction[];
  onCancel: () => void;
};

export function ConfirmDialog({ title, description, actions, onCancel }: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // 默认聚焦“取消”，避免误按回车触发删除或退出。
    dialogRef.current?.querySelector<HTMLButtonElement>('[data-dialog-cancel]')?.focus();
    return () => previouslyFocused?.focus?.();
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== 'Tab') return;

    const buttons = Array.from(dialogRef.current?.querySelectorAll('button') ?? []);
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  return (
    <div
      className="close-confirm-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className="close-confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={handleKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        <p id={descriptionId}>{description}</p>
        <div className="close-confirm-actions">
          <button type="button" className="btn" data-dialog-cancel onClick={onCancel}>
            取消
          </button>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={`btn${action.tone ? ` btn--${action.tone}` : ''}`}
              onClick={action.onSelect}
            >
              {action.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
