const state = {
  ws: null,
  connected: false,
  simulating: false,
  simTimer: null,
  autoPubTimer: null,
  soundEnabled: false,
  audioCtx: null,
  messages: [],
  incidents: [],
  chartPoints: [],
  chartCoords: [],
  hoverIdx: -1,
  certs: { ca: '', cert: '', key: '' },
  lastAlertKey: '',
  tempMin: Infinity,
  tempMax: -Infinity,
  msgTimestamps: [],
  lcdPage: 0,
  localMuted: false,
  latest: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: NaN,
    temperatura_externa: NaN,
    gas_pct: 0,
    gas_raw: 0,
    gas_digital: false,
    nivel_alerta: 0,
    status: 'AGUARDANDO TELEMETRIA',
    silenciado: false
  }
};

const PRESETS = {
  normal: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: 22.8,
    gas_pct: 11,
    gas_raw: 450,
    gas_digital: false,
    temperatura_externa: 21.4,
    nivel_alerta: 0,
    status: 'OPERACAO NORMAL',
    silenciado: false
  },
  falha_ac: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: 26.6,
    gas_pct: 17,
    gas_raw: 710,
    gas_digital: false,
    temperatura_externa: 20.9,
    nivel_alerta: 1,
    status: 'FALHA AC',
    silenciado: false
  },
  aviso_temp: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: 30.2,
    gas_pct: 25,
    gas_raw: 1020,
    gas_digital: false,
    temperatura_externa: 24.0,
    nivel_alerta: 1,
    status: 'TEMP ALTA',
    silenciado: false
  },
  aviso_gas: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: 25.4,
    gas_pct: 66,
    gas_raw: 2700,
    gas_digital: false,
    temperatura_externa: 22.2,
    nivel_alerta: 1,
    status: 'GAS ALTO',
    silenciado: false
  },
  critico: {
    dispositivo: 'sala-servidores-01',
    temperatura_interna: 38.9,
    gas_pct: 91,
    gas_raw: 3726,
    gas_digital: true,
    temperatura_externa: 23.1,
    nivel_alerta: 2,
    status: 'FOGO+CALOR',
    silenciado: false
  },
  cmd_silenciar: {
    comando: 'SILENCIAR_ALARME',
    origem: 'dashboard-senai-skaf',
    silenciar: true
  }
};

const $ = (id) => document.getElementById(id);

function showToast(message, level = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = message;
  $('toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function logConn(line) {
  const term = $('connLogTerminal');
  if (!term) return;
  const now = new Date().toLocaleTimeString('pt-BR');
  const div = document.createElement('div');
  div.textContent = `[${now}] ${line}`;
  term.appendChild(div);
  term.scrollTop = term.scrollHeight;
}

// ==================== RELOGIO & LAYOUT ====================
function updateClock() {
  $('liveClock').textContent = new Date().toLocaleTimeString('pt-BR');
}
setInterval(updateClock, 1000);
updateClock();

$('btnToggleSidebar').addEventListener('click', () => {
  $('appShell').classList.toggle('collapsed');
  setTimeout(drawChart, 280);
});

$('btnFullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
});

// ==================== ABAS ====================
function openTab(tabName) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'overview') setTimeout(drawChart, 40);
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => openTab(btn.dataset.tab));
});
document.querySelectorAll('[data-jump]').forEach((btn) => {
  btn.addEventListener('click', () => openTab(btn.dataset.jump));
});
$('btnQuickConnect').addEventListener('click', () => openTab('aws'));

// ==================== AUDIO SCADA (WEB AUDIO API) ====================
function playAlarmSound(level) {
  if (!state.soundEnabled || state.localMuted) return;
  try {
    if (!state.audioCtx) {
      state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const ctx = state.audioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (level === 1) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(980, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.24);
    } else if (level === 2) {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1750, now);
      osc.frequency.setValueAtTime(1250, now + 0.14);
      osc.frequency.setValueAtTime(1750, now + 0.28);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      osc.start(now);
      osc.stop(now + 0.46);
    }
  } catch (_) {}
}

$('btnSound').addEventListener('click', () => {
  state.soundEnabled = !state.soundEnabled;
  $('btnSound').classList.toggle('active', state.soundEnabled);
  $('btnSound').textContent = state.soundEnabled ? 'Som: ON' : 'Som: OFF';
  if (state.soundEnabled) {
    playAlarmSound(1);
    showToast('Alerta sonoro ativado no navegador.', 'success');
  } else {
    showToast('Alerta sonoro desativado.');
  }
});

// ==================== WEBSOCKET LOCAL ====================
function initWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  state.ws = new WebSocket(`${proto}://${location.host}`);

  state.ws.onopen = () => logConn('WebSocket local conectado ao backend Node.js.');
  state.ws.onclose = () => setTimeout(initWebSocket, 2500);

  state.ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'status') handleStatus(msg.data);
    if (msg.type === 'subscriptions') renderSubscriptions(msg.data);
    if (msg.type === 'history') {
      state.messages = msg.data || [];
      renderConsole();
      const lastIn = state.messages.find((m) => m.direction === 'in');
      if (lastIn) applyTelemetryFromPayload(lastIn.payload, lastIn.topic, lastIn.receivedAt);
    }
    if (msg.type === 'message') {
      state.messages.unshift(msg.data);
      if (state.messages.length > 250) state.messages.pop();
      registerMessageRate();
      renderConsole();
      applyTelemetryFromPayload(msg.data.payload, msg.data.topic, msg.data.receivedAt);
    }
    if (msg.type === 'toast') {
      showToast(msg.message, msg.level);
      logConn(msg.message);
    }
  };
}

