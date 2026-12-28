import { listen, emit } from '@tauri-apps/api/event';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  cancelAiRequest,
  formatCommandError,
  getRuntimePreferences,
  getLatestPanelContext,
  hideReplacementPresetPanel,
  openPanelFromFloatingButton,
  replaceSelectedText,
  runAiAction,
  showReplacementPresetPanel,
  showTranslateResult,
  type AppBehaviorConfig,
  type PanelContext,
  type TargetPresetKind,
  type Point,
  type Rect,
  type UiAction,
} from '../api/tauri';
import { resolveTargetLanguage } from '../lib/outputTargets';
import { useWindowEvents } from '../lib/windowEvents';

type StreamDelta = { requestId: string; delta: string };
type StreamDone = { requestId: string };
type StreamError = { requestId: string; code: string; message: string };
type FloatingButtonPointerPosition = { x: number; y: number; width?: number; height?: number };
type ToolbarAction = TargetPresetKind | 'more';

/** 多久没有收到新内容就视为超时；持续输出的长译文不受影响。 */
const AI_STREAM_IDLE_TIMEOUT_MS = 45_000;
const TOOLBAR_NOTICE_MS = 3_000;
const FALLBACK_TRANSLATE_RESULT_POSITION: Point = { x: 0, y: 0 };

/** 用户主动取消，不需要提示错误。 */
class RequestCancelledError extends Error {}

function isValidRect(rect: Rect): boolean {
  return rect.width > 0 && rect.height > 0;
}

function firstValidRect(rects: Rect[]): Rect | null {
  return rects.find(isValidRect) ?? null;
}

function rectContainsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

function looksLikeTextSpace(rect: Rect, point?: Point | null): boolean {
  return rect.width >= 240 && rect.height >= 48 && (!point || rectContainsPoint(rect, point));
}

function selectionAnchorPoint(selection: PanelContext['selection']): Point {
  const firstSelectionRect = firstValidRect(selection.selectionRects ?? []);
  const fallbackAnchor = selection.fallbackPoint ?? selection.explicitAnchor;

  if (firstSelectionRect && !looksLikeTextSpace(firstSelectionRect, fallbackAnchor)) {
    return {
      x: firstSelectionRect.x,
      y: firstSelectionRect.y,
    };
  }

  if (firstSelectionRect && looksLikeTextSpace(firstSelectionRect, fallbackAnchor) && selection.fallbackPoint) {
    return selection.fallbackPoint;
  }

  if (selection.explicitAnchor) return selection.explicitAnchor;

  if (selection.fallbackPoint) return selection.fallbackPoint;

  if (selection.anchorRect && isValidRect(selection.anchorRect)) {
    return {
      x: selection.anchorRect.x,
      y: selection.anchorRect.y,
    };
  }

  return FALLBACK_TRANSLATE_RESULT_POSITION;
}

function selectionPlacementRects(selection: PanelContext['selection']): Rect[] {
  const fallbackAnchor = selection.fallbackPoint ?? selection.explicitAnchor;
  const selectionRects = (selection.selectionRects ?? []).filter(
    (rect) => isValidRect(rect) && !looksLikeTextSpace(rect, fallbackAnchor),
  );
  if (selectionRects.length > 0) return selectionRects;
  if (selection.anchorRect && isValidRect(selection.anchorRect) && !looksLikeTextSpace(selection.anchorRect, fallbackAnchor)) {
    return [selection.anchorRect];
  }
  return [];
}

function outputTargetLanguage(behavior: AppBehaviorConfig, kind: TargetPresetKind): string | undefined {
  const targetLanguage = kind === 'translation' ? behavior.translationTargetLanguage : behavior.replacementTargetLanguage;
  const customTarget = kind === 'translation' ? behavior.translationCustomTarget : behavior.replacementCustomTarget;
  return resolveTargetLanguage(targetLanguage, customTarget);
}

