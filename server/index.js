import { createApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({
  dataDir: process.env.DATA_DIR || './data',
  password: process.env.APP_PASSWORD,
  authDisabled: process.env.AUTH_DISABLED === '1',
  access: process.env.ACCESS_TEAM_DOMAIN
    ? {
        teamDomain: process.env.ACCESS_TEAM_DOMAIN,
        aud: process.env.ACCESS_AUD || '',
        emails: (process.env.ACCESS_EMAILS || '').split(','),
      }
    : null,
});

app.server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`Stundenwerk läuft auf Port ${port}`);
});

const backup = () => {
  try {
    app.dailyBackup();
  } catch (err) {
    console.error('Backup fehlgeschlagen:', err.message);
  }
};
backup();
setInterval(backup, 6 * 60 * 60 * 1000).unref();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => app.close().then(() => process.exit(0)));
}