function sendWs(obj) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(obj));
  } else {
    showToast('Servidor local offline. Confira node server.js.', 'error');
  }
}

function handleStatus(info) {
  state.connected = info.status === 'connected';
  $('connFeedback').textContent = `Status: ${info.message}`;
  logConn(info.message);

  if (info.endpoint) {
    $('sidebarEndpoint').textContent = info.endpoint;
  }

  if (state.simulating) return;

  const badge = $('connBadge');
  badge.className = `status-pill ${info.status}`;
  const labels = {
    connected: 'AWS CONECTADO',
    connecting: 'CONECTANDO...',
    disconnected: 'DESCONECTADO',
    error: 'ERRO CONEXAO'
  };
  $('connBadgeText').textContent = labels[info.status] || 'DESCONECTADO';
}

// ==================== CERTIFICADOS (SOMENTE RAM) ====================
function bindCertInput(inputId, keyName, labelId, boxId, expectedTag) {
  $(inputId).addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      state.certs[keyName] = content;
      const validPem = content.includes(expectedTag);
      $(labelId).textContent = validPem ? `OK: ${file.name}` : `Aviso PEM: ${file.name}`;
      $(boxId).classList.add('loaded');
      logConn(`Certificado carregado em RAM: ${file.name} (${validPem ? 'PEM valido' : 'verifique o arquivo'})`);
      showToast(`Carregado em memoria: ${file.name}`, 'success');
    };
    reader.readAsText(file);
  });
}

bindCertInput('fileCa', 'ca', 'nameCa', 'boxCa', 'BEGIN CERTIFICATE');
bindCertInput('fileCert', 'cert', 'nameCert', 'boxCert', 'BEGIN CERTIFICATE');
bindCertInput('fileKey', 'key', 'nameKey', 'boxKey', 'PRIVATE KEY');

// Salvar preferencias nao-sensiveis no navegador
['awsEndpoint', 'awsPort', 'awsClientId', 'awsInitialTopic'].forEach((id) => {
  const saved = localStorage.getItem(`skaf_${id}`);
  if (saved) $(id).value = saved;
  $(id).addEventListener('change', () => localStorage.setItem(`skaf_${id}`, $(id).value));
});

$('btnPort8883').addEventListener('click', () => {
  $('awsPort').value = '8883';
  localStorage.setItem('skaf_awsPort', '8883');
});

$('btnPort443').addEventListener('click', () => {
  $('awsPort').value = '443';
  localStorage.setItem('skaf_awsPort', '443');
  showToast('Porta 443 selecionada (ALPN x-amzn-mqtt-ca ativo).', 'success');
});

$('btnConnectAws').addEventListener('click', () => {
  if (state.simulating) toggleSimulator(false);
  sendWs({
    action: 'connect',
    payload: {
      endpoint: $('awsEndpoint').value,
      port: $('awsPort').value,
      clientId: $('awsClientId').value,
      initialTopic: $('awsInitialTopic').value,
      ca: state.certs.ca,
      cert: state.certs.cert,
      key: state.certs.key
    }
  });
});

$('btnDisconnectAws').addEventListener('click', () => sendWs({ action: 'disconnect' }));

// ==================== WORKBENCH MQTT ====================
function renderSubscriptions(topics) {
  const list = $('subList');
  if (!topics || topics.length === 0) {
    list.innerHTML = '<span class="empty-inline">Nenhum topico assinado no broker.</span>';
    return;
  }
  list.innerHTML = '';
  topics.forEach((topic) => {
    const chip = document.createElement('span');
    chip.className = 'topic-chip';
    chip.innerHTML = `<span>${escapeHtml(topic)}</span><button title="Cancelar assinatura">&times;</button>`;
    chip.querySelector('button').addEventListener('click', () => sendWs({ action: 'unsubscribe', topic }));
    list.appendChild(chip);
  });
}

$('btnSubscribe').addEventListener('click', () => {
  const topic = $('subTopicInput').value.trim();
  if (!topic) return;
  if (!state.connected) {
    showToast('Conecte na AWS IoT Core na aba AWS antes de assinar.', 'error');
    return;
  }
  sendWs({ action: 'subscribe', topic });
});

document.querySelectorAll('.quick-sub').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('subTopicInput').value = btn.dataset.topic;
    if (state.connected) sendWs({ action: 'subscribe', topic: btn.dataset.topic });
  });
});

function loadPreset(name) {
  const base = PRESETS[name];
  if (!base) return;
  const obj = { ...base, timestamp: Math.floor(Date.now() / 1000) };
  if (name === 'cmd_silenciar') {
    $('pubTopic').value = 'senai134/sala-servidores-01/comando';
  } else {
    $('pubTopic').value = 'senai134/sala-servidores-01/telemetria';
  }
  $('pubPayload').value = JSON.stringify(obj, null, 2);
}

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => loadPreset(btn.dataset.preset));
});

