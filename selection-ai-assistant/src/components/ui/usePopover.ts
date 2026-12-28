import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

const POPOVER_MAX_HEIGHT = 240;
const POPOVER_GAP = 6;

/**
 * 弹出列表的公共行为：点击外部关闭、窗口失焦关闭，下方空间不足时改为向上展开。
 */
export function usePopover(open: boolean, anchorRef: RefObject<HTMLElement | null>, onClose: () => void) {
  const [opensUpward, setOpensUpward] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    if (!open || !anchorRef.current) return;
    const rect = anchorRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - POPOVER_GAP;
    const spaceAbove = rect.top - POPOVER_GAP;
    setOpensUpward(spaceBelow < POPOVER_MAX_HEIGHT && spaceAbove > spaceBelow);
  }, [anchorRef, open]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      if (!anchorRef.current?.contains(event.target as Node)) onCloseRef.current();
    }
    function handleBlur() {
      onCloseRef.current();
    }

    // 用捕获阶段监听：部分容器会阻止 pointerdown 冒泡。
    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, [anchorRef, open]);

  return opensUpward;
}
