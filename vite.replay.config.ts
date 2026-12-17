import { defineConfig } from 'vite';
import { editorServer } from './server/plugin.ts';

// Dev server for the replay viewer only (replay.html). It reuses the editor's asset server (textures, models) and
// may read decompiled maps and replay files from anywhere on this machine, so run it locally only.
//   npx vite --config vite.replay.config.ts      then open http://localhost:5191/replay.html?r=<replay name>
export default defineConfig({
  plugins: [editorServer()],
  server: { port: Number(process.env.SHE_REPLAY_PORT ?? 5191), strictPort: true, fs: { strict: false } },
});
