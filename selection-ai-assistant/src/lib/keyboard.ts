import { useEffect, useRef } from 'react';

type ComposableKeyEvent = { isComposing?: boolean; keyCode: number };

/** 输入法组字期间的按键（确认候选词、取消组字）不应触发界面动作。 */
export function isImeKeyEvent(event: ComposableKeyEvent) {
  return event.isComposing === true || event.keyCode === 229;
}

/** 按 Esc 关闭当前窗口。弹出层自己处理 Esc 时会阻止冒泡，不会走到这里。 */
export function useEscapeKey(onEscape: () => void) {
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || isImeKeyEvent(event)) return;
      event.preventDefault();
      handlerRef.current();
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
