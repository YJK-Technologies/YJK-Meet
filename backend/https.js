const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const cors = require('cors');
const express = require('express');
const { Server: SocketIOServer } = require('socket.io');
const { createAppointmentRoutes } = require('./routes/appointmentRoutes');
const { registerSignalingHandlers } = require('./socket/signaling');

function readApiConfig() {
  const configPath = path.resolve(__dirname, '..', 'src', 'apiConfig.ts');
  let apiBaseUrl = 'https://erpdev.yjktechnologies.com:5512';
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
  let hostname = 'erpdev.yjktechnologies.com';
  try {
    const parsed = new URL(apiBaseUrl);
    port = Number(parsed.port) || 5512;
    hostname = parsed.hostname || hostname;
  } catch {
    port = 5512;
  }

  return { apiBaseUrl, port, hostname };
}

function startHttpsServer(customPort) {
  const { apiBaseUrl, port: configuredPort, hostname } = readApiConfig();
  const port = customPort || configuredPort;

  const keyPath = path.resolve(
    'C:/Utils/STAR.yjktechnologies.com_cert_Nov2026',
    'STAR.yjktechnologies.com_key.key'
  );
  const certPath = path.resolve(
    'C:/Utils/STAR.yjktechnologies.com_cert_Nov2026',
    'STAR.yjktechnologies.com.crt'
  );
  const caPath = path.resolve(
    'C:/Utils/STAR.yjktechnologies.com_cert_Nov2026',
    'STAR.yjktechnologies.com.ca-bundle'
  );

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath) || !fs.existsSync(caPath)) {
    console.error('[YJK Meet] SSL certificate files not found.');
    console.error(`  key:  ${keyPath}`);
    console.error(`  cert: ${certPath}`);
    console.error(`  ca:   ${caPath}`);
    process.exit(1);
  }

  const sslOptions = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
    ca: fs.readFileSync(caPath),
  };

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
  app.use(express.json());

  const httpsServer = https.createServer(sslOptions, app);

  const io = new SocketIOServer(httpsServer, {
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
      protocol: 'https',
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
        service: 'YJK Meet Backend (HTTPS)',
        port,
        apiBaseUrl,
      });
    });
  }

  httpsServer.listen(port, '0.0.0.0', () => {
    console.log(`[YJK Meet] HTTPS Server running on https://${hostname}:${port}`);
  });

  return httpsServer;
}

if (require.main === module) {
  startHttpsServer();
}

module.exports = {
  startHttpsServer,
  readApiConfig,
};
