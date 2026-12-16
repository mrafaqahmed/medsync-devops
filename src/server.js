'use strict';
const { createApp } = require('./app');

const port = process.env.PORT || 3000;
const server = createApp().listen(port, () => {
  console.log(JSON.stringify({ level: 'info', msg: 'MedSync listening', port }));
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