$('btnFormatJson').addEventListener('click', () => {
  try {
    $('pubPayload').value = JSON.stringify(JSON.parse($('pubPayload').value), null, 2);
  } catch (err) {
    showToast(`JSON invalido: ${err.message}`, 'error');
  }
});

function publishCurrentPayload() {
  const topic = $('pubTopic').value.trim();
  let payload = $('pubPayload').value.trim();
  const qos = Number($('pubQos').value) || 0;

  try {
    const parsed = JSON.parse(payload);
    if ('timestamp' in parsed) {
      parsed.timestamp = Math.floor(Date.now() / 1000);
      payload = JSON.stringify(parsed, null, 2);
      $('pubPayload').value = payload;
    }
  } catch (_) {}

  if (!state.connected) {
    const entry = {
      id: `local-${Date.now()}`,
      direction: 'out',
      topic,
      payload,
      qos,
      receivedAt: new Date().toISOString()
    };
    state.messages.unshift(entry);
    registerMessageRate();
    renderConsole();
    applyTelemetryFromPayload(payload, topic, entry.receivedAt);
    showToast('Publicado localmente no painel!', 'success');
    return;
  }

  sendWs({ action: 'publish', topic, payload, qos });
}

$('btnPublish').addEventListener('click', publishCurrentPayload);

$('btnAutoPub').addEventListener('click', () => {
  if (state.autoPubTimer) {
    clearInterval(state.autoPubTimer);
    state.autoPubTimer = null;
    $('btnAutoPub').classList.remove('active');
    $('btnAutoPub').textContent = 'Auto-Loop';
    showToast('Auto-Loop encerrado.');
    return;
  }
  const ms = Number($('autoPubInterval').value) || 5000;
  publishCurrentPayload();
  state.autoPubTimer = setInterval(publishCurrentPayload, ms);
  $('btnAutoPub').classList.add('active');
  $('btnAutoPub').textContent = 'Parar Loop';
  showToast(`Auto-Loop iniciado a cada ${ms / 1000}s.`, 'success');
});

// ==================== CONSOLE MQTT ====================
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function highlightJson(rawText) {
  try {
    const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
    const escaped = escapeHtml(pretty);
    return escaped.replace(
      /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
      (match) => {
        if (/^"/.test(match)) {
          return /:$/.test(match)
            ? `<span class="json-key">${match}</span>`
            : `<span class="json-str">${match}</span>`;
        }
        if (/true|false|null/.test(match)) return `<span class="json-bool">${match}</span>`;
        return `<span class="json-num">${match}</span>`;
      }
    );
  } catch (_) {
    return escapeHtml(rawText);
  }
}

function registerMessageRate() {
  const now = Date.now();
  state.msgTimestamps.push(now);
  state.msgTimestamps = state.msgTimestamps.filter((t) => now - t <= 60000);
  $('kpiMsgRate').textContent = `Taxa: ${state.msgTimestamps.length} msg/min`;
}

function renderConsole() {
  const stream = $('consoleStream');
  const query = $('filterInput').value.trim().toLowerCase();
  const dir = $('filterDir').value;

  const filtered = state.messages.filter((m) => {
    if (dir !== 'all' && m.direction !== dir) return false;
    if (!query) return true;
    return m.topic.toLowerCase().includes(query) || m.payload.toLowerCase().includes(query);
  });

  $('kpiMsgCount').textContent = String(state.messages.length);
  $('badgeMsgs').textContent = String(state.messages.length);
  $('consoleCount').textContent = String(filtered.length);

  if (filtered.length === 0) {
    stream.innerHTML = '<div class="empty-state">Nenhuma mensagem encontrada para o filtro atual.</div>';
    return;
  }

  stream.innerHTML = '';
  filtered.slice(0, 90).forEach((m) => {
    const timeStr = new Date(m.receivedAt).toLocaleTimeString('pt-BR');
    const bytes = new Blob([m.payload]).size;
    const card = document.createElement('div');
    card.className = `msg-card ${m.direction}`;
    card.innerHTML = `
      <div class="msg-head">
        <span class="msg-dir ${m.direction}">${m.direction === 'in' ? 'IN' : 'OUT'}</span>
        <span class="msg-topic">${escapeHtml(m.topic)}</span>
        <span class="msg-time">QoS ${m.qos} &bull; ${bytes}B &bull; ${timeStr}</span>
        <button class="msg-act btn-replay" type="button">Carregar</button>
        <button class="msg-act btn-copy" type="button">Copiar</button>
      </div>
      <div class="msg-body">${highlightJson(m.payload)}</div>
    `;
    card.querySelector('.btn-copy').addEventListener('click', () => {
      navigator.clipboard.writeText(m.payload);
      showToast('Payload copiado!', 'success');
    });
    card.querySelector('.btn-replay').addEventListener('click', () => {
      $('pubTopic').value = m.topic;
      try {
        $('pubPayload').value = JSON.stringify(JSON.parse(m.payload), null, 2);
      } catch (_) {
        $('pubPayload').value = m.payload;
      }
      showToast('Mensagem carregada no Payload Studio!', 'success');
    });
    stream.appendChild(card);
  });
}

$('filterInput').addEventListener('input', renderConsole);
$('filterDir').addEventListener('change', renderConsole);
$('btnClearConsole').addEventListener('click', () => {
  state.messages = [];
  renderConsole();
  sendWs({ action: 'clear_history' });
});

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

