import { defineConfig } from 'vite';
import fs from 'node:fs';

// seed/ 폴더의 여행 중 홈 화면에 보여줄 4개 값만 사이트에 넣음 (메모 등 내용은 포함하지 않음)
const featured = fs.existsSync('seed')
  ? fs.readdirSync('seed').filter((f) => f.endsWith('.json')).map((f) => {
    const t = JSON.parse(fs.readFileSync(`seed/${f}`, 'utf8'));
    return { id: t.id, title: t.title, startDate: t.startDate, endDate: t.endDate };
  })
  : [];

export default defineConfig({
  define: { __FEATURED_TRIPS__: JSON.stringify(featured) },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1200 },
  server: { host: true },
});
