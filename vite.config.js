import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8420",
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: "dist",
    target: "es2022"
  }
});
