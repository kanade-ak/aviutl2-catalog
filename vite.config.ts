import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function localPathFromUrl(relativePath: string): string {
  return decodeURIComponent(new URL(relativePath, import.meta.url).pathname).replace(/^\/([A-Za-z]:\/)/, '$1');
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': localPathFromUrl('./src'),
    },
  },
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: {
        main: localPathFromUrl('./index.html'),
        iconPicker: localPathFromUrl('./icon-picker.html'),
        zoneOverlay: localPathFromUrl('./zone-overlay.html'),
      },
    },
  },
  server: {
    port: 5173,
  },
  optimizeDeps: {
    // 開発環境では重い Tauri プラグインの事前バンドルを避ける（遅延ロードされる）
    exclude: [
      '@tauri-apps/plugin-dialog',
      '@tauri-apps/plugin-fs',
      '@tauri-apps/plugin-http',
      '@tauri-apps/plugin-shell',
    ],
  },
});
