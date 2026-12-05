const path = require('path');
const http = require('http');
const os = require('os');
const { exec } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');

const app = express();
const PORT = process.env.PORT || 3000;
const ALLOW_SHELL_EXEC = process.env.ENABLE_HOST_SHELL === 'true';

app.use(express.static(path.join(__dirname)));

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    os: 'MZ5000 OS',
    hostname: os.hostname(),
    uptimeSec: Math.floor(process.uptime())
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/mz-terminal' });

wss.on('connection', (ws) => {
  ws.send(
    `Connected to MZ5000 Server Bridge (${os.hostname()}). ` +
    `Host shell mode: ${ALLOW_SHELL_EXEC ? 'ENABLED' : 'SAFE-MODE'}.`
  );

  ws.on('message', (rawData) => {
    const command = String(rawData || '').trim();
    if (!command) return;

    if (command.toLowerCase() === 'sysinfo') {
      ws.send(
        JSON.stringify({
          hostname: os.hostname(),
          platform: os.platform(),
          arch: os.arch(),
          freeMemMB: Math.round(os.freemem() / (1024 * 1024)),
          totalMemMB: Math.round(os.totalmem() / (1024 * 1024))
        }, null, 2)
      );
      return;
    }

    if (!ALLOW_SHELL_EXEC) {
      ws.send(
        `[Safe Bridge] Received '${command}'. Set ENABLE_HOST_SHELL=true on a trusted server to run host commands.`
      );
      return;
    }

    exec(command, { timeout: 5000, maxBuffer: 1024 * 512 }, (err, stdout, stderr) => {
      if (err) {
        ws.send(`Error: ${err.message}`);
        return;
      }
      const output = (stdout || stderr || '(Command completed with no output)').trim();
      ws.send(output);
    });
  });
});

server.listen(PORT, () => {
  console.log(`MZ5000 OS server listening on port ${PORT}`);
});
