import { defineConfig } from 'vite';
import fs from 'node:fs';

// seed/ 폴더의 여행 중 홈 화면에 보여줄 4개 값만 사이트에 넣음 (메모 등 내용은 포함하지 않음)
const featured = fs.existsSync('seed')
  ? fs.readdirSync('seed').filter((f) => f.endsWith('.json')).map((f) => {
    const t = JSON.parse(fs.readFileSync(`seed/${f}`, 'utf8'));
    return { id: t.id, title: t.title, startDate: t.startDate, endDate: t.endDate };
  })
  : [];

// 배포할 때마다 바뀌는 버전 값. 사이트가 /version.json 과 비교해서 "새로고침" 알림을 띄움
const buildId = `${(process.env.GITHUB_SHA || 'local').slice(0, 7)}-${Date.now()}`;
const versionFile = {
  name: 'version-file',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) }); },
};

export default defineConfig({
  plugins: [versionFile],
  define: { __FEATURED_TRIPS__: JSON.stringify(featured), __BUILD_ID__: JSON.stringify(buildId) },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1200 },
  server: { host: true },
});
