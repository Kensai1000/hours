import { createApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({
  dataDir: process.env.DATA_DIR || './data',
  password: process.env.APP_PASSWORD,
  authDisabled: process.env.AUTH_DISABLED === '1',
});

app.server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`Stundenwerk läuft auf Port ${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => app.close().then(() => process.exit(0)));
}
