import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  cancelAiRequest,
  formatCommandError,
  getLatestPanelContext,
  hideAiPanel,
  hideSourceTextWindow,
  runAiAction,
  runAiFollowUp,
  showSourceTextWindow,
  startDragAiPanel,
  type PanelContext,
  type UiAction,
} from '../api/tauri';
import { ActionBar } from '../components/ActionBar';
import { actionLabels } from '../components/actionLabels';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { CopyButton } from '../components/ui/CopyButton';
import { CloseIcon } from '../components/ui/icons';
import { isImeKeyEvent, useEscapeKey } from '../lib/keyboard';
import { useWindowEvents } from '../lib/windowEvents';
import { initialPanelState, panelReducer } from '../stores/panelStore';

type StreamDelta = { requestId: string; delta: string };
type StreamError = { requestId: string; code: string; message: string };
type StreamDone = { requestId: string };

/** 多久没有收到新内容就视为超时；持续输出的长回答不受影响。 */
const AI_STREAM_IDLE_TIMEOUT_MS = 60_000;
const DEFAULT_IDLE_MESSAGE = '点击“执行当前动作”开始生成。';
const INTERACTIVE_HEADER_SELECTOR = 'button, input, textarea, select, a, [role="button"]';
const SELECTED_TEXT_PREVIEW_LIMIT = 140;
const AUTO_SCROLL_BOTTOM_THRESHOLD_PX = 48;
const FOLLOW_UP_MAX_HEIGHT_PX = 120;

function isLongSelectedText(text: string) {
  return text.length > SELECTED_TEXT_PREVIEW_LIMIT;
}

function selectedTextPreview(text: string, expanded: boolean) {
  if (!text) return '等待选中文本';
  if (expanded || !isLongSelectedText(text)) return text;
  return `${text.slice(0, SELECTED_TEXT_PREVIEW_LIMIT)}…`;
}

function isScrolledNearBottom(element: HTMLElement) {
  const remaining = element.scrollHeight - element.clientHeight - element.scrollTop;
  return remaining <= AUTO_SCROLL_BOTTOM_THRESHOLD_PX;
}

