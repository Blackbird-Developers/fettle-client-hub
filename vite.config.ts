import { build, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

/**
 * After the app, also builds the fettle.ie insurance calculator to
 * dist/embed/insurance-calculator.js, one self-contained script served at
 * https://my.fettle.ie/embed/insurance-calculator.js. Building it with the app
 * keeps its plan list and prices the same as the hub's on every deploy.
 */
function embedBuild(): Plugin {
  let done = false;
  return {
    name: "fettle-embed-build",
    apply: "build",
    async closeBundle() {
      if (done) return;
      done = true;
      await build({
        configFile: false,
        root: __dirname,
        logLevel: "warn",
        resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
        build: {
          outDir: "dist/embed",
          emptyOutDir: false,
          copyPublicDir: false,
          target: "es2022",
          lib: {
            entry: path.resolve(__dirname, "src/embed/insurance-calculator.ts"),
            formats: ["iife"],
            name: "FettleInsuranceCalculator",
            fileName: () => "insurance-calculator.js",
          },
        },
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger(), embedBuild()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
