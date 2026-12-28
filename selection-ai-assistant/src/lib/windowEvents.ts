import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef } from 'react';
import { notifyWindowReady } from './windowReady';

// 事件负载的类型由各窗口的处理函数自己声明，这里只负责转发。
type EventHandlers = Record<string, (payload: any) => void>;

/**
 * 在窗口存活期间监听一组 Tauri 事件，全部注册完成后通知后端“可以发事件了”。
 *
 * 窗口现在是按需创建的：后端会等到就绪通知再推送内容，否则首个事件会在监听注册
 * 之前发出而丢失。处理函数始终取最近一次渲染的版本，不会读到过期的 state。
 */
export function useWindowEvents(handlers: EventHandlers, onError?: (err: unknown) => void) {
  const handlersRef = useRef(handlers);
  const onErrorRef = useRef(onError);
  handlersRef.current = handlers;
  onErrorRef.current = onError;

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const registrations = Object.keys(handlersRef.current).map((eventName) =>
      listen(eventName, (event) => {
        if (!disposed) handlersRef.current[eventName]?.(event.payload);
      })
        .then((unlisten) => {
          if (disposed) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch((err: unknown) => {
          if (!disposed) onErrorRef.current?.(err);
        }),
    );

    void Promise.all(registrations).then(() => {
      if (!disposed) void notifyWindowReady();
    });

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, []);
}
