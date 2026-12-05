const path = require('path');
const http = require('http');
const os = require('os');
const { exec } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');

// Initialize Express app and read Render/hosting port
const app = express();
const PORT = process.env.PORT || 3000;
const ALLOW_SHELL_EXEC = process.env.ENABLE_HOST_SHELL === 'true';

// Serve static frontend files (including index.html) from current directory
app.use(express.static(path.join(__dirname)));

// Health check endpoint for Render monitoring
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    os: 'MZ5000 OS',
    hostname: os.hostname(),
    uptimeSec: Math.floor(process.uptime())
  });
});

// Serve MZ5000 OS client for unmatched non-socket routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Create HTTP server so Express and WebSockets share the same port
const server = http.createServer(app);

// Attach WebSocket bridge at /mz-terminal for MZ Terminal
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
