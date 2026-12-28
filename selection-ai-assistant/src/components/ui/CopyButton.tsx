import { useEffect, useRef, useState } from 'react';
import { copyToClipboard, formatCommandError } from '../../api/tauri';
import { CheckIcon, CopyIcon } from './icons';

const COPIED_FEEDBACK_MS = 1_600;

type Props = {
  text: string;
  label: string;
  onError: (message: string) => void;
};

export function CopyButton({ text, label, onError }: Props) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
    },
    [],
  );

  async function copy() {
    try {
      await copyToClipboard(text);
      setCopied(true);
      if (timeoutRef.current !== null) window.clearTimeout(timeoutRef.current);
      timeoutRef.current = window.setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    } catch (err) {
      onError(formatCommandError(err));
    }
  }

  return (
    <button
      type="button"
      className={`icon-button${copied ? ' is-confirmed' : ''}`}
      aria-label={copied ? '已复制' : label}
      title={copied ? '已复制' : label}
      onClick={() => void copy()}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}
