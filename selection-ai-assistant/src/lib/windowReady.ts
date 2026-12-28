import { invoke } from '@tauri-apps/api/core';

/** 告诉后端当前窗口的事件监听已就绪；失败时后端会等到超时后照常继续。 */
export async function notifyWindowReady(): Promise<void> {
  try {
    await invoke('window_ready');
  } catch (err) {
    console.error('通知窗口就绪失败:', err);
  }
}
