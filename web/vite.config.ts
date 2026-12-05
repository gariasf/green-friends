import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// drizzle-kit generates drizzle/migrations.js, so its .sql imports can't carry `?raw`.
const sqlAsText: Plugin = {
  name: 'sql-as-text',
  transform(code, id) {
    if (id.endsWith('.sql')) return `export default ${JSON.stringify(code)};`;
  },
};

export default defineConfig({
  plugins: [react(), sqlAsText],
  server: { fs: { allow: ['..'] } },
  build: { rolldownOptions: { input: ['index.html', 'app/index.html'] } },
});
