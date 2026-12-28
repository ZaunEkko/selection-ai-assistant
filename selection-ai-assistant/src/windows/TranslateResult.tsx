import { useRef, useState, type MouseEvent } from 'react';
import {
  formatCommandError,
  hideTranslateResult,
  startDragTranslateResultWindow,
  startResizeTranslateResultWindow,
  type TranslateResultDelta,
  type TranslateResultDone,
  type TranslateResultPayload,
} from '../api/tauri';
import { CopyButton } from '../components/ui/CopyButton';
import { CloseIcon } from '../components/ui/icons';
import { useEscapeKey } from '../lib/keyboard';
import { useWindowEvents } from '../lib/windowEvents';

export function TranslateResult() {
  const [translatedText, setTranslatedText] = useState('');
  const [streaming, setStreaming] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);

  /** 划词翻译和截图翻译共用这个浮窗，只接受当前这次请求的内容，避免两边串字。 */
  function isCurrentRequest(requestId?: string | null) {
    return !requestId || !requestIdRef.current || requestId === requestIdRef.current;
  }

  useWindowEvents(
    {
      translate_result: (payload: TranslateResultPayload) => {
        requestIdRef.current = payload.requestId ?? null;
        setTranslatedText(payload.translatedText);
        setStreaming(payload.translatedText === '');
        setError(null);
      },
      translate_result_delta: (payload: TranslateResultDelta) => {
        if (isCurrentRequest(payload.requestId)) setTranslatedText((current) => current + payload.delta);
      },
      translate_result_done: (payload: TranslateResultDone) => {
        if (!isCurrentRequest(payload.requestId)) return;
        if (payload.translatedText) setTranslatedText(payload.translatedText);
        setStreaming(false);
        setError(payload.error ?? null);
      },
    },
    (err) => setError(formatCommandError(err)),
  );

  async function closeWindow() {
    try {
      await hideTranslateResult();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  useEscapeKey(() => void closeWindow());

  function dragFromHeader(event: MouseEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element | null)?.closest('button')) return;
    void startDragTranslateResultWindow();
  }

  return (
    <div className="translate-result-window">
      <header className="translate-result-header" title="拖拽移动翻译浮窗" onMouseDown={dragFromHeader}>
        <span className="translate-result-title">译文</span>
        <div className="translate-result-actions">
          {translatedText && !streaming && <CopyButton text={translatedText} label="复制译文" onError={setError} />}
          <button
            className="icon-button icon-button--close"
            type="button"
            onClick={() => void closeWindow()}
            aria-label="关闭翻译浮窗"
            title="关闭（Esc）"
          >
            <CloseIcon />
          </button>
        </div>
      </header>
      <div className="translate-result-body">
        {translatedText && (
          <p className="translate-result-text" aria-label="译文内容">
            {translatedText}
          </p>
        )}
        {error && (
          <p className="translate-result-error" role="alert">
            {error}
          </p>
        )}
        {!translatedText && !error && (
          <p className="translate-result-loading">{streaming ? '正在翻译…' : '没有返回译文，请重试。'}</p>
        )}
      </div>
      <button
        className="translate-result-resize"
        type="button"
        tabIndex={-1}
        aria-label="调整翻译浮窗大小"
        onMouseDown={(event) => {
          event.preventDefault();
          void startResizeTranslateResultWindow('SouthEast');
        }}
      />
    </div>
  );
}
