// Tauri IPC 桥接层：Tauri 真实模式走 Commands/Channel；纯浏览器 dev 模式优雅回退（由 store 决定）
import type { BackendTask } from './backend-types';

export const isTauri = '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export interface BackendEvent {
  Log?: [string, string]; // [Level, message]
  Progress?: { downloaded: number; total: number; speed_bps: number; pct: number };
  BtProgress?: {
    downloaded: number;
    total: number;
    down_bps: number;
    up_bps: number;
    pct: number;
    dht_nodes: number;
  };
  /** 后端状态串：queued/downloading/paused/completed/failed/cancelled */
  Status?: string;
  Finished?: { ok: boolean; reason: string };
}

export const api = {
  listTasks(): Promise<BackendTask[]> {
    return invoke('list_tasks');
  },
  createHttpTask(payload: {
    urls: string[];
    name: string;
    saveDir: string;
    segments?: number;
    limitBps?: number;
    useClash?: boolean;
  }): Promise<string> {
    // Tauri v2 命令参数要求 JS 侧驼峰命名（saveDir → Rust 的 save_dir）
    return invoke('create_http_task', payload);
  },
  createBtTask(payload: { source: string; saveDir: string }): Promise<string> {
    return invoke('create_bt_task', payload);
  },
  /** 编辑任务（HTTP）：名称/目录/线程数/Clash 通道/单任务限速；运行中会自动续传 */
  updateTask(payload: {
    id: string;
    name: string;
    saveDir: string;
    segments?: number;
    useClash: boolean;
    /** 单任务限速 B/s，0 = 不限（未传 = 不修改该字段） */
    limitBps?: number;
  }): Promise<void> {
    return invoke('update_task', payload);
  },
  /** 新建任务前探测资源元数据（预估大小 + 服务端建议文件名）；不可达返回 null */
  probeUrl(url: string, useClash?: boolean): Promise<{ total: number | null; filename: string | null } | null> {
    return invoke('probe_url', { url, useClash });
  },
  /** 日志批量落盘（行格式：时间戳\t级别\t消息） */
  appendLogLines(lines: string[]): Promise<void> {
    return invoke('append_log_lines', { lines });
  },
  /** 读回日志尾部（旧→新） */
  readLogTail(maxLines?: number): Promise<string[]> {
    return invoke('read_log_tail', { maxLines });
  },
  /** 导出文本到用户选择的路径 */
  saveTextFile(path: string, content: string): Promise<void> {
    return invoke('save_text_file', { path, content });
  },
  /** 重新下载：清断点从零开始（保留任务 id 与已完成的最终文件） */
  restartTask(id: string): Promise<void> {
    return invoke('restart_task', { id });
  },
  pause(id: string): Promise<void> {
    return invoke('pause_task', { id });
  },
  resume(id: string): Promise<void> {
    return invoke('resume_task', { id });
  },
  cancel(id: string): Promise<void> {
    return invoke('cancel_task', { id });
  },
  remove(id: string, deleteFiles?: boolean): Promise<void> {
    return invoke('remove_task', { id, deleteFiles: deleteFiles ?? false });
  },
  openDir(id: string): Promise<void> {
    return invoke('open_task_dir', { id });
  },
  openFile(id: string): Promise<void> {
    return invoke('open_task_file', { id });
  },
  /** 已完成任务的落地文件是否还在；返回已缺失的任务 id */
  checkMissingFiles(): Promise<string[]> {
    return invoke('check_missing_files');
  },
  /** 窗口获得/失去焦点（用于回到前台时重查文件是否还在） */
  async onWindowFocus(handler: (focused: boolean) => void): Promise<() => void> {
    const win = await api.getWindow();
    if (!win) return () => {};
    return win.onFocusChanged(({ payload }) => handler(payload));
  },
  async getSettings(): Promise<Record<string, string>> {
    return invoke('get_settings');
  },
  setSetting(key: string, value: string): Promise<void> {
    return invoke('set_setting', { key, value });
  },
  importV2Config(path: string): Promise<number> {
    return invoke('import_v2_config', { path });
  },
  /** 自动检测 Clash 端口（注册表 + 常见端口扫描）；未找到返回 null */
  detectClashPort(): Promise<number | null> {
    return invoke('detect_clash_port');
  },
  /** 实测 Clash 链路；tcp_open=true + ok=false = 端口通但经代理的请求失败（节点波动） */
  testClashProxy(port: number): Promise<{ ok: boolean; latency_ms: number | null; tcp_open: boolean }> {
    return invoke('test_clash_proxy', { port });
  },
  /** 并发测量全部 GitHub 加速通道；latency_ms 为 null 表示通道不可用 */
  measureChannels(): Promise<{ id: string; latency_ms: number | null }[]> {
    return invoke('measure_channels');
  },
  /** 设置同时下载任务数上限（≥1），运行时生效并返回生效值 */
  setMaxParallel(value: number): Promise<number> {
    return invoke('set_max_parallel', { value });
  },
  /** 全局下载限速（B/s，0 = 不限）：对所有在传任务立即生效（HTTP 共享限速器 + BT 会话） */
  setGlobalDownloadLimit(bps: number): Promise<void> {
    return invoke('set_global_download_limit', { bps });
  },
  /** BT 上传限速（B/s，0 = 不限），会话已创建则即时生效 */
  setBtUploadLimit(bps: number): Promise<void> {
    return invoke('set_bt_upload_limit', { bps });
  },
  /** 订阅引擎事件流；返回取消订阅函数 */
  async subscribeEvents(
    handler: (taskId: string, ev: BackendEvent) => void,
  ): Promise<() => void> {
    const { Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<[string, BackendEvent]>();
    channel.onmessage = (msg) => handler(msg[0], msg[1]);
    await invoke('subscribe_events', { onEvent: channel });
    return () => {
      // Channel 无显式关闭 API；前端侧忽略后续消息即可
      channel.onmessage = () => {};
    };
  },
  getWindow() {
    if (!isTauri) return null;
    // 动态导入，浏览器模式下不触发
    return import('@tauri-apps/api/window').then((m) => m.getCurrentWindow());
  },
};
