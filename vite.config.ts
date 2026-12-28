import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function readAppInfo(): { version: string; lastUpdate: string } {
  try {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, 'src/information.ts'), 'utf8');
    const a = Number(src.match(/CURRENT_VERSION_A\s*:\s*number\s*=\s*(\d+)/)?.[1] ?? 0);
    const b = Number(src.match(/CURRENT_VERSION_B\s*:\s*number\s*=\s*(\d+)/)?.[1] ?? 0);
    const c = Number(src.match(/CURRENT_VERSION_C\s*:\s*number\s*=\s*(\d+)/)?.[1] ?? 0);
    const d = Number(src.match(/CURRENT_VERSION_D\s*:\s*number\s*=\s*(\d+)/)?.[1] ?? 0);
    const version = `${a}.${b}` + (d > 0 ? `.${c}.${d}` : c > 0 ? `.${c}` : '');
    const lastUpdate = src.match(/LAST_UPDATE_DATETIME\s*=\s*"([^"]+)"/)?.[1] ?? 'unknown';
    return { version, lastUpdate };
  } catch {
    return { version: 'unknown', lastUpdate: 'unknown' };
  }
}

function versionLogPlugin(): Plugin {
  let activePort: number | string = '—';
  const printInfo = (reason: string) => {
    const { version, lastUpdate } = readAppInfo();
    console.log(`[app-finanzas] ${reason} | v${version} | Last update: ${lastUpdate} | Port: ${activePort}`);
  };
  return {
    name: 'version-log-plugin',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        const addr = server.httpServer?.address();
        if (addr && typeof addr === 'object') activePort = addr.port;
        else activePort = server.config.server.port ?? 5173;
        printInfo('Server ready');
      });
    },
    handleHotUpdate({ file }) {
      const rel = path.relative(process.cwd(), file);
      printInfo(`HMR update (${rel})`);
    },
  };
}

export default defineConfig({
  plugins: [react(), versionLogPlugin()],
});
