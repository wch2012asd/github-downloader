<script setup lang="ts">
// 悬浮小控件（托盘态）：
//  收起 = 一张小卡片（总进度 + 状态 + 任务数）
//  展开 = 卡片下方弹出任务面板（逐条进度/播放暂停，底部新建任务与批量操作）
// 窗口尺寸随展开状态变化（Rust 侧 mini_set_expanded）。
// 不共用主窗口的 Pinia store（另一个 WebView 实例），自行轮询 list_tasks。
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ArrowDown, ArrowUp, Gauge, Pause, Play, Plus, X } from 'lucide-vue-next';
import { api, isTauri } from './lib/bridge';

const POLL_MS = 1000;
const ARC = 2 * Math.PI * 30; // 环形进度周长（r=30，圆盘直径 64）
const DRAG_THRESHOLD = 4;

interface Row {
  id: string;
  name: string;
  status: string;
  received: number;
  total: number;
}

const rows = ref<Row[]>([]);
const percent = ref(0);
const speed = ref(0);
const upSpeed = ref(0);
const expanded = ref(false);
// 面板展开方向：贴右边时向左展开、贴底边时向上展开（由 Rust 按屏幕剩余空间决定）
const anchorH = ref<'start' | 'end'>('start');
// 贴边时圆盘要贴向可见的那一侧（窗口比圆盘宽，系统最小宽度所致）
const snapSide = ref<'' | 'left' | 'right'>('');
const anchorV = ref<'down' | 'up'>('down');

let prevBytes = 0;
let prevUp = 0;
let prevAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let downAt: { x: number; y: number } | null = null;

const activeRows = computed(() => rows.value.filter((r) => r.status === 'downloading'));
// 面板优先展示进行中的任务，其次按原顺序
const order = { downloading: 0, queued: 1, paused: 2, failed: 3, cancelled: 4, completed: 5 } as Record<string, number>;
const visibleRows = computed(() => [...rows.value].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9)));

const allPaused = computed(() => activeRows.value.length === 0);

async function tick() {
  if (!isTauri) return;
  try {
    const list = await api.listTasks();
    rows.value = list.map((t) => ({
      id: t.id,
      name: t.name,
      status: t.status,
      received: t.received_bytes,
      total: t.total_bytes ?? 0,
    }));
    const active = rows.value.filter((r) => r.status === 'downloading');
    const bytes = active.reduce((n, r) => n + r.received, 0);
    const total = active.reduce((n, r) => n + r.total, 0);
    percent.value = total > 0 ? Math.min(100, Math.floor((bytes / total) * 100)) : 0;

    // 上传速率没有逐任务字段，按 BT 任务的 up 汇总（没有就显示 0）
    const up = 0;
    const now = performance.now();
    if (prevAt > 0) {
      const dt = (now - prevAt) / 1000;
      if (bytes >= prevBytes) speed.value = (bytes - prevBytes) / dt;
      if (up >= prevUp) upSpeed.value = (up - prevUp) / dt;
    }
    prevBytes = bytes;
    prevUp = up;
    prevAt = now;
  } catch {
    // 控件不该因为一次查询失败就报错
  }
}

/** 圆形里空间小：速度拆成数值与单位两行 */
function splitSpeed(bps: number): { value: string; unit: string } {
  if (!Number.isFinite(bps) || bps <= 0) return { value: '0', unit: 'KB/s' };
  if (bps < 1024 ** 2) return { value: (bps / 1024).toFixed(1), unit: 'KB/s' };
  if (bps < 1024 ** 3) return { value: (bps / 1024 ** 2).toFixed(1), unit: 'MB/s' };
  return { value: (bps / 1024 ** 3).toFixed(1), unit: 'GB/s' };
}

function fmt(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 KB/s';
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 ** 2) return `${(bps / 1024).toFixed(1)} KB/s`;
  if (bps < 1024 ** 3) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  return `${(bps / 1024 ** 3).toFixed(1)} GB/s`;
}

function fmtBytes(n: number): string {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

function rowPercent(r: Row): number {
  return r.total > 0 ? Math.min(100, Math.floor((r.received / r.total) * 100)) : 0;
}

const cardTitle = computed(() => {
  if (activeRows.value.length > 0) return fmt(speed.value);
  if (rows.value.some((r) => r.status === 'paused')) return '暂停';
  return '空闲';
});

async function toggleExpand() {
  expanded.value = !expanded.value;
  if (!isTauri) return;
  const a = await api.miniSetExpanded(expanded.value);
  if (expanded.value && a) {
    anchorH.value = a.h;
    anchorV.value = a.v;
  }
}

async function toggleRow(r: Row) {
  if (!isTauri) return;
  if (r.status === 'downloading') await api.pause(r.id);
  else await api.resume(r.id);
  void tick();
}

async function pauseAll() {
  if (!isTauri) return;
  for (const r of activeRows.value) await api.pause(r.id);
  void tick();
}

async function resumeAll() {
  if (!isTauri) return;
  for (const r of rows.value.filter((x) => x.status === 'paused')) await api.resume(r.id);
  void tick();
}

// 按住拖动：位移超过阈值才启动拖动，否则算点击（用于展开/收起）
function onMouseDown(e: MouseEvent) {
  if (e.button !== 0) return;
  downAt = { x: e.screenX, y: e.screenY };
  // 开始拖动时解除吸附抑制，松手停稳后 Rust 会重新判定是否贴边
  void api.miniDragStarted();
}

function onMouseMove(e: MouseEvent) {
  if (!downAt) return;
  if (Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) > DRAG_THRESHOLD) {
    downAt = null;
    void api.startDragging();
  }
}

