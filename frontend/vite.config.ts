import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function loadLocalAuthor(): string {
  const envVal = (process.env.FEIO_APP_AUTHOR || '').trim();
  if (envVal) return envVal;
  try {
    const cfgPath = path.resolve(__dirname, '../branding.local.json');
    if (fs.existsSync(cfgPath)) {
      const data = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      return String(data?.author || '').trim();
    }
  } catch {
    // 忽略本地配置读取异常
  }
  return '';
}

const localAuthor = loadLocalAuthor();

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_AUTHOR__: JSON.stringify(localAuthor),
  },
  clearScreen: false,
  server: { port: 1425, strictPort: true, host: '127.0.0.1' },
});
