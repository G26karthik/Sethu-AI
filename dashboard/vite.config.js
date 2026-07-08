import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // lets `npm run dev` hit local `vercel dev` functions on :3000 if running
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
      },
    },
  },
});