function onMouseUp() {
  downAt = null;
}

onMounted(async () => {
  void tick();
  timer = setInterval(tick, POLL_MS);
  if (isTauri) {
    const { listen } = await import('@tauri-apps/api/event');
    void listen<string>('mini:snapped', (e) => {
      snapSide.value = (e.payload as '' | 'left' | 'right') ?? '';
    });
  }
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div
    class="flex h-screen w-screen overflow-hidden p-1"
    :class="[
      anchorV === 'up' ? 'flex-col-reverse' : 'flex-col',
      snapSide === 'right' || (!snapSide && anchorH === 'end') ? 'items-end' : 'items-start',
    ]"
    @mouseenter="api.miniUnsnap()"
  >
    <!-- 收起态圆盘：无阴影/无模糊，避免窗口边缘把阴影裁成方块 -->
    <div
      class="relative h-16 w-16 cursor-pointer select-none rounded-full bg-white dark:bg-slate-900"
      :title="expanded ? '收起任务面板' : `${rows.length} 项任务 · 单击展开 · 右键更多`"
      @click="toggleExpand"
      @contextmenu.prevent="api.showMiniMenu()"
      @mousedown="onMouseDown"
      @mousemove="onMouseMove"
      @mouseup="onMouseUp"
    >
      <svg viewBox="0 0 64 64" class="pointer-events-none absolute inset-0 h-full w-full -rotate-90">
        <circle cx="32" cy="32" r="30" fill="none" stroke-width="2" class="stroke-slate-200 dark:stroke-slate-700" />
        <circle
          cx="32"
          cy="32"
          r="30"
          fill="none"
          stroke-width="2.4"
          stroke-linecap="round"
          class="stroke-blue-500 transition-[stroke-dashoffset] duration-500"
          :stroke-dasharray="ARC"
          :stroke-dashoffset="ARC * (1 - percent / 100)"
        />
      </svg>

      <div class="relative flex h-full flex-col items-center justify-center leading-none">
        <span class="flex items-center gap-0.5 font-mono text-[8px] font-semibold text-slate-500 dark:text-slate-400">
          <Pause v-if="activeRows.length === 0" class="h-2 w-2" />
          <ArrowDown v-else class="h-2 w-2 text-blue-500" />{{ percent }}%
        </span>
        <span class="mt-[3px] max-w-[54px] truncate text-center font-mono text-[11px] font-bold text-slate-800 dark:text-slate-100">
          {{ activeRows.length > 0 ? splitSpeed(speed).value : cardTitle }}
        </span>
        <span class="mt-[2px] font-mono text-[8px] text-slate-400">
          {{ activeRows.length > 0 ? splitSpeed(speed).unit : `${rows.length} 项` }}
        </span>
      </div>
    </div>

    <!-- 展开面板 -->
    <div
      v-if="expanded"
      class="w-[396px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
    >
      <div class="flex items-center justify-between border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <div class="flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
          <ArrowDown class="h-3 w-3 text-blue-500" /><span class="font-semibold text-slate-700 dark:text-slate-200">{{ fmt(speed) }}</span>
          <ArrowUp class="ml-2 h-3 w-3 text-slate-400" /><span>{{ fmt(upSpeed) }}</span>
        </div>
        <div class="flex items-center gap-1">
          <button
            class="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            title="打开主界面"
            @click="api.miniOpenMain()"
          >
            <Gauge class="h-3.5 w-3.5" />
          </button>
          <button
            class="cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            title="收起"
            @click="toggleExpand"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div class="max-h-[248px] overflow-y-auto">
        <div
          v-for="r in visibleRows"
          :key="r.id"
          class="border-b border-slate-50 px-3 py-2 last:border-0 dark:border-slate-800/60"
        >
          <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1 truncate text-[11px] font-medium text-slate-700 dark:text-slate-200" :title="r.name">
              {{ r.name }}
            </span>
            <button
              v-if="r.status !== 'completed' && r.status !== 'cancelled'"
              class="shrink-0 cursor-pointer rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800"
              :title="r.status === 'downloading' ? '暂停' : '继续'"
              @click="toggleRow(r)"
            >
              <Pause v-if="r.status === 'downloading'" class="h-3.5 w-3.5" />
              <Play v-else class="h-3.5 w-3.5" />
            </button>
          </div>
          <div class="mt-1 h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              class="h-full rounded-full"
              :class="r.status === 'downloading' ? 'bg-blue-500' : r.status === 'completed' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'"
              :style="{ width: `${rowPercent(r)}%` }"
            />
          </div>
          <div class="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
            <span>{{ fmtBytes(r.received) }}</span>
            <span v-if="r.status === 'downloading'" class="text-blue-500">{{ fmt(speed) }}</span>
            <span v-else>{{ r.status === 'paused' ? '已暂停' : r.status === 'completed' ? '已完成' : '等待中' }} {{ rowPercent(r) }}%</span>
          </div>
        </div>
        <div v-if="!rows.length" class="py-6 text-center text-[11px] text-slate-400">暂无任务</div>
      </div>

      <div class="flex items-center justify-between border-t border-slate-100 px-3 py-2 dark:border-slate-800">
        <button
          class="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
          @click="api.miniOpenNewTask()"
        >
          <Plus class="h-3 w-3" /> 新建任务
        </button>
        <div class="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <button v-if="!allPaused" class="cursor-pointer hover:text-slate-800 dark:hover:text-slate-200" @click="pauseAll">
            全部暂停
          </button>
          <button v-else class="cursor-pointer hover:text-slate-800 dark:hover:text-slate-200" @click="resumeAll">
            全部继续
          </button>
        </div>
      </div>
    </div>
  </div>
</template>