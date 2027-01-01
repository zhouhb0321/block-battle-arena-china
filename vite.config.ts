import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  build: {
    rollupOptions: {
      output: {
        // Keep React's JSX runtime out of the Supabase chunk: local play
        // should preload only React and icons, not the classic lobby's SDKs.
        manualChunks(id) {
          if (!id.includes('node_modules/')) return;
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react-vendor';
          if (id.includes('/lucide-react/')) return 'icons';
          if (id.includes('/@supabase/') || id.includes('/@tanstack/')) return 'supabase-vendor';
          if (id.includes('/recharts/')) return 'charts-vendor';
          if (/node_modules\/(@radix-ui|cmdk|sonner)\//.test(id)) return 'ui-vendor';
        },
      },
    },
  },
  plugins: [
    react(),
    mode === 'development' &&
    componentTagger(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