async function collectAiStream(request: {
  requestId: string;
  action: UiAction;
  text: string;
  targetLanguage?: string;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
}): Promise<string> {
  const { signal, onDelta, ...aiRequest } = request;
  let streamedText = '';
  let finishStream: (() => void) | null = null;
  let failStream: ((error: Error) => void) | null = null;
  const done = new Promise<void>((resolve, reject) => {
    finishStream = resolve;
    failStream = reject;
  });
  // 事件可能在 invoke 返回前就触发失败；先挂上处理，避免被当成未处理的拒绝。
  done.catch(() => undefined);

  let timeoutId: number | undefined;
  function restartIdleTimeout() {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => {
      failStream?.(new Error('AI 服务商响应超时，请稍后重试。'));
      void cancelAiRequest(request.requestId).catch(() => undefined);
    }, AI_STREAM_IDLE_TIMEOUT_MS);
  }
  function handleAbort() {
    failStream?.(new RequestCancelledError());
    void cancelAiRequest(request.requestId).catch(() => undefined);
  }

  const unlistenDelta = await listen<StreamDelta>('ai_stream_delta', (event) => {
    if (event.payload.requestId === request.requestId) {
      restartIdleTimeout();
      streamedText += event.payload.delta;
      onDelta?.(event.payload.delta);
    }
  });
  const unlistenError = await listen<StreamError>('ai_stream_error', (event) => {
    if (event.payload.requestId === request.requestId) {
      failStream?.(new Error(event.payload.message || event.payload.code));
    }
  });
  const unlistenDone = await listen<StreamDone>('ai_stream_done', (event) => {
    if (event.payload.requestId === request.requestId) {
      finishStream?.();
    }
  });

  try {
    if (signal?.aborted) throw new RequestCancelledError();
    signal?.addEventListener('abort', handleAbort);
    restartIdleTimeout();
    await runAiAction(aiRequest);
    await done;
    return streamedText;
  } finally {
    if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', handleAbort);
    unlistenDelta();
    unlistenError();
    unlistenDone();
  }
}

