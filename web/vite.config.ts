/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  resolve: {
    // Bundle the shared package from source; no separate build step for the web app.
    alias: { "@rhizel/shared": fileURLToPath(new URL("../packages/shared/src/index.ts", import.meta.url)) },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      manifest: {
        name: "Rhizel",
        short_name: "Rhizel",
        description: "Plants, systems and care tasks",
        display: "standalone",
        start_url: "/",
        scope: "/",
        // The dark page background (--bg): the installed app's bars and splash match the dark-first app.
        theme_color: "#0f1210",
        background_color: "#0f1210",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell only, no API caching. The offline queue lives in the app (IndexedDB), not here.
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        // Push and notification-click handlers.
        importScripts: ["push-sw.js"],
      },
    }),
  ],
  server: {
    // API_URL overrides the target when 8080 is taken locally (must match the server's PORT). /mcp too, so an
    // assistant pointed at the dev address (and add_photo's upload links) reach the server.
    proxy: {
      "/api": process.env.API_URL ?? "http://localhost:8080",
      "/mcp": process.env.API_URL ?? "http://localhost:8080",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    // Run setup.ts afterEach (cleanup, cancel queries, reset online) before any per-file afterEach,
    // and unstub globals only after all afterEach hooks complete.
    sequence: { hooks: "list" },
    unstubGlobals: true,
    // Above setup.ts's 5 s for findBy/waitFor, so a slow wait fails with its own message, not a test timeout.
    testTimeout: 15_000,
  },
});
