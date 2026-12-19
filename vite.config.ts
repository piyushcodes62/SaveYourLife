import { defineConfig, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { runNodeHandler } from './server/adapters.ts';
import { handleAuthRequest } from './server/authHandlers.ts';
import { handleCoachRequest } from './server/coachHandler.ts';
import { handleFoodRequest } from './server/foodHandler.ts';
import { handleDataRequest } from './server/dataHandler.ts';
import { handleBillingRequest } from './server/billingHandler.ts';

function localApiPlugin(): Plugin {
  const attach = (middlewares: Connect.Server) => {
    middlewares.use((req, res, next) => {
      const incoming = req;
      const serverRes = res;
      const url = incoming.url || '';
      if (url.startsWith('/api/auth')) {
        const match = url.match(/^\/api\/auth\/([^?]+)/);
        void runNodeHandler(incoming, serverRes, (nReq) => handleAuthRequest(nReq), match?.[1]);
        return;
      }
      if (url.startsWith('/api/coach')) {
        void runNodeHandler(incoming, serverRes, (nReq) => handleCoachRequest(nReq));
        return;
      }
      if (url.startsWith('/api/food')) {
        const match = url.match(/^\/api\/food\/([^?]+)/);
        void runNodeHandler(incoming, serverRes, (nReq) => handleFoodRequest(nReq), match?.[1]);
        return;
      }
      if (url.startsWith('/api/data')) {
        void runNodeHandler(incoming, serverRes, (nReq) => handleDataRequest(nReq));
        return;
      }
      if (url.startsWith('/api/billing')) {
        const match = url.match(/^\/api\/billing\/([^?]+)/);
        void runNodeHandler(
          incoming,
          serverRes,
          (nReq) => handleBillingRequest(nReq, { rawBody: nReq.rawBody }),
          match?.[1],
        );
        return;
      }
      next();
    });
  };

  return {
    name: 'saveyourlife-local-api',
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), localApiPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-motion': ['framer-motion'],
          'vendor-icons': ['lucide-react', 'date-fns'],
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
