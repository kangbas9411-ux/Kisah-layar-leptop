import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
const androidAssetsDir = path.resolve('app/src/main/assets/www');

if (!fs.existsSync(distDir)) {
  console.error('Folder dist tidak ditemukan.');
  process.exit(1);
}

fs.rmSync(androidAssetsDir, { recursive: true, force: true });
fs.mkdirSync(androidAssetsDir, { recursive: true });
fs.cpSync(distDir, androidAssetsDir, { recursive: true });
console.log('Berhasil menyinkronkan dist -> app/src/main/assets/www');
