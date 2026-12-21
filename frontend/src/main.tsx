import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { coreApi } from './api/client';
import './index.css';

// 全局界面错误自动记录到本地日志（仅写本机，不上传），便于导出诊断包定位问题
window.addEventListener('error', (e) => {
  coreApi.clientLog('error', `界面异常：${e.message}`, {
    source: e.filename,
    line: e.lineno,
    col: e.colno,
    stack: e.error?.stack?.slice(0, 2000),
  });
});
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason as { message?: string; stack?: string } | string | undefined;
  const msg = typeof r === 'string' ? r : r?.message || String(r);
  coreApi.clientLog('warning', `未处理的异步错误：${msg}`, {
    stack: typeof r === 'object' ? r?.stack?.slice(0, 2000) : undefined,
  });
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
