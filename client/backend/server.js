const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const cors = require('cors');
const express = require('express');
const { Server: SocketIOServer } = require('socket.io');
const { createAppointmentRoutes } = require('./routes/appointmentRoutes');
const { registerSignalingHandlers } = require('./socket/signaling');

function readApiConfig() {
  const configPath = path.resolve(__dirname, '..', 'src', 'apiConfig.ts');
  let apiBaseUrl = 'http://localhost:5512';
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const withoutComments = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const match = withoutComments.match(
      /^\s*export\s+const\s+API_BASE_URL\s*=\s*['"`]([^'"`]+)['"`]/m
    );
    if (match && match[1]) {
      apiBaseUrl = match[1].trim().replace(/\/+$/, '');
    }
  } catch (err) {
    console.warn('[YJK Meet] Could not read src/apiConfig.ts:', err.message);
  }

  let port = 5512;
  try {
    const parsed = new URL(apiBaseUrl);
    port = Number(parsed.port) || 5512;
  } catch {
    port = 5512;
  }

  return { apiBaseUrl, port };
}

function startHttpServer(customPort) {
  const { apiBaseUrl, port: configuredPort } = readApiConfig();
  const port = customPort || configuredPort;

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json());

  const httpServer = http.createServer(app);

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  registerSignalingHandlers(io);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'yjk-meet-backend',
      protocol: 'http',
      port,
      apiBaseUrl,
    });
  });

  app.use('/api/appointments', createAppointmentRoutes(io));

  const buildDir = path.resolve(__dirname, '..', 'build');
  if (fs.existsSync(buildDir)) {
    app.use(express.static(buildDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      res.sendFile(path.join(buildDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        status: 'ok',
        service: 'YJK Meet Backend (HTTP)',
        port,
        apiBaseUrl,
      });
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`[YJK Meet] HTTP Server running on http://localhost:${port}`);
  });

  return httpServer;
}

if (require.main === module) {
  startHttpServer();
}

module.exports = {
  startHttpServer,
  readApiConfig,
};
