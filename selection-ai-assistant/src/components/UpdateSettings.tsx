import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';
import { useEffect, useRef, useState } from 'react';
import { version } from '../../package.json';
import type { PlatformId } from '../api/tauri';

async function release(update: Update | null) {
  if (update) await update.close().catch(() => {});
}

export function UpdateSettings({ platform }: { platform?: PlatformId }) {
  const active = useRef<Update | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const [candidate, setCandidate] = useState<{ version: string; body?: string } | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const update = active.current;
      active.current = null;
      void release(update);
    };
  }, []);

  async function checkForUpdate() {
    if (busy.current || platform !== 'windows') return;
    busy.current = true;
    setWorking(true);
    setCandidate(null);
    setError('');
    setStatus('正在检查更新…');
    const previous = active.current;
    active.current = null;
    await release(previous);
    try {
      const update = await check({ timeout: 15000 });
      if (!mounted.current) {
        await release(update);
        return;
      }
      active.current = update;
      setCandidate(update ? { version: update.version, body: update.body } : null);
      setStatus(update ? '发现新版本' : '当前已是最新版本。');
    } catch {
      if (mounted.current) {
        setStatus('');
        setError('检查更新失败，请检查网络连接后重试。');
      }
    } finally {
      busy.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  async function installUpdate() {
    const update = active.current;
    if (!update || busy.current || platform !== 'windows') return;
    busy.current = true;
    setWorking(true);
    setError('');
    setStatus('正在下载更新…');
    let received = 0;
    let total: number | undefined;
    function onProgress(event: DownloadEvent) {
      if (!mounted.current) return;
      if (event.event === 'Started') {
        total = event.data.contentLength;
        received = 0;
      } else if (event.event === 'Progress') {
        received += event.data.chunkLength;
        setStatus(total && total > 0
          ? `正在下载更新… ${Math.min(100, Math.floor(received / total * 100))}%`
          : `正在下载更新… ${(received / 1024 / 1024).toFixed(1)} MB`);
      } else {
        setStatus('下载完成，正在校验并安装…');
      }
    }
    try {
      await update.downloadAndInstall(onProgress, { timeout: 120000 });
      if (mounted.current) setStatus('安装程序已启动，请完成安装。');
    } catch {
      if (mounted.current) {
        setStatus('');
        setError('更新未完成（下载、签名校验或安装失败），请重新检查更新。');
      }
    } finally {
      if (active.current === update) {
        active.current = null;
        await release(update);
      }
      busy.current = false;
      if (mounted.current) {
        setCandidate(null);
        setWorking(false);
      }
    }
  }

  return (
    <section className="settings-section" aria-label="软件更新">
      <h2>软件更新</h2>
      <p>当前版本：v{version}</p>
      {platform === 'windows' ? (
        <>
          <p className="field-help">通过 GitHub Releases 检查已签名的稳定版本。安装可能关闭并重启应用；独立 EXE 用户建议手动替换文件。</p>
          <button type="button" className="btn" disabled={working} onClick={() => void checkForUpdate()}>
            检查更新
          </button>
          {candidate && (
            <div className="update-candidate">
              <p>新版本：v{candidate.version}</p>
              {candidate.body && <p className="update-release-notes">{candidate.body}</p>}
              <button type="button" className="btn btn--primary" disabled={working} onClick={() => void installUpdate()}>
                下载并安装
              </button>
            </div>
          )}
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
        </>
      ) : <p className="field-help">目前提供 Windows 安装版更新。</p>}
    </section>
  );
}
