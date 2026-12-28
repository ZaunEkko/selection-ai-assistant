import { useState, type KeyboardEvent } from 'react';

type Props = {
  id: string;
  value: string;
  disabled?: boolean;
  'aria-describedby'?: string;
  onChange: (value: string) => void;
};

/** 后端只识别 Ctrl+Alt+单个字母，这里直接录制组合键，避免手写出无效的快捷键。 */
export function HotkeyInput({ id, value, disabled = false, onChange, ...aria }: Props) {
  const [recording, setRecording] = useState(false);
  const [invalid, setInvalid] = useState(false);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Tab') return;
    event.preventDefault();

    if (event.key === 'Escape') {
      event.stopPropagation();
      event.currentTarget.blur();
      return;
    }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;

    // Ctrl+Alt 在部分键盘布局下等同 AltGr，会改变 event.key，因此优先看物理键位。
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^[a-z]$/i.exec(event.key)?.[0].toUpperCase();
    if (event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey && letter) {
      setInvalid(false);
      onChange(`Ctrl+Alt+${letter}`);
      event.currentTarget.blur();
    } else {
      setInvalid(true);
    }
  }

  return (
    <>
      <input
        id={id}
        className="ui-input hotkey-input"
        type="text"
        readOnly
        disabled={disabled}
        value={recording ? '' : value}
        placeholder={recording ? '按下 Ctrl+Alt+字母…' : '点击后按下快捷键'}
        aria-invalid={invalid || undefined}
        onFocus={() => {
          setRecording(true);
          setInvalid(false);
        }}
        onBlur={() => {
          setRecording(false);
          setInvalid(false);
        }}
        onKeyDown={handleKeyDown}
        {...aria}
      />
      {invalid && (
        <p className="field-error" role="alert">
          只支持 Ctrl+Alt+单个字母，请重新按键。
        </p>
      )}
    </>
  );
}