$('btnExportJson').addEventListener('click', () => {
  downloadFile(`senai-skaf-mqtt-${Date.now()}.json`, JSON.stringify(state.messages, null, 2), 'application/json');
});

$('btnExportCsv').addEventListener('click', () => {
  const rows = [['horario', 'direcao', 'topico', 'qos', 'payload']];
  state.messages.forEach((m) => {
    rows.push([m.receivedAt, m.direction, m.topic, String(m.qos), `"${String(m.payload).replace(/"/g, '""')}"`]);
  });
  downloadFile(`senai-skaf-mqtt-${Date.now()}.csv`, rows.map((r) => r.join(',')).join('\n'), 'text/csv');
});

// ==================== TELEMETRIA, GAUGES, TWIN & HARDWARE ====================
function setGauge(arcId, pct) {
  const el = $(arcId);
  if (!el) return;
  const clamped = Math.max(0, Math.min(1, pct));
  el.style.strokeDashoffset = String(264 * (1 - clamped));
}

function pad16(str) {
  return String(str || '').slice(0, 16).padEnd(16, ' ');
}

function updateLcdDisplays() {
  const d = state.latest;
  const validT = !Number.isNaN(d.temperatura_interna) && d.temperatura_interna > -100;
  const validE = !Number.isNaN(d.temperatura_externa) && d.temperatura_externa > -100;
  const sil = d.silenciado || state.localMuted;

  let l1 = '';
  let l2 = '';

  if (d.nivel_alerta === 2) {
    l1 = `!! ${d.status} !!`;
    const tStr = validT ? d.temperatura_interna.toFixed(1) : 'ERR';
    l2 = sil ? `SIL G:${d.gas_pct}% T:${tStr}` : `G:${d.gas_pct}% T:${tStr}C`;
  } else if (state.lcdPage === 0) {
    const tStr = validT ? d.temperatura_interna.toFixed(1).padStart(4, ' ') : 'ERRO';
    l1 = `T:${tStr}C Gas:${String(d.gas_pct).padStart(3, ' ')}%`;
    l2 = d.nivel_alerta === 1 ? `${sil ? '[SIL] ' : '[ALT] '}${d.status}` : 'Sala OK [ONLINE]';
  } else {
    if (!validE) {
      l1 = 'Ext:ERRO API';
      l2 = 'Verif. conexao';
    } else {
      const dif = validT ? (d.temperatura_interna - d.temperatura_externa) : 0;
      l1 = `Ext:${d.temperatura_externa.toFixed(1)}C D:${dif >= 0 ? '+' : ''}${dif.toFixed(1)}`;
      l2 = `WiFi:ON ${d.status}`;
    }
  }

  $('lcdLine1').textContent = pad16(l1);
  $('lcdLine2').textContent = pad16(l2);
  $('lcdBigLine1').textContent = pad16(l1);
  $('lcdBigLine2').textContent = pad16(l2);
}

function updateHardwarePinTable() {
  const d = state.latest;
  const sil = d.silenciado || state.localMuted;
  const pins = [
    { gpio: 'GPIO 4', comp: 'MQ-2 (AOUT)', mode: 'ADC 12-bit', val: `${d.gas_raw} (${d.gas_pct}%)` },
    { gpio: 'GPIO 5', comp: 'MQ-2 (DOUT)', mode: 'INPUT', val: d.gas_digital ? 'LOW (ALERTA GAS)' : 'HIGH (NORMAL)' },
    { gpio: 'GPIO 6', comp: 'Buzzer Ativo', mode: 'PWM / TONE', val: d.nivel_alerta === 0 ? 'OFF' : (sil ? 'SILENCIADO' : (d.nivel_alerta === 2 ? 'SIRENE 2.2kHz' : 'BIPE 1.1kHz')) },
    { gpio: 'GPIO 7', comp: 'DHT22 Temp', mode: 'ONE-WIRE', val: Number.isNaN(d.temperatura_interna) ? 'SEM LEITURA' : `${d.temperatura_interna.toFixed(1)} °C` },
    { gpio: 'GPIO 12', comp: 'LED Verde', mode: 'OUTPUT', val: d.nivel_alerta < 2 ? 'HIGH (LIGADO)' : 'LOW' },
    { gpio: 'GPIO 13', comp: 'LED Amarelo', mode: 'OUTPUT', val: d.nivel_alerta === 1 ? 'PISCANDO (700ms)' : 'LOW' },
    { gpio: 'GPIO 14', comp: 'LED Vermelho', mode: 'OUTPUT', val: d.nivel_alerta === 2 ? 'PISCANDO (200ms)' : 'LOW' },
    { gpio: 'GPIO 17', comp: 'Botao Silencio', mode: 'INPUT PULL-UP', val: `Tela LCD #${state.lcdPage + 1}` }
  ];

  $('hwPinTable').innerHTML = pins.map((p) => `
    <tr>
      <td><code>${p.gpio}</code></td>
      <td><strong>${p.comp}</strong></td>
      <td>${p.mode}</td>
      <td>${p.val}</td>
    </tr>
  `).join('');
}

