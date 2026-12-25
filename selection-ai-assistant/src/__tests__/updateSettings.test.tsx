import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSettings } from '../components/UpdateSettings';
import viteConfig from '../../vite.config.ts?raw';

const { checkMock } = vi.hoisted(() => ({ checkMock: vi.fn() }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: checkMock }));

function makeUpdate() {
  return {
    version: '0.3.4',
    body: 'Release notes <img src=x onerror=alert(1)>',
    close: vi.fn().mockResolvedValue(undefined),
    downloadAndInstall: vi.fn().mockResolvedValue(undefined),
  };
}

describe('UpdateSettings', () => {
  beforeEach(() => { checkMock.mockReset(); });

  it('never checks or installs automatically and shows when up to date', async () => {
    checkMock.mockResolvedValue(null);
    render(<UpdateSettings platform="windows" />);
    expect(checkMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(await screen.findByRole('status')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('当前已是最新版本'));
    expect(checkMock).toHaveBeenCalledWith({ timeout: 15000 });
  });

  it('requires explicit install, shows progress and releases the resource', async () => {
    const update = makeUpdate();
    let finish!: () => void;
    update.downloadAndInstall.mockImplementation((progress) => {
      progress({ event: 'Started', data: { contentLength: 100 } });
      progress({ event: 'Progress', data: { chunkLength: 50 } });
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    checkMock.mockResolvedValue(update);
    const { container } = render(<UpdateSettings platform="windows" />);
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    const install = await screen.findByRole('button', { name: '下载并安装' });
    expect(screen.getByText(/Release notes/)).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    fireEvent.click(install);
    expect(screen.getByRole('status')).toHaveTextContent('50%');
    expect(install).toBeDisabled();
    fireEvent.click(install);
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await waitFor(() => expect(update.close).toHaveBeenCalledTimes(1));
  });

  it('offers retries after a failed verification or installation', async () => {
    const update = makeUpdate();
    update.downloadAndInstall.mockRejectedValue(new Error('invalid signature'));
    checkMock.mockResolvedValue(update);
    render(<UpdateSettings platform="windows" />);
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    fireEvent.click(await screen.findByRole('button', { name: '下载并安装' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('更新未完成');
    await waitFor(() => expect(screen.getByRole('button', { name: '检查更新' })).toBeEnabled());
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it('releases an unused update on unmount', async () => {
    const update = makeUpdate();
    checkMock.mockResolvedValue(update);
    const { unmount } = render(<UpdateSettings platform="windows" />);
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    await screen.findByRole('button', { name: '下载并安装' });
    unmount();
    expect(update.close).toHaveBeenCalledTimes(1);
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
  });

  it('reports check failures and excludes unsupported platforms', async () => {
    checkMock.mockRejectedValue(new Error('network'));
    const { rerender } = render(<UpdateSettings platform="linux" />);
    expect(screen.queryByRole('button', { name: '检查更新' })).not.toBeInTheDocument();
    rerender(<UpdateSettings platform="windows" />);
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('检查更新失败');
    await waitFor(() => expect(screen.getByRole('button', { name: '检查更新' })).toBeEnabled());
  });
});

it('only exposes non-secret Tauri metadata to Vite', () => {
  const config = viteConfig;
  expect(config).toContain("envPrefix: ['VITE_', 'TAURI_ENV_']");
  expect(config).not.toContain("'TAURI_'");
});
