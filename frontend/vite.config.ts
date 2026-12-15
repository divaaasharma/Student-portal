import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  envPrefix: "REACT_APP_",
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: Number(process.env.PORT) || 3000,
    host: "127.0.0.1",
    strictPort: true,
    proxy: {
      "/auth": process.env.REACT_APP_API_PROXY || "http://127.0.0.1:8000",
      "/api": {
        target: process.env.REACT_APP_API_PROXY || "http://127.0.0.1:8000",
        ws: true,
      },
    },
  },
  build: {
    outDir: "build",
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});