export function MiniActionBar() {
  const [isTranslating, setIsTranslating] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  const activeTranslationRef = useRef<{ selectionKey: string; controller: AbortController } | null>(null);
  const [activeToolbarAction, setActiveToolbarAction] = useState<ToolbarAction | null>(null);
  const presetVisibilityTokenRef = useRef(0);
  const openPresetTimeoutRef = useRef<number | null>(null);
  const pendingPresetKindRef = useRef<TargetPresetKind | null>(null);
  const isPresetPanelOpenRef = useRef(false);
  const currentPresetKindRef = useRef<TargetPresetKind | null>(null);
  const suppressPresetUntilPointerLeaveRef = useRef(false);

  function clearPresetTimeout() {
    if (openPresetTimeoutRef.current !== null) {
      window.clearTimeout(openPresetTimeoutRef.current);
      openPresetTimeoutRef.current = null;
    }
    pendingPresetKindRef.current = null;
  }

  function resetPresetPanelTracking() {
    clearPresetTimeout();
    presetVisibilityTokenRef.current += 1;
    isPresetPanelOpenRef.current = false;
    currentPresetKindRef.current = null;
  }

  async function closeReplacementPresetPanel() {
    resetPresetPanelTracking();
    try {
      await hideReplacementPresetPanel();
    } catch (err) {
      console.error('关闭替换目标面板失败:', formatCommandError(err));
    }
  }

  function closeTargetPresetPanelIfVisible() {
    clearPresetTimeout();
    if (!isPresetPanelOpenRef.current && currentPresetKindRef.current === null) return;

    resetPresetPanelTracking();
    void hideReplacementPresetPanel().catch((err: unknown) =>
      console.error('关闭替换目标面板失败:', formatCommandError(err)),
    );
  }

  /** 操作条窗口只有一行高，提示直接盖在按钮上，放到外面会被窗口裁掉。 */
  function showNotice(message: string) {
    if (noticeTimeoutRef.current !== null) window.clearTimeout(noticeTimeoutRef.current);
    setNotice(message);
    noticeTimeoutRef.current = window.setTimeout(() => {
      noticeTimeoutRef.current = null;
      setNotice(null);
    }, TOOLBAR_NOTICE_MS);
  }

  async function handleReplace() {
    if (isReplacing) return;
    suppressPresetUntilPointerLeaveRef.current = true;
    setIsReplacing(true);
    const requestId = `replace-${crypto.randomUUID()}`;
    let selection: PanelContext['selection'] | null = null;
    let translatedText = '';

    try {
      await closeReplacementPresetPanel();
      const context = await getLatestPanelContext();
      if (!context?.selection?.text) {
        showNotice('选区已失效，请重新选择');
        return;
      }

      selection = context.selection;
      const config = await getRuntimePreferences();
      const targetLanguage = outputTargetLanguage(config, 'replacement');
      const result = await collectAiStream({
        requestId,
        action: 'translateOnly',
        text: selection.text,
        ...(targetLanguage ? { targetLanguage } : {}),
      });
      translatedText = result;
      await replaceSelectedText(translatedText, selection.id);
    } catch (err) {
      const message = formatCommandError(err);
      console.error('替换失败:', message);
      if (!selection) {
        showNotice(message);
        return;
      }
      // 此时操作条可能已经隐藏，改用浮窗提示；已生成的译文一并给出，方便手动复制。
      await presentTranslateResult(selection, requestId);
      await emit('translate_result_done', { requestId, translatedText, error: `未能自动替换：${message}` });
    } finally {
      setIsReplacing(false);
    }
  }

  function presentTranslateResult(selection: PanelContext['selection'], requestId: string) {
    return showTranslateResult(
      selectionAnchorPoint(selection),
      selection.text,
      '',
      selectionPlacementRects(selection),
      requestId,
    );
  }

  async function handleTranslate() {
    suppressPresetUntilPointerLeaveRef.current = true;
    const requestId = `translate-${crypto.randomUUID()}`;
    const controller = new AbortController();
    let presented = false;

    setIsTranslating(true);
    try {
      await closeReplacementPresetPanel();
      const context = await getLatestPanelContext();
      if (!context?.selection?.text) {
        showNotice('选区已失效，请重新选择');
        return;
      }

      const { selection } = context;
      const selectionKey = selection.id ?? selection.text;
      // 重复点击同一选区不重来；换了选区就放弃上一条，直接翻译新的。
      if (activeTranslationRef.current?.selectionKey === selectionKey) return;
      activeTranslationRef.current?.controller.abort();
      activeTranslationRef.current = { selectionKey, controller };

      await presentTranslateResult(selection, requestId);
      presented = true;

      const config = await getRuntimePreferences();
      const targetLanguage = outputTargetLanguage(config, 'translation');
      const translatedText = await collectAiStream({
        requestId,
        action: 'translateOnly',
        text: selection.text,
        ...(targetLanguage ? { targetLanguage } : {}),
        signal: controller.signal,
        onDelta: (delta) => {
          void emit('translate_result_delta', { requestId, delta });
        },
      });
      // 只更新内容、不重新弹窗：用户可能已经拖动或关掉了浮窗。
      await emit('translate_result_done', { requestId, translatedText });
    } catch (err) {
      if (err instanceof RequestCancelledError) return;
      const message = formatCommandError(err);
      console.error('翻译失败:', message);
      if (presented) await emit('translate_result_done', { requestId, error: `翻译失败：${message}` });
      else showNotice(message);
    } finally {
      if (activeTranslationRef.current?.controller === controller) activeTranslationRef.current = null;
      if (activeTranslationRef.current === null) setIsTranslating(false);
    }
  }

  async function handleMore() {
    await closeReplacementPresetPanel();
    try {
      await openPanelFromFloatingButton();
    } catch (err) {
      showNotice(formatCommandError(err));
    }
  }

  function openTargetPresetPanel(kind: TargetPresetKind) {
    pendingPresetKindRef.current = null;
    const token = presetVisibilityTokenRef.current + 1;
    presetVisibilityTokenRef.current = token;
    isPresetPanelOpenRef.current = true;
    currentPresetKindRef.current = kind;

    void showReplacementPresetPanel(kind)
      .then(() => {
        if (presetVisibilityTokenRef.current === token) return;

        const desiredKind = currentPresetKindRef.current;
        if (!desiredKind) {
          return hideReplacementPresetPanel();
        }
        if (desiredKind !== kind) {
          return showReplacementPresetPanel(desiredKind);
        }
      })
      .catch((err: unknown) => console.error('打开输出目标面板失败:', formatCommandError(err)));
  }

  function handleTargetPresetMouseEnter(kind: TargetPresetKind) {
    if (isPresetPanelOpenRef.current) {
      clearPresetTimeout();
      if (currentPresetKindRef.current !== kind) {
        openTargetPresetPanel(kind);
      }
      return;
    }

    if (pendingPresetKindRef.current === kind) return;

    clearPresetTimeout();
    pendingPresetKindRef.current = kind;
    openPresetTimeoutRef.current = window.setTimeout(() => {
      openTargetPresetPanel(kind);
    }, 150);
  }

  function handleTargetPresetMouseLeave() {
    clearPresetTimeout();
  }

  function handleToolbarActionEnter(action: ToolbarAction) {
    setActiveToolbarAction(action);
    if (action === 'more') {
      closeTargetPresetPanelIfVisible();
      return;
    }
    if (suppressPresetUntilPointerLeaveRef.current) {
      clearPresetTimeout();
      return;
    }

    handleTargetPresetMouseEnter(action);
  }

  function handleToolbarActionLeave(action: ToolbarAction) {
    setActiveToolbarAction((currentAction) => (currentAction === action ? null : currentAction));
    if (action !== 'more') {
      handleTargetPresetMouseLeave();
    }
  }

  function toolbarActionFromValue(value: string | undefined): ToolbarAction | null {
    return value === 'replacement' || value === 'translation' || value === 'more' ? value : null;
  }

  function toolbarActionFromElement(element: Element | null): ToolbarAction | null {
    const actionButton = element?.closest<HTMLElement>('[data-toolbar-action]');
    return toolbarActionFromValue(actionButton?.dataset.toolbarAction);
  }

  function toolbarActionFromPoint(x: number, y: number, scope: ParentNode = document): ToolbarAction | null {
    const elementAction = scope === document ? toolbarActionFromElement(document.elementFromPoint?.(x, y) ?? null) : null;
    if (elementAction) return elementAction;

    const buttons = Array.from(scope.querySelectorAll<HTMLElement>('[data-toolbar-action]'));
    for (const button of buttons) {
      const rect = button.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
        return toolbarActionFromValue(button.dataset.toolbarAction);
      }
    }

    return null;
  }

  function toolbarActionFromPointer(event: MouseEvent<HTMLElement>): ToolbarAction | null {
    return toolbarActionFromElement(event.target as Element | null) ?? toolbarActionFromPoint(event.clientX, event.clientY, event.currentTarget);
  }

  function miniActionButtonClass(modifier: string, action: ToolbarAction) {
    return `mini-action-button ${modifier}${activeToolbarAction === action ? ' is-pointer-active' : ''}`;
  }

  function handleToolbarPointerOver(event: MouseEvent<HTMLElement>) {
    const action = toolbarActionFromPointer(event);

    if (action) {
      handleToolbarActionEnter(action);
      return;
    }

    setActiveToolbarAction(null);
    const target = event.target as Element | null;
    if (target?.closest('[data-close-target-preset]')) {
      closeTargetPresetPanelIfVisible();
    }
  }

  function handleToolbarPointerLeave() {
    suppressPresetUntilPointerLeaveRef.current = false;
    setActiveToolbarAction(null);
    handleTargetPresetMouseLeave();
  }

  useWindowEvents(
    {
      target_preset_panel_hidden: () => {
        resetPresetPanelTracking();
        setActiveToolbarAction(null);
      },
      // 译文浮窗被用户关掉后不必再生成。
      translate_result_hidden: () => activeTranslationRef.current?.controller.abort(),
      floating_button_pointer_position: ({ x, y, width, height }: FloatingButtonPointerPosition) => {
        const cssX = width && width > 0 ? (x * window.innerWidth) / width : x;
        const cssY = height && height > 0 ? (y * window.innerHeight) / height : y;
        const action = toolbarActionFromPoint(cssX, cssY);
        if (action) handleToolbarActionEnter(action);
      },
    },
    (err) => console.error('监听迷你条事件失败:', formatCommandError(err)),
  );

  useEffect(
    () => () => {
      clearPresetTimeout();
      if (noticeTimeoutRef.current !== null) window.clearTimeout(noticeTimeoutRef.current);
    },
    [],
  );

  return (
    <div className="mini-action-bar-window">
      <div
        className="mini-action-bar"
        role="toolbar"
        aria-label="文本操作"
        onMouseOver={handleToolbarPointerOver}
        onMouseMove={handleToolbarPointerOver}
        onMouseLeave={handleToolbarPointerLeave}
      >
        <button
          className={miniActionButtonClass('mini-action-button--replace', 'replacement')}
          type="button"
          data-toolbar-action="replacement"
          data-target-preset-kind="replacement"
          onMouseEnter={() => handleToolbarActionEnter('replacement')}
          onMouseMove={() => handleToolbarActionEnter('replacement')}
          onMouseLeave={() => handleToolbarActionLeave('replacement')}
          onFocus={() => handleToolbarActionEnter('replacement')}
          onBlur={() => handleToolbarActionLeave('replacement')}
          onClick={() => void handleReplace()}
          disabled={isReplacing}
          aria-label="翻译并替换文本"
        >
          <span className="mini-action-label">{isReplacing ? '替换中…' : '替换'}</span>
        </button>
        <button
          className={miniActionButtonClass('mini-action-button--translate', 'translation')}
          type="button"
          data-toolbar-action="translation"
          data-target-preset-kind="translation"
          onMouseEnter={() => handleToolbarActionEnter('translation')}
          onMouseMove={() => handleToolbarActionEnter('translation')}
          onMouseLeave={() => handleToolbarActionLeave('translation')}
          onFocus={() => handleToolbarActionEnter('translation')}
          onBlur={() => handleToolbarActionLeave('translation')}
          onClick={() => void handleTranslate()}
          aria-busy={isTranslating}
          aria-label="翻译文本"
        >
          <span className="mini-action-label">{isTranslating ? '翻译中…' : '翻译'}</span>
        </button>
        <button
          className={miniActionButtonClass('mini-action-button--more', 'more')}
          type="button"
          data-toolbar-action="more"
          data-close-target-preset="true"
          onMouseEnter={() => handleToolbarActionEnter('more')}
          onMouseMove={() => handleToolbarActionEnter('more')}
          onMouseLeave={() => handleToolbarActionLeave('more')}
          onFocus={() => handleToolbarActionEnter('more')}
          onBlur={() => handleToolbarActionLeave('more')}
          onPointerDown={closeTargetPresetPanelIfVisible}
          onClick={() => void handleMore()}
          aria-label="更多操作"
        >
          <span className="mini-action-label">更多</span>
        </button>
        {notice && (
          <div className="mini-action-notice" role="alert" title={notice}>
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
