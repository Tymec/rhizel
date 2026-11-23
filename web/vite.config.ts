/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  resolve: {
    // Bundle the shared package from source; no separate build step for the web app.
    alias: { "@hydrocore/shared": fileURLToPath(new URL("../packages/shared/src/index.ts", import.meta.url)) },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      manifest: {
        name: "hydro-core",
        short_name: "hydro-core",
        description: "Plants, systems and care tasks",
        display: "standalone",
        start_url: "/",
        scope: "/",
        theme_color: "#2f7d4f",
        background_color: "#f6f7f4",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell only: no API caching, no offline queue (v1).
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        // Push and notification-click handlers (plan 4).
        importScripts: ["push-sw.js"],
      },
    }),
  ],
  server: {
    // API_URL overrides the target when 8080 is taken locally (must match the server's PORT).
    proxy: { "/api": process.env.API_URL ?? "http://localhost:8080" },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
  },
});
