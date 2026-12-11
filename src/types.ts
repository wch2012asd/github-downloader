// 前端数据模型：UI 词汇对齐设计稿（design-ref-v3/types/download.ts），
// 后端（Rust TaskRecord/IPC 事件）经 store 的映射函数转换为本类型。

// 注意：后端 TaskKind/TaskStatus 以 `#[serde(rename_all = "lowercase")]` 序列化，
// 字符串必须全部小写。曾因后端默认 PascalCase（"Bt"/"Completed"）导致
// kind === 'bt' 判断恒为假、状态全部落回 waiting，排查过一次才定位到。
export type TaskStatus =
  | 'downloading'
  | 'paused'
  | 'completed'
  | 'error'
  | 'waiting'
  | 'cancelled';

export type TaskCategory = 'video' | 'archive' | 'software' | 'document' | 'torrent';

export interface TaskSegment {
  id: number;
  startByte: number;
  endByte: number;
  downloadedBytes: number;
  speed: number; // bytes/s
  latencyMs: number;
  status: 'active' | 'completed' | 'idle' | 'stalled';
  workerIp?: string;
}

export interface PeerInfo {
  id: string;
  ip: string;
  client: string;
  downloadSpeed: number;
  uploadSpeed: number;
  progress: number;
  country: string;
}

export interface MirrorSource {
  id: string;
  name: string;
  url: string;
  latencyMs: number;
  speed: number;
  status: 'active' | 'standby' | 'error';
  isFastest?: boolean;
}

export interface DownloadTask {
  id: string;
  name: string;
  url: string;
  category: TaskCategory;
  status: TaskStatus;
  totalSize: number;
  downloadedSize: number;
  speed: number; // bytes/s
  uploadSpeed?: number;
  threads: number;
  segments: TaskSegment[];
  /** 各分段的真实已下字节（后端从 .part 文件读取；用于分块矩阵） */
  segmentBytes?: number[];
  createdAt: number;
  completedAt?: number;
  savePath: string;
  isTorrent?: boolean;
  errorMessage?: string;
  supportsRange?: boolean;
  priority?: 'low' | 'normal' | 'high';
  bandwidthLimitKb?: number; // 0 = 不限
  limitBps?: number; // 任务级限速（B/s）
  kind: 'http' | 'bt';
  useClash?: boolean; // 经 Clash 本地代理下载（HTTP 任务）
  /** BT 诊断信息（仅 kind==='bt' 时由 BtProgress 事件填充） */
  bt?: {
    peersLive: number;
    peersConnecting: number;
    peersQueued: number;
    peersSeen: number;
    peersSeeders: number;
    peersDead: number;
    uploaded: number;
    etaSecs: number | null;
    dhtNodes: number;
    engineError: string | null;
  };
}

export type ViewFilter = 'all' | 'downloading' | 'completed' | 'paused';

export interface AppSettings {
  maxConcurrent: number;
  defaultSavePath: string;
  defaultThreads: number;
  globalDownloadLimit: number; // KB/s，0 = 不限
  globalUploadLimit: number; // KB/s
  soundEnabled: boolean;
  /** 下载完成后自动打开所在文件夹 */
  autoOpen: boolean;
  theme: 'dark' | 'light';
  dhtEnabled: boolean;
  btPort: number;
  /** 追加到 BT 任务的公共 tracker（换行分隔；空 = 不追加） */
  btTrackers: string;
  proxyPort: number; // Clash 本地代理端口
  browserTakeoverEnabled: boolean;
  browserTakeoverPort: number;
  browserTakeoverToken: string;
  /** GitHub 加速通道 id：clash / ghproxy / kkgithub / moeyy / direct */
  engine: string;
  ghproxyPrefix: string;
  kkgithubHost: string;
  /** 按扩展名自动分类到各自目录 */
  classifyEnabled: boolean;
  /** 启用悬浮小控件（最小化到托盘时显示） */
  miniWidgetEnabled: boolean;
  /** 悬浮控件仅在存在下载任务时显示，空闲自动隐藏 */
  miniWidgetActiveOnly: boolean;
  /** 各分类的保存目录（空 = 使用默认下载目录）；键与后端 classify 规则 id 一致 */
  categoryDirs: { archive: string; app: string; video: string; doc: string };
  turtleMode: boolean;
}

export interface EngineLog {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  taskId?: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface NewTaskPayload {
  name: string;
  url: string;
  totalSize?: number;
  threads?: number;
  savePath?: string;
  category?: TaskCategory;
  isTorrent?: boolean;
  autoStart?: boolean;
  useClash?: boolean;
  limitBps?: number;
  /** 镜像源 URL 列表（与主链接聚合下载同一文件） */
  mirrors?: string[];
}
