import { defineConfig } from "vite";

// BASE lets the check serve the production build under a subdirectory, as a host site would.
export default defineConfig({
  base: process.env.BASE ?? "./",
  build: { target: "es2022" },
});
