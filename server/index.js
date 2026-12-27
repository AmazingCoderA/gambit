import { exec } from 'node:child_process';
import { createGambitServer, getLanUrls } from './app.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const { httpServer, close } = createGambitServer();

httpServer.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nПорт ${PORT} уже занят. Запустите с другим портом: PORT=3001 npm start\n`);
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});

httpServer.listen(PORT, HOST, () => {
  const lanUrls = getLanUrls(PORT);
  const publicUrl = process.env.PUBLIC_URL?.replace(/\/+$/, '');
  const line = '─'.repeat(56);
  console.log(`\n${line}`);
  console.log('  ГАМБИТ — шахматная арена запущена');
  console.log(`${line}`);
  console.log(`  На этом компьютере : http://localhost:${PORT}`);
  if (lanUrls.length) {
    console.log('  Локальная сеть     :');
    for (const url of lanUrls) console.log(`      ${url}`);
  } else {
    console.log('  Локальная сеть     : сетевые интерфейсы не найдены');
  }
  if (publicUrl) console.log(`  Публичный адрес    : ${publicUrl}`);
  console.log(`${line}`);
  console.log('  Для игры через белый IP откройте порт на роутере/сервере');
  console.log('  или укажите PUBLIC_URL в обратном прокси. Подробности — в README.md');
  console.log(`${line}\n`);

  if (process.env.OPEN_BROWSER === '1') {
    const url = `http://localhost:${PORT}`;
    const command = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(command, () => undefined);
  }
});

let shuttingDown = false;
const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\nОстанавливаем сервер…');
  await close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
