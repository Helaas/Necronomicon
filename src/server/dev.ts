import { createServer as createViteServer } from 'vite';
import { startNecronomiconServer } from './index.js';

async function runDev() {
  const api = await startNecronomiconServer({ port: 3000 });
  console.log(`Backend WebSocket/API server running at http://localhost:${api.port}`);

  const vite = await createViteServer({
    server: {
      port: 5173,
      host: '0.0.0.0',
    },
  });
  await vite.listen();
  vite.printUrls();
}

runDev().catch((err) => {
  console.error(err);
  process.exit(1);
});
