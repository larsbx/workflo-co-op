import { defineConfig } from "astro/config";

// Static output: the site builds to plain HTML in dist/.
//
// The board (/board) must share an origin with the biz-kit task host: it uses
// the host's sign-in cookie and imports the host's client modules from /app.
// In development Vite proxies those paths to TASK_HOST_URL; in production put
// both behind one reverse proxy (see README).
const host = process.env.TASK_HOST_URL ?? "http://127.0.0.1:4001";
const proxied = { target: host, changeOrigin: false };

export default defineConfig({
  output: "static",
  vite: {
    server: { proxy: { "/api": proxied, "/auth": proxied, "/app": proxied } },
  },
});
