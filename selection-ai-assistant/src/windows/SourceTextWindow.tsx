import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState, type MouseEvent } from 'react';
import {
  formatCommandError,
  getLatestSourceTextContext,
  hideSourceTextWindow,
  startDragSourceTextWindow,
  type PanelContext,
  type SourceTextContext,
} from '../api/tauri';
import { CloseIcon } from '../components/ui/icons';
import { useEscapeKey } from '../lib/keyboard';
import { useWindowEvents } from '../lib/windowEvents';

const INTERACTIVE_HEADER_SELECTOR = 'button, input, textarea, select, a, [role="button"]';

export function SourceTextWindow() {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  function applySourceText(nextText: string) {
    setText(nextText);
    setError(null);
  }

  useWindowEvents({
    source_text_context: (context: SourceTextContext) => applySourceText(context.text),
    panel_context: (context: PanelContext) => applySourceText(context.selection.text),
  });

  useEscapeKey(() => void closeWindow());

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void | Promise<void>> = [];

    async function recoverLatestSourceText(replaceExisting: boolean) {
      try {
        const context = await getLatestSourceTextContext();
        if (disposed || !context?.text?.trim()) return;
        if (replaceExisting) {
          applySourceText(context.text);
        } else {
          setText((current) => (current.trim() ? current : context.text));
          setError(null);
        }
      } catch (err) {
        if (!disposed) setError(formatCommandError(err));
      }
    }

    getCurrentWindow()
      .onFocusChanged((event) => {
        if (event.payload) void recoverLatestSourceText(true);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisteners.push(fn);
      });

    void recoverLatestSourceText(false);

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => void fn());
    };
  }, []);

  async function closeWindow() {
    try {
      await hideSourceTextWindow();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function dragWindowFromHeader(event: MouseEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element | null)?.closest(INTERACTIVE_HEADER_SELECTOR)) return;
    try {
      await startDragSourceTextWindow();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  return (
    <section className="source-text-window">
      <header className="source-text-header" title="拖拽移动原文窗口" onMouseDown={dragWindowFromHeader}>
        <h1>原文</h1>
        <button type="button" className="icon-button icon-button--close" aria-label="关闭原文窗口" title="关闭（Esc）" onClick={closeWindow}>
          <CloseIcon />
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <article className="source-text-body">{text || '等待原文内容'}</article>
    </section>
  );
}
