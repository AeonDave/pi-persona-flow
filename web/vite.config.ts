import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Only the detached service runs outside Pi's extension loader. Node cannot
// strip TypeScript inside node_modules, so ship it as one ESM file beside web/.
export default defineConfig(({ isSsrBuild }) => isSsrBuild ? {
  publicDir: false,
  build: {
    outDir: "../dist",
    emptyOutDir: false,
    rolldownOptions: { output: { entryFileNames: "service.mjs" } },
  },
} : {
  plugins: [react()],
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: { proxy: { "/api": "http://127.0.0.1:3333" } },
});
