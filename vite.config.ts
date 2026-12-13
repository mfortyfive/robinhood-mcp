import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The React GUI lives in gui/. `npm run gui` builds it to gui/dist, which src/server.ts serves.
// `npm run gui:dev` runs Vite on :5173 with hot reload, proxying /api to the server on :8787.
export default defineConfig({
  root: "gui",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:8787", changeOrigin: true } },
  },
});
