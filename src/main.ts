import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import MiniWidget from './MiniWidget.vue';
import './style.css';

// 同一个入口承载两个窗口：mini=1 时挂载悬浮控件（由 Rust 侧显示/隐藏）
const isMini = new URLSearchParams(location.search).get('mini') === '1';

createApp(isMini ? MiniWidget : App)
  .use(createPinia())
  .mount('#app');