function applyTelemetryFromPayload(rawPayload, topic, receivedAt) {
  let d;
  try {
    d = JSON.parse(rawPayload);
  } catch (_) {
    return;
  }
  if (!d || typeof d !== 'object' || (!('temperatura_interna' in d) && !('gas_pct' in d))) return;

  const tInt = Number(d.temperatura_interna);
  const tExt = Number(d.temperatura_externa);
  const gasPct = Number(d.gas_pct ?? 0);
  const gasRaw = d.gas_raw ?? Math.round((gasPct / 100) * 4095);
  const gasDigital = Boolean(d.gas_digital);
  const nivel = Number(d.nivel_alerta ?? 0);
  const status = String(d.status || 'OPERACAO NORMAL');
  const silenciado = Boolean(d.silenciado);

  if (nivel === 2 && state.latest.nivel_alerta !== 2) {
    state.localMuted = false; // RN04: escalonamento reativa alarme
  }

  state.latest = {
    dispositivo: d.dispositivo || 'sala-servidores-01',
    temperatura_interna: tInt,
    temperatura_externa: tExt,
    gas_pct: gasPct,
    gas_raw: gasRaw,
    gas_digital: gasDigital,
    nivel_alerta: nivel,
    status,
    silenciado
  };

  const validInt = !Number.isNaN(tInt) && tInt > -100;
  const validExt = !Number.isNaN(tExt) && tExt > -100;
  const effectiveMuted = silenciado || state.localMuted;

  $('heroDevice').textContent = state.latest.dispositivo;
  $('sidebarDeviceName').textContent = state.latest.dispositivo;
  $('heroStatus').textContent = status;
  $('heroLastUpdate').textContent = new Date(receivedAt).toLocaleTimeString('pt-BR');
  $('kpiTopicHint').textContent = topic;

  // Banner & Semaforo
  $('heroBanner').className = `hero-banner level-${nivel}`;
  $('ledVerde').className = 'led led-verde';
  $('ledAmarelo').className = 'led led-amarelo';
  $('ledVermelho').className = 'led led-vermelho';

  if (nivel === 0) {
    $('ledVerde').classList.add('on');
    $('heroSubtitle').textContent = 'Todos os racks operando dentro da faixa termica e atmosferica segura.';
    $('heroBuzzer').textContent = 'DESLIGADO';
  } else if (nivel === 1) {
    $('ledVerde').classList.add('on');
    $('ledAmarelo').classList.add('blink');
    $('heroSubtitle').textContent = 'Atencao: limite de aviso atingido. Verifique climatizacao ou sensores.';
    $('heroBuzzer').textContent = effectiveMuted ? 'SILENCIADO' : 'BIPE AVISO';
    playAlarmSound(1);
  } else {
    $('ledVermelho').classList.add('blink');
    $('heroSubtitle').textContent = 'EMERGENCIA CRITICA: acione imediatamente a equipe de infraestrutura!';
    $('heroBuzzer').textContent = effectiveMuted ? 'SILENCIADO' : 'SIRENE CRITICA';
    playAlarmSound(2);
  }

  // Temp Interna
  if (validInt) {
    state.tempMin = Math.min(state.tempMin, tInt);
    state.tempMax = Math.max(state.tempMax, tInt);
    $('kpiTempInt').textContent = tInt.toFixed(1);
    $('kpiTempStats').textContent = `Min: ${state.tempMin.toFixed(1)}°C | Max: ${state.tempMax.toFixed(1)}°C`;
    setGauge('gaugeTempArc', tInt / 50);

    const tBadge = $('kpiTempBadge');
    const tCard = $('tempCard');
    tCard.className = 'kpi-card';
    if (tInt >= 35) {
      tBadge.className = 'kpi-pill pill-danger';
      tBadge.textContent = 'CRITICO';
      tCard.classList.add('danger');
    } else if (tInt >= 27) {
      tBadge.className = 'kpi-pill pill-warn';
      tBadge.textContent = 'AVISO';
      tCard.classList.add('warn');
    } else {
      tBadge.className = 'kpi-pill';
      tBadge.textContent = 'NORMAL';
    }
  }

  // Temp Externa & Delta AC
  const delta = (validInt && validExt) ? (tInt - tExt) : NaN;
  const acFail = validInt && validExt && tInt >= 25 && delta >= 4;
  $('kpiTempExt').textContent = validExt ? tExt.toFixed(1) : '--.-';
  setGauge('gaugeExtArc', validExt ? tExt / 50 : 0);
  $('kpiDeltaText').textContent = Number.isNaN(delta) ? 'Delta termico: --' : `Delta termico: ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°C`;
  $('kpiDeltaBadge').className = `kpi-pill ${acFail ? 'pill-warn' : 'pill-cyan'}`;
  $('kpiDeltaBadge').textContent = acFail ? 'FALHA AC' : 'AC OK';

  // Gas MQ-2
  const pct = Math.max(0, Math.min(100, gasPct));
  $('kpiGasPct').textContent = String(pct);
  $('kpiGasRaw').textContent = `ADC RAW: ${gasRaw} / 4095`;
  setGauge('gaugeGasArc', pct / 100);
  const gCard = $('gasCard');
  gCard.className = 'kpi-card';
  const gDout = $('kpiGasDout');
  if (pct >= 80 || gasDigital) {
    gCard.classList.add('danger');
    gDout.className = 'kpi-pill pill-danger';
    gDout.textContent = 'DOUT: PERIGO';
  } else if (pct >= 60) {
    gCard.classList.add('warn');
    gDout.className = 'kpi-pill pill-warn';
    gDout.textContent = 'GAS ELEVADO';
  } else {
    gDout.className = 'kpi-pill';
    gDout.textContent = 'DOUT: NORMAL';
  }

  // Digital Twin Sala de Servidores
  const room = $('rackRoom');
  room.className = 'rack-room';
  if (nivel === 1) room.classList.add('heat-warn');
  if (nivel === 2) room.classList.add('heat-crit');
  $('twinSmokeOverlay').style.opacity = String(Math.min(0.85, pct / 100));
  $('twinAcStatus').textContent = acFail ? 'FALHA DETECTADA' : (nivel === 2 ? 'EMERGENCIA' : 'ESTAVEL');
  $('twinAcTemp').textContent = validInt ? `${tInt.toFixed(1)}°C` : '--.-°C';
  $('twinRack1Temp').textContent = validInt ? `${(tInt + 0.6).toFixed(1)}°C` : '--.-°C';
  $('twinRack2Temp').textContent = validInt ? `${(tInt - 0.3).toFixed(1)}°C` : '--.-°C';
  $('twinGasStatus').textContent = pct >= 80 ? `CRITICO (${pct}%)` : (pct >= 60 ? `ELEVADO (${pct}%)` : `LIMPO (${pct}%)`);

  ['twinFan1', 'twinFan2'].forEach((fid) => {
    $(fid).className = 'fan-ring' + (acFail ? ' stopped' : (nivel === 1 ? ' slow' : ''));
  });

  // Regras de Negocio (Aba 3)
  updateRuleCard('ruleRn01', 'ruleRn01Val', validInt && tInt >= 35 ? 'crit' : (validInt && tInt >= 27 ? 'warn' : 'ok'), validInt ? `${tInt.toFixed(1)}°C` : 'ERRO');
  updateRuleCard('ruleRn02', 'ruleRn02Val', (pct >= 80 || gasDigital) ? 'crit' : (pct >= 60 ? 'warn' : 'ok'), `${pct}% (${gasDigital ? 'DOUT!' : 'OK'})`);
  updateRuleCard('ruleRn03', 'ruleRn03Val', acFail ? 'warn' : 'ok', Number.isNaN(delta) ? 'SEM API' : `ΔT ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°C`);
  updateRuleCard('ruleRn04', 'ruleRn04Val', effectiveMuted ? 'warn' : 'ok', effectiveMuted ? 'SILENCIADO' : 'ARMADO');

  // Grafico
  if (validInt) {
    state.chartPoints.push({
      label: new Date(receivedAt).toLocaleTimeString('pt-BR', { minute: '2-digit', second: '2-digit' }),
      tInt,
      tExt: validExt ? tExt : tInt,
      gas: pct
    });
    if (state.chartPoints.length > 30) state.chartPoints.shift();
    drawChart();
  }

  // Incidentes
  if (nivel > 0) {
    const key = `${nivel}-${status}`;
    if (key !== state.lastAlertKey) {
      state.incidents.unshift({
        id: `inc-${Date.now()}`,
        time: receivedAt,
        nivel,
        status,
        temp: validInt ? `${tInt.toFixed(1)}°C` : 'ERR',
        gas: `${pct}%`,
        ack: false
      });
      renderIncidents();
    }
    state.lastAlertKey = key;
  } else {
    state.lastAlertKey = '';
  }

  updateLcdDisplays();
  updateHardwarePinTable();
}

