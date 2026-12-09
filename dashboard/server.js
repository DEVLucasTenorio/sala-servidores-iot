const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tls = require('tls');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// ==================== SERVIDOR HTTP + WEBSOCKET NATIVO ====================
const wsClients = new Set();

function wsSend(socket, data) {
  if (socket.destroyed) return;
  const payload = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

function broadcast(payload) {
  const text = JSON.stringify(payload);
  wsClients.forEach((sock) => wsSend(sock, text));
}

const server = http.createServer((req, res) => {
  const reqPath = (req.url || '/').split('?')[0];
  const safePath = path.normalize(reqPath === '/' ? '/index.html' : reqPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo nao encontrado');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

// ==================== CLIENTE MQTT 3.1.1 NATIVO (mTLS AWS) ====================
let mqttSocket = null;
let mqttConnected = false;
let pingTimer = null;
let packetIdCounter = 1;
let pendingInitialTopic = '';

let connectionMeta = {
  status: 'disconnected',
  endpoint: '',
  clientId: '',
  message: 'Desconectado da AWS IoT Core'
};
const subscribedTopics = new Set();
const messageHistory = [];
const MAX_HISTORY = 150;

function nextPacketId() {
  packetIdCounter = (packetIdCounter % 65535) + 1;
  return packetIdCounter;
}

function encodeLength(len) {
  const bytes = [];
  do {
    let b = len % 128;
    len = Math.floor(len / 128);
    if (len > 0) b |= 0x80;
    bytes.push(b);
  } while (len > 0);
  return Buffer.from(bytes);
}

function encodeStr(str) {
  const buf = Buffer.from(String(str), 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

function buildConnectPacket(clientId, keepAlive = 60) {
  const varHeader = Buffer.concat([
    encodeStr('MQTT'),
    Buffer.from([0x04, 0x02, (keepAlive >> 8) & 0xff, keepAlive & 0xff])
  ]);
  const payload = encodeStr(clientId);
  const body = Buffer.concat([varHeader, payload]);
  return Buffer.concat([Buffer.from([0x10]), encodeLength(body.length), body]);
}

function buildSubscribePacket(topic, qos = 0) {
  const pid = nextPacketId();
  const body = Buffer.concat([
    Buffer.from([(pid >> 8) & 0xff, pid & 0xff]),
    encodeStr(topic),
    Buffer.from([qos & 0x03])
  ]);
  return Buffer.concat([Buffer.from([0x82]), encodeLength(body.length), body]);
}

function buildUnsubscribePacket(topic) {
  const pid = nextPacketId();
  const body = Buffer.concat([
    Buffer.from([(pid >> 8) & 0xff, pid & 0xff]),
    encodeStr(topic)
  ]);
  return Buffer.concat([Buffer.from([0xa2]), encodeLength(body.length), body]);
}

function buildPublishPacket(topic, payloadText, qos = 0) {
  const q = qos ? 1 : 0;
  const parts = [encodeStr(topic)];
  if (q > 0) {
    const pid = nextPacketId();
    parts.push(Buffer.from([(pid >> 8) & 0xff, pid & 0xff]));
  }
  parts.push(Buffer.from(String(payloadText || ''), 'utf8'));
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([0x30 | (q << 1)]), encodeLength(body.length), body]);
}

function pushHistory(entry) {
  messageHistory.unshift(entry);
  if (messageHistory.length > MAX_HISTORY) messageHistory.pop();
  broadcast({ type: 'message', data: entry });
}

function setStatus(status, message, extra = {}) {
  connectionMeta = { ...connectionMeta, status, message, ...extra };
  broadcast({ type: 'status', data: connectionMeta });
}

function disconnectMqtt() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (mqttSocket) {
    try {
      if (mqttConnected) mqttSocket.write(Buffer.from([0xe0, 0x00]));
      mqttSocket.destroy();
    } catch (_) {}
    mqttSocket = null;
  }
  mqttConnected = false;
  subscribedTopics.clear();
  broadcast({ type: 'subscriptions', data: [] });
  setStatus('disconnected', 'Conexao encerrada');
}

function connectMqtt(cfg) {
  disconnectMqtt();

  const rawHost = String(cfg.endpoint || '')
    .replace(/^(mqtts?|wss?|https?):\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();

  if (!rawHost) {
    setStatus('error', 'Informe o endpoint da AWS IoT Core.');
    return;
  }
  if (!cfg.ca || !cfg.cert || !cfg.key) {
    setStatus('error', 'Carregue os 3 arquivos: Root CA (.pem), Certificado (.crt/.pem) e Chave Privada (.key).');
    return;
  }

  const port = Number(cfg.port) || 8883;
  const clientId = (cfg.clientId || `senai-skaf-${Math.floor(Math.random() * 10000)}`).trim();
  pendingInitialTopic = (cfg.initialTopic || 'senai134/+/telemetria').trim();

  setStatus('connecting', `Conectando em ${rawHost}:${port}...`, { endpoint: rawHost, clientId });

  const tlsOpts = {
    host: rawHost,
    port,
    servername: rawHost,
    ca: Buffer.from(cfg.ca, 'utf8'),
    cert: Buffer.from(cfg.cert, 'utf8'),
    key: Buffer.from(cfg.key, 'utf8'),
    rejectUnauthorized: true
  };

  if (port === 443) {
    tlsOpts.ALPNProtocols = ['x-amzn-mqtt-ca'];
  }

  let rxBuf = Buffer.alloc(0);

  try {
    mqttSocket = tls.connect(tlsOpts, () => {
      mqttSocket.write(buildConnectPacket(clientId, 60));
    });

    mqttSocket.on('data', (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);

      while (rxBuf.length >= 2) {
        const firstByte = rxBuf[0];
        const type = firstByte >> 4;
        const flags = firstByte & 0x0f;

        let multiplier = 1;
        let remLen = 0;
        let idx = 1;
        let completeLen = false;

        while (idx < rxBuf.length && idx <= 4) {
          const encoded = rxBuf[idx++];
          remLen += (encoded & 127) * multiplier;
          multiplier *= 128;
          if ((encoded & 128) === 0) {
            completeLen = true;
            break;
          }
        }

        if (!completeLen || rxBuf.length < idx + remLen) break;

        const body = rxBuf.subarray(idx, idx + remLen);
        rxBuf = rxBuf.subarray(idx + remLen);

        if (type === 2) {
          const returnCode = body[1];
          if (returnCode === 0) {
            mqttConnected = true;
            setStatus('connected', `Conectado a AWS IoT Core (${rawHost}:${port})`, { endpoint: rawHost, clientId });
            pingTimer = setInterval(() => {
              if (mqttSocket && mqttConnected) mqttSocket.write(Buffer.from([0xc0, 0x00]));
            }, 30000);
            if (pendingInitialTopic) subscribeTopic(pendingInitialTopic);
          } else {
            setStatus('error', `AWS recusou conexao MQTT (CONNACK codigo ${returnCode}). Confira Policy e Client ID.`);
            disconnectMqtt();
          }
        } else if (type === 3) {
          const qos = (flags >> 1) & 0x03;
          const topicLen = body.readUInt16BE(0);
          const topic = body.subarray(2, 2 + topicLen).toString('utf8');
          let offset = 2 + topicLen;
          if (qos > 0) {
            const pid = body.readUInt16BE(offset);
            offset += 2;
            mqttSocket.write(Buffer.from([0x40, 0x02, (pid >> 8) & 0xff, pid & 0xff]));
          }
          const payload = body.subarray(offset).toString('utf8');
          pushHistory({
            id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
            direction: 'in',
            topic,
            payload,
            qos,
            receivedAt: new Date().toISOString()
          });
        }
      }
    });

    mqttSocket.on('error', (err) => {
      setStatus('error', `Erro TLS/MQTT: ${err.message}`);
    });

    mqttSocket.on('close', () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      const wasConnected = mqttConnected;
      mqttConnected = false;
      if (wasConnected) {
        setStatus('disconnected', 'Conexao encerrada pelo broker.');
      }
    });
  } catch (err) {
    setStatus('error', `Falha ao abrir TLS: ${err.message}`);
  }
}

function subscribeTopic(topic) {
  const clean = String(topic || '').trim();
  if (!clean || !mqttSocket || !mqttConnected) return;
  mqttSocket.write(buildSubscribePacket(clean, 0));
  subscribedTopics.add(clean);
  broadcast({ type: 'subscriptions', data: Array.from(subscribedTopics) });
  broadcast({ type: 'toast', level: 'success', message: `Assinado no topico: ${clean}` });
}

function unsubscribeTopic(topic) {
  const clean = String(topic || '').trim();
  if (!clean || !mqttSocket || !mqttConnected) return;
  mqttSocket.write(buildUnsubscribePacket(clean));
  subscribedTopics.delete(clean);
  broadcast({ type: 'subscriptions', data: Array.from(subscribedTopics) });
}

function publishMessage(topic, payload, qos = 0) {
  const clean = String(topic || '').trim();
  if (!clean || !mqttSocket || !mqttConnected) {
    broadcast({ type: 'toast', level: 'error', message: 'Conecte na AWS IoT Core antes de publicar.' });
    return;
  }
  mqttSocket.write(buildPublishPacket(clean, payload, qos));
  pushHistory({
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
    direction: 'out',
    topic: clean,
    payload: String(payload || ''),
    qos: Number(qos) || 0,
    receivedAt: new Date().toISOString()
  });
}

// ==================== HANDSHAKE E FRAMES WEBSOCKET ====================
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  wsClients.add(socket);
  wsSend(socket, { type: 'status', data: connectionMeta });
  wsSend(socket, { type: 'subscriptions', data: Array.from(subscribedTopics) });
  wsSend(socket, { type: 'history', data: messageHistory });

  let buf = Buffer.alloc(0);
  let fragments = [];

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);

    while (buf.length >= 2) {
      const fin = (buf[0] & 0x80) !== 0;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) break;

      const data = Buffer.alloc(len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        offset += 4;
        for (let i = 0; i < len; i++) data[i] = buf[offset + i] ^ mask[i % 4];
      } else {
        buf.copy(data, 0, offset, offset + len);
      }
      buf = buf.subarray(offset + len);

      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data]));
        continue;
      }
      if (opcode === 0x1 || opcode === 0x0) {
        fragments.push(data);
        if (fin) {
          const text = Buffer.concat(fragments).toString('utf8');
          fragments = [];
          try {
            const msg = JSON.parse(text);
            if (msg.action === 'connect') connectMqtt(msg.payload);
            if (msg.action === 'disconnect') disconnectMqtt();
            if (msg.action === 'subscribe') subscribeTopic(msg.topic);
            if (msg.action === 'unsubscribe') unsubscribeTopic(msg.topic);
            if (msg.action === 'publish') publishMessage(msg.topic, msg.payload, msg.qos);
            if (msg.action === 'clear_history') {
              messageHistory.length = 0;
              broadcast({ type: 'history', data: [] });
            }
          } catch (err) {
            wsSend(socket, { type: 'toast', level: 'error', message: `Comando invalido: ${err.message}` });
          }
        }
      }
    }
  });

  socket.on('close', () => wsClients.delete(socket));
  socket.on('error', () => wsClients.delete(socket));
});

server.listen(PORT, () => {
  console.log('\n=============================================================');
  console.log('  SENAI Paulo Antonio Skaf | Cliente MQTT & Dashboard IoT');
  console.log(`  Acesse no navegador: http://localhost:${PORT}`);
  console.log('=============================================================\n');
});