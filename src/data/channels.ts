// GitHub 加速通道元数据（与后端 core/engines.rs 的 CHANNELS 一致，仅供界面展示）
export interface ChannelMeta {
  id: string;
  name: string;
  tag: string;
  description: string;
  latencyHint: string;
}

export const CHANNELS: ChannelMeta[] = [
  {
    id: 'clash',
    name: 'Clash 本地代理',
    tag: '推荐',
    description: '通过本地 Clash / 客户端梯子转发流量',
    latencyHint: '约 45ms',
  },
  {
    id: 'ghproxy',
    name: 'GHProxy 镜像',
    tag: '免客户端',
    description: '国内高速分发 CDN 节点',
    latencyHint: '约 68ms',
  },
  {
    id: 'kkgithub',
    name: 'KKGitHub 节点',
    tag: '极速',
    description: '全球负载均衡高速反代',
    latencyHint: '约 72ms',
  },
  {
    id: 'moeyy',
    name: 'Moeyy 加速源',
    tag: '新增',
    description: 'Moeyy 公共加速节点',
    latencyHint: '约 88ms',
  },
  {
    id: 'direct',
    name: '官方直连',
    tag: '原始',
    description: '不经由加速节点，直接连接 GitHub 官方',
    latencyHint: '可能受限',
  },
];