export function AiPanel() {
  const [panel, dispatchPanel] = useReducer(panelReducer, initialPanelState);
  const [activeAction, setActiveAction] = useState<UiAction>('explain');
  const [selectedText, setSelectedText] = useState('');
  const [selectedSelectionId, setSelectedSelectionId] = useState<string | null>(null);
  const [selectedTextExpanded, setSelectedTextExpanded] = useState(false);
  const [sourceWindowOpen, setSourceWindowOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [idleMessage, setIdleMessage] = useState(DEFAULT_IDLE_MESSAGE);
  const activeRequestId = useRef<string | null>(null);
  const selectedSelectionIdRef = useRef<string | null>(null);
  const selectedTextRef = useRef('');
  const streamTimeoutId = useRef<number | null>(null);
  const answerRef = useRef<HTMLElement | null>(null);
  const questionRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldAutoScrollAnswer = useRef(true);

  function isSameVisibleSelection(context: PanelContext) {
    const incomingSelectionId = context.selection.id ?? null;
    if (incomingSelectionId && selectedSelectionIdRef.current) {
      return incomingSelectionId === selectedSelectionIdRef.current;
    }
    return context.selection.text.trim() === selectedTextRef.current.trim();
  }

  useWindowEvents(
    {
      panel_context: (context: PanelContext) => {
        if (activeRequestId.current !== null) {
          if (isSameVisibleSelection(context)) return;
          if (context.autoRun !== true) {
            syncPanelSelection(context);
            return;
          }
        }

        const { action, text } = applyPanelContext(context);
        if (context.autoRun === true) {
          void runActionForText(action, text);
        }
      },
      source_text_window_hidden: () => setSourceWindowOpen(false),
      ai_stream_delta: ({ requestId, delta }: StreamDelta) => {
        if (activeRequestId.current === requestId) startStreamTimeout(requestId);
        dispatchPanel({ type: 'delta', requestId, delta });
      },
      ai_stream_error: (payload: StreamError) => {
        if (activeRequestId.current !== payload.requestId) return;
        finishActiveRequest();
        setError(formatCommandError(payload));
        dispatchPanel({ type: 'finish', requestId: payload.requestId });
      },
      ai_stream_done: ({ requestId }: StreamDone) => {
        if (activeRequestId.current === requestId) {
          finishActiveRequest();
          setIdleMessage('模型没有返回内容，可以重试或换一个动作。');
        }
        dispatchPanel({ type: 'finish', requestId });
      },
    },
    (err) => setError(formatCommandError(err)),
  );

  useEffect(() => clearStreamTimeout, []);

  useEscapeKey(() => void closePanel());

  useLayoutEffect(() => {
    const textarea = questionRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    if (textarea.scrollHeight > 0) {
      textarea.style.height = `${Math.min(textarea.scrollHeight + 2, FOLLOW_UP_MAX_HEIGHT_PX)}px`;
    }
  }, [question]);

  useEffect(() => {
    const answer = answerRef.current;
    if (!answer || !shouldAutoScrollAnswer.current) return;
    answer.scrollTop = answer.scrollHeight;
  }, [panel.answer]);

  function clearStreamTimeout() {
    if (streamTimeoutId.current === null) return;
    window.clearTimeout(streamTimeoutId.current);
    streamTimeoutId.current = null;
  }

  function finishActiveRequest() {
    activeRequestId.current = null;
    clearStreamTimeout();
  }

  /** 停止正在进行的请求，让后端断开与服务商的连接，不再继续消耗额度。 */
  function cancelActiveRequest() {
    const requestId = activeRequestId.current;
    if (requestId === null) return;
    finishActiveRequest();
    dispatchPanel({ type: 'finish', requestId });
    void cancelAiRequest(requestId).catch((err: unknown) =>
      console.error('取消 AI 请求失败:', formatCommandError(err)),
    );
  }

  function stopGenerating() {
    cancelActiveRequest();
    setIdleMessage('已停止生成。');
  }

  function startStreamTimeout(requestId: string) {
    clearStreamTimeout();
    streamTimeoutId.current = window.setTimeout(() => {
      if (activeRequestId.current !== requestId) return;
      cancelActiveRequest();
      setError('AI 请求超时，请稍后重试或检查服务商配置。');
    }, AI_STREAM_IDLE_TIMEOUT_MS);
  }

  function syncPanelSelection(context: PanelContext, actionOverride?: UiAction) {
    const text = context.selection.text;
    const action = actionOverride ?? context.action;
    setSelectedText(text);
    setSelectedSelectionId(context.selection.id ?? null);
    selectedTextRef.current = text;
    selectedSelectionIdRef.current = context.selection.id ?? null;
    setSelectedTextExpanded(false);
    setSourceWindowOpen(false);
    setActiveAction(action);
    setError(null);
    return { action, text, selectionId: context.selection.id ?? null };
  }

  function applyPanelContext(context: PanelContext, actionOverride?: UiAction) {
    const result = syncPanelSelection(context, actionOverride);
    cancelActiveRequest();
    setIdleMessage(DEFAULT_IDLE_MESSAGE);
    shouldAutoScrollAnswer.current = true;
    dispatchPanel({ type: 'reset' });
    return result;
  }

  async function loadLatestPanelContext(actionOverride?: UiAction) {
    try {
      const context = await getLatestPanelContext();
      if (!context?.selection?.text?.trim()) return null;
      return applyPanelContext(context, actionOverride);
    } catch (err) {
      setError(formatCommandError(err));
      return null;
    }
  }

  async function runActionForText(action: UiAction, text: string, options: { showMissingTextError?: boolean } = {}) {
    if (!text.trim()) {
      if (options.showMissingTextError === true) {
        setError('请先选中文本后再执行 AI 动作。');
      }
      return;
    }

    cancelActiveRequest();
    setActiveAction(action);
    setError(null);
    shouldAutoScrollAnswer.current = true;
    const requestId = crypto.randomUUID();
    activeRequestId.current = requestId;
    dispatchPanel({ type: 'start', requestId });
    startStreamTimeout(requestId);

    try {
      await runAiAction({ requestId, action, text });
    } catch (err) {
      if (activeRequestId.current !== requestId) return;
      activeRequestId.current = null;
      clearStreamTimeout();
      const message = formatCommandError(err);
      setError(message);
      dispatchPanel({ type: 'reset' });
    }
  }

  function selectAction(action: UiAction) {
    setActiveAction(action);
    setError(null);
    if (!selectedText.trim()) {
      void loadLatestPanelContext(action);
    }
  }

  async function executeActiveAction() {
    let action = activeAction;
    let text = selectedText;

    if (selectedSelectionId) {
      const latest = await loadLatestPanelContextIfNewer(selectedSelectionId);
      if (latest) {
        action = latest.action;
        text = latest.text;
      }
    }

    if (!text.trim()) {
      const latest = await loadLatestPanelContext();
      if (latest) {
        action = latest.action;
        text = latest.text;
      }
    }

    await runActionForText(action, text, { showMissingTextError: true });
  }

  async function loadLatestPanelContextIfNewer(currentSelectionId: string) {
    try {
      const context = await getLatestPanelContext();
      if (!context?.selection?.text?.trim()) return null;
      const latestSelectionId = context.selection.id;
      if (!latestSelectionId || latestSelectionId === currentSelectionId) return null;
      return applyPanelContext(context);
    } catch (err) {
      setError(formatCommandError(err));
      return null;
    }
  }

  async function sendFollowUp() {
    // 上一条回答还没结束时，把半截内容当成历史发出去没有意义；保留输入等它结束。
    if (activeRequestId.current !== null) return;

    const trimmedQuestion = question.trim();
    const previousAnswer = panel.answer.trim();

    if (!trimmedQuestion) {
      setError('请输入追问内容。');
      return;
    }
    if (!selectedText.trim()) {
      setError('请先选中文本后再追问。');
      return;
    }
    if (!previousAnswer) {
      setError('请先执行一次 AI 动作后再追问。');
      return;
    }

    setError(null);
    setQuestion('');
    shouldAutoScrollAnswer.current = true;
    const requestId = crypto.randomUUID();
    const initialAnswer = `${previousAnswer}\n\n---\n\n追问：${trimmedQuestion}\n\n回答：`;
    activeRequestId.current = requestId;
    dispatchPanel({ type: 'start', requestId, initialAnswer });
    startStreamTimeout(requestId);

    try {
      await runAiFollowUp({
        requestId,
        originalText: selectedText,
        previousAnswer,
        question: trimmedQuestion,
      });
    } catch (err) {
      if (activeRequestId.current !== requestId) return;
      activeRequestId.current = null;
      clearStreamTimeout();
      setError(formatCommandError(err));
      setQuestion((current) => current || trimmedQuestion);
      dispatchPanel({ type: 'finish', requestId });
    }
  }

  function sendFollowUpOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter may be confirming an IME candidate, not submitting the question.
    if (event.key !== 'Enter' || event.shiftKey || isImeKeyEvent({ isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return;
    event.preventDefault();
    void sendFollowUp();
  }

  async function openSourceWindow() {
    if (sourceWindowOpen) {
      try {
        await hideSourceTextWindow();
        setSourceWindowOpen(false);
      } catch (err) {
        setError(formatCommandError(err));
      }
      return;
    }

    let text = selectedText;

    if (selectedSelectionId) {
      const latest = await loadLatestPanelContextIfNewer(selectedSelectionId);
      if (latest) {
        text = latest.text;
      }
    }

    if (!text.trim()) {
      const latest = await loadLatestPanelContext();
      if (latest) {
        text = latest.text;
      }
    }

    if (!text.trim()) return;

    try {
      await showSourceTextWindow(text);
      setSourceWindowOpen(true);
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function closePanel() {
    // 再次打开面板总会重新执行，关闭后继续生成只是白白消耗额度。
    cancelActiveRequest();
    try {
      await hideAiPanel();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  async function dragPanelFromHeader(event: MouseEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element | null)?.closest(INTERACTIVE_HEADER_SELECTOR)) return;
    try {
      await startDragAiPanel();
    } catch (err) {
      setError(formatCommandError(err));
    }
  }

  function updateAnswerAutoScrollPreference() {
    const answer = answerRef.current;
    if (!answer) return;
    shouldAutoScrollAnswer.current = isScrolledNearBottom(answer);
  }

  const hasSelectedText = selectedText.trim().length > 0;
  const selectedTextIsLong = isLongSelectedText(selectedText);
  const topPreviewText = selectedTextPreview(selectedText, selectedTextExpanded);

  return (
    <section className="ai-panel">
      <header className="panel-header" title="拖拽移动面板" onMouseDown={dragPanelFromHeader}>
        <strong>动作：{actionLabels[activeAction]}</strong>
        <button type="button" className="icon-button icon-button--close" aria-label="关闭面板" title="关闭（Esc）" onClick={closePanel}>
          <CloseIcon />
        </button>
      </header>

      <section className="selected-text-card" aria-label="选中文本">
        <div className="selected-text-card-header">
          <strong>选中文本</strong>
          {hasSelectedText && (
            <button type="button" className="source-window-button" aria-pressed={sourceWindowOpen} onClick={openSourceWindow}>
              {sourceWindowOpen ? '关闭左侧原文' : '在左侧窗口打开原文'}
            </button>
          )}
        </div>
        <p className={`selected-text-preview${selectedTextIsLong ? (selectedTextExpanded ? ' is-expanded' : ' is-collapsed') : ''}`}>
          {topPreviewText}
        </p>
        {selectedTextIsLong && (
          <div className="selected-text-actions">
            <span>{selectedTextExpanded ? '完整原文已展开' : '已默认缩略，避免挤占回答区域'}</span>
            <button
              type="button"
              className="selected-text-expand-button"
              aria-expanded={selectedTextExpanded}
              onClick={() => setSelectedTextExpanded((expanded) => !expanded)}
            >
              {selectedTextExpanded ? '收起原文' : '显示完整原文'}
            </button>
          </div>
        )}
      </section>

      <div className="panel-controls">
        <ActionBar activeAction={activeAction} onSelect={selectAction} />
        <div className="panel-control-buttons">
          {panel.answer && !panel.running && (
            <CopyButton text={panel.answer} label="复制回答" onError={setError} />
          )}
          {panel.running && (
            <button type="button" className="btn stop-action-button" onClick={stopGenerating}>
              停止
            </button>
          )}
          <button type="button" className="execute-action-button" onClick={executeActiveAction}>
            执行当前动作
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>

      <div className="panel-body">
        <article ref={answerRef} className="ai-answer" aria-live="polite" onScroll={updateAnswerAutoScrollPreference}>
          {panel.answer ? <MarkdownPreview markdown={panel.answer} /> : (
            <p className={`ai-answer-placeholder${panel.running ? ' is-running' : ''}`}>
              {panel.running ? '生成中…' : idleMessage}
            </p>
          )}
        </article>
      </div>

      <footer className="panel-footer">
        <textarea
          ref={questionRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={sendFollowUpOnEnter}
          placeholder="追问"
          rows={1}
          aria-label="追问"
        />
        <button type="button" className="btn btn--primary" disabled={panel.running} onClick={sendFollowUp}>
          发送
        </button>
      </footer>
    </section>
  );
}