function updateRuleCard(cardId, valId, level, text) {
  $(cardId).className = `rule-card ${level}`;
  $(valId).textContent = text;
}

// ==================== CENTRAL DE INCIDENTES ====================
function renderIncidents() {
  const filter = $('alertFilter').value;
  const openCount = state.incidents.filter((i) => !i.ack).length;
  $('badgeAlerts').textContent = String(openCount);

  // Mini feed na Visao Geral
  const mini = $('overviewAlertList');
  if (state.incidents.length === 0) {
    mini.innerHTML = '<div class="empty-state">Nenhum alerta disparado nesta sessao.</div>';
  } else {
    mini.innerHTML = state.incidents.slice(0, 3).map((inc) => `
      <div class="mini-alert-card lvl-${inc.nivel}">
        <strong>${inc.nivel === 2 ? 'CRITICO' : 'AVISO'} — ${escapeHtml(inc.status)}</strong>
        <span>${new Date(inc.time).toLocaleTimeString('pt-BR')} &bull; Temp ${inc.temp} &bull; Gas ${inc.gas}</span>
      </div>
    `).join('');
  }

  // Tabela completa
  const rows = state.incidents.filter((i) => filter === 'all' || String(i.nivel) === filter);
  const tbody = $('alertTableBody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-td">Nenhum incidente encontrado.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  rows.forEach((inc) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${new Date(inc.time).toLocaleTimeString('pt-BR')}</td>
      <td><span class="sev-pill sev-${inc.nivel}">${inc.nivel === 2 ? 'CRITICO' : 'AVISO'}</span></td>
      <td><strong>${escapeHtml(inc.status)}</strong></td>
      <td>${inc.temp}</td>
      <td>${inc.gas}</td>
      <td>${inc.ack ? 'Reconhecido' : 'Em aberto'}</td>
      <td><button class="btn btn-sm btn-glass" type="button">${inc.ack ? 'OK' : 'Reconhecer'}</button></td>
    `;
    tr.querySelector('button').addEventListener('click', () => {
      inc.ack = true;
      renderIncidents();
    });
    tbody.appendChild(tr);
  });
}

$('alertFilter').addEventListener('change', renderIncidents);
$('btnAckAll').addEventListener('click', () => {
  state.incidents.forEach((i) => (i.ack = true));
  renderIncidents();
  showToast('Todos os incidentes foram reconhecidos.', 'success');
});
$('btnClearAlerts').addEventListener('click', () => {
  state.incidents = [];
  state.lastAlertKey = '';
  renderIncidents();
});
$('btnTestCritical').addEventListener('click', () => {
  const payload = JSON.stringify({ ...PRESETS.critico, timestamp: Math.floor(Date.now() / 1000) });
  applyTelemetryFromPayload(payload, 'senai134/sala-servidores-01/telemetria', new Date().toISOString());
  showToast('Teste de emergencia critico disparado!', 'error');
});

// ==================== HARDWARE TWIN BUTTONS ====================
function pressPhysicalButton() {
  if (state.latest.nivel_alerta !== 0) {
    state.localMuted = !state.localMuted;
    showToast(state.localMuted ? 'Alarme silenciado via GPIO 17.' : 'Alarme sonoro reativado.');
  } else {
    state.lcdPage = (state.lcdPage + 1) % 2;
    showToast(`LCD alternado para Tela ${state.lcdPage + 1}.`);
  }
  updateLcdDisplays();
  updateHardwarePinTable();
}

$('btnPhysButton').addEventListener('click', pressPhysicalButton);
$('btnSimScreen').addEventListener('click', () => {
  state.lcdPage = (state.lcdPage + 1) % 2;
  updateLcdDisplays();
  updateHardwarePinTable();
});
$('btnSimMute').addEventListener('click', () => {
  state.localMuted = !state.localMuted;
  updateLcdDisplays();
  updateHardwarePinTable();
  showToast(state.localMuted ? 'Alarme silenciado.' : 'Alarme reativado.');
});

// ==================== GRAFICO PRO COM TOOLTIP ====================
function drawChart() {
  const canvas = $('liveChart');
  if (!canvas) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  const pad = { top: 20, right: 20, bottom: 32, left: 42 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  ctx.clearRect(0, 0, w, h);

  // Linhas de grade
  ctx.strokeStyle = 'rgba(148, 184, 235, 0.12)';
  ctx.lineWidth = 1;
  ctx.font = '11px Segoe UI, sans-serif';
  ctx.fillStyle = '#8FA8C9';

  for (let i = 0; i <= 4; i++) {
    const val = i * 25;
    const y = pad.top + plotH - (val / 100) * plotH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.stroke();
    ctx.fillText(String(val), 10, y + 4);
  }

  // Linha de limite critico 35C
  const yCrit = pad.top + plotH - (35 / 100) * plotH;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 30, 45, 0.45)';
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(pad.left, yCrit);
  ctx.lineTo(w - pad.right, yCrit);
  ctx.stroke();
  ctx.fillStyle = '#FF7B85';
  ctx.fillText('35°C Critico', w - 82, yCrit - 5);
  ctx.restore();

  const pts = state.chartPoints;
  state.chartCoords = [];
  if (pts.length < 2) {
    ctx.fillStyle = '#8FA8C9';
    ctx.font = '13px Segoe UI, sans-serif';
    ctx.fillText('Ative o Modo Simulador ou conecte na AWS para plotar em tempo real...', pad.left + 16, h / 2);
    return;
  }

  pts.forEach((p, idx) => {
    const x = pad.left + (idx / (pts.length - 1)) * plotW;
    state.chartCoords.push({
      x,
      yInt: pad.top + plotH - (Math.min(100, Math.max(0, p.tInt)) / 100) * plotH,
      yExt: pad.top + plotH - (Math.min(100, Math.max(0, p.tExt)) / 100) * plotH,
      yGas: pad.top + plotH - (Math.min(100, Math.max(0, p.gas)) / 100) * plotH,
      p
    });
  });

  function drawAreaLine(key, strokeColor, fillTop, dashed = false) {
    ctx.save();
    if (!dashed) {
      const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
      grad.addColorStop(0, fillTop);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.beginPath();
      state.chartCoords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c[key]) : ctx.lineTo(c.x, c[key])));
      ctx.lineTo(state.chartCoords[state.chartCoords.length - 1].x, pad.top + plotH);
      ctx.lineTo(state.chartCoords[0].x, pad.top + plotH);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.6;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.shadowColor = strokeColor;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    state.chartCoords.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c[key]) : ctx.lineTo(c.x, c[key])));
    ctx.stroke();
    ctx.restore();
  }

  drawAreaLine('yGas', '#FFB300', 'rgba(255, 179, 0, 0.16)', true);
  drawAreaLine('yExt', '#00E5FF', 'rgba(0, 229, 255, 0.14)', false);
  drawAreaLine('yInt', '#FF1E2D', 'rgba(227, 6, 19, 0.28)', false);

  // Eixo X
  ctx.fillStyle = '#8FA8C9';
  ctx.font = '10px Segoe UI, sans-serif';
  const step = Math.max(1, Math.floor(pts.length / 6));
  state.chartCoords.forEach((c, i) => {
    if (i % step === 0 || i === state.chartCoords.length - 1) {
      ctx.fillText(c.p.label, c.x - 14, h - 9);
    }
  });

  // Hover crosshair
  if (state.hoverIdx >= 0 && state.chartCoords[state.hoverIdx]) {
    const c = state.chartCoords[state.hoverIdx];
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(c.x, pad.top);
    ctx.lineTo(c.x, pad.top + plotH);
    ctx.stroke();
    ctx.restore();

    [
      [c.yInt, '#FF1E2D'],
      [c.yExt, '#00E5FF'],
      [c.yGas, '#FFB300']
    ].forEach(([cy, col]) => {
      ctx.beginPath();
      ctx.arc(c.x, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }
}

$('liveChart').addEventListener('mousemove', (e) => {
  if (state.chartCoords.length < 2) return;
  const rect = e.target.getBoundingClientRect();
  const mx = e.clientX - rect.left;

  let best = 0;
  let bestDist = Infinity;
  state.chartCoords.forEach((c, i) => {
    const d = Math.abs(c.x - mx);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });

  state.hoverIdx = best;
  drawChart();

  const c = state.chartCoords[best];
  const tip = $('chartTooltip');
  tip.classList.remove('hidden');
  tip.innerHTML = `
    <strong>${c.p.label}</strong>
    <div><span>Temp. Interna:</span><strong>${c.p.tInt.toFixed(1)}°C</strong></div>
    <div><span>Temp. Externa:</span><strong>${c.p.tExt.toFixed(1)}°C</strong></div>
    <div><span>Gas MQ-2:</span><strong>${c.p.gas}%</strong></div>
  `;
  const left = Math.min(rect.width - 175, Math.max(12, c.x + 14));
  tip.style.left = `${left}px`;
  tip.style.top = '18px';
});

$('liveChart').addEventListener('mouseleave', () => {
  state.hoverIdx = -1;
  $('chartTooltip').classList.add('hidden');
  drawChart();
});

$('btnResetChart').addEventListener('click', () => {
  state.chartPoints = [];
  state.tempMin = Infinity;
  state.tempMax = -Infinity;
  drawChart();
});

window.addEventListener('resize', drawChart);

// ==================== MODO SIMULADOR ====================
function toggleSimulator(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !state.simulating;
  state.simulating = next;

  const btn = $('btnSimulador');
  btn.classList.toggle('active', next);
  btn.textContent = next ? 'Parar Simulador' : 'Modo Simulador';

  if (next) {
    $('connBadge').className = 'status-pill simulating';
    $('connBadgeText').textContent = 'SIMULADOR NOC';
    $('sidebarEndpoint').textContent = 'Simulador interno SENAI (2s)';
    showToast('Modo Simulador NOC ativado!', 'success');

    let tick = 0;
    const emitFake = () => {
      tick++;
      let tInt = 22.8 + Math.sin(tick / 2.8) * 1.6;
      let tExt = 21.3 + Math.cos(tick / 4.5) * 0.5;
      let gas = Math.round(11 + Math.random() * 12);
      let nivel = 0;
      let status = 'OPERACAO NORMAL';

      if (tick % 8 === 0) {
        tInt = 26.8;
        tExt = 21.1;
        status = 'FALHA AC';
        nivel = 1;
      } else if (tick % 11 === 0) {
        tInt = 29.9;
        gas = 63;
        status = 'TEMP+GAS';
        nivel = 1;
      } else if (tick % 15 === 0) {
        tInt = 37.8;
        gas = 88;
        status = 'FOGO+CALOR';
        nivel = 2;
      }

      const payload = JSON.stringify({
        dispositivo: 'sala-servidores-01',
        temperatura_interna: Number(tInt.toFixed(1)),
        gas_pct: gas,
        gas_raw: Math.round((gas / 100) * 4095),
        gas_digital: gas >= 80,
        temperatura_externa: Number(tExt.toFixed(1)),
        nivel_alerta: nivel,
        status,
        silenciado: false,
        timestamp: Math.floor(Date.now() / 1000)
      });

      const entry = {
        id: `sim-${Date.now()}`,
        direction: 'in',
        topic: 'senai134/sala-servidores-01/telemetria',
        payload,
        qos: 0,
        receivedAt: new Date().toISOString()
      };
      state.messages.unshift(entry);
      if (state.messages.length > 250) state.messages.pop();
      registerMessageRate();
      renderConsole();
      applyTelemetryFromPayload(payload, entry.topic, entry.receivedAt);
    };

    emitFake();
    state.simTimer = setInterval(emitFake, 2000);
  } else {
    clearInterval(state.simTimer);
    state.simTimer = null;
    $('connBadge').className = `status-pill ${state.connected ? 'connected' : 'disconnected'}`;
    $('connBadgeText').textContent = state.connected ? 'AWS CONECTADO' : 'DESCONECTADO';
    showToast('Modo Simulador pausado.');
  }
}

$('btnSimulador').addEventListener('click', () => toggleSimulator());

// ==================== INICIALIZACAO ====================
loadPreset('normal');
updateLcdDisplays();
updateHardwarePinTable();
initWebSocket();
drawChart();