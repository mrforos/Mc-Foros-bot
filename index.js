"use strict";

const { addLog, getLogs } = require("./logger");
const mineflayer = require("mineflayer");
const { Movements, pathfinder, goals } = require("mineflayer-pathfinder");
const { GoalBlock } = goals;
const config = require("./settings.json");
const express = require("express");
const http = require("http");
const https = require("https");

// Apply optional Render environment overrides without exposing secrets in Git
const SERVER_HOST = process.env.MC_HOST || config.server.ip;
const SERVER_PORT = parseInt(process.env.MC_PORT, 10) || config.server.port;
const SERVER_VERSION =
  process.env.MC_VERSION !== undefined
    ? process.env.MC_VERSION
    : config.server.version;
const BOT_USERNAME = process.env.MC_USERNAME || config["bot-account"].username;
const AUTH_PASSWORD =
  process.env.MC_AUTH_PASSWORD ||
  (config.utils["auto-auth"] && config.utils["auto-auth"].password) ||
  "";

// ============================================================
// EXPRESS SERVER - Keep Render/Aternos alive
// ============================================================
const app = express();
app.use(express.json());
const PORT = parseInt(process.env.PORT, 10) || 5000;

let botState = {
  connected: false,
  lastActivity: Date.now(),
  reconnectAttempts: 0,
  startTime: Date.now(),
  errors: [],
  wasThrottled: false,
};

let bot = null;
let botRunning = true;
let isShuttingDown = false;
let activeIntervals = [];
let reconnectTimeoutId = null;
let connectionTimeoutId = null;
let isReconnecting = false;

app.get("/", (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>AFK Bot Dashboard</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" media="print" onload="this.media='all'"
              href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          body {
            font-family: 'Inter', -apple-system, sans-serif;
            background: #0d1117;
            color: #f0f6fc;
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            margin: 0;
            padding: 24px;
          }
          main { width: 100%; max-width: 420px; }
          header { margin-bottom: 24px; }
          header h1 { font-size: 26px; font-weight: 700; color: #f0f6fc; margin: 0; line-height: 1.2; }
          header p { font-size: 14px; color: #8b949e; margin: 6px 0 0; line-height: 1.5; }
          .status-section {
            border-radius: 12px; padding: 20px 24px; margin-bottom: 16px;
            display: flex; align-items: center; gap: 16px;
            transition: background 0.3s, border-color 0.3s;
          }
          .status-section.online  { background: #0d2218; border: 2px solid #238636; }
          .status-section.offline { background: #200d0d; border: 2px solid #da3633; }
          .status-icon {
            width: 44px; height: 44px; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            font-size: 20px; flex-shrink: 0; transition: background 0.3s;
          }
          .status-icon.online  { background: #238636; color: #ffffff; }
          .status-icon.offline { background: #da3633; color: #ffffff; }
          .status-label { font-size: 18px; font-weight: 700; line-height: 1.2; transition: color 0.3s; }
          .status-label.online  { color: #3fb950; }
          .status-label.offline { color: #f85149; }
          .status-detail { font-size: 13px; color: #8b949e; margin-top: 3px; }
          dl { margin: 0; }
          .stat-card {
            background: #161b22; border: 1px solid #21262d;
            border-radius: 10px; padding: 16px 20px; margin-bottom: 10px;
          }
          dt { font-size: 12px; color: #8b949e; font-weight: 600; margin-bottom: 4px; }
          dd { margin: 0; font-size: 17px; font-weight: 600; color: #f0f6fc; line-height: 1.3; }
          .stat-detail { margin: 4px 0 0; font-size: 11px; color: #6e7681; }
          .controls { margin-top: 8px; }
          .btn-grid { display: grid; gap: 10px; margin-bottom: 10px; }
          .btn-grid-2 { grid-template-columns: 1fr 1fr; }
          .btn-grid-1 { grid-template-columns: 1fr; }
          .btn-primary {
            min-height: 50px; border-radius: 10px; font-size: 15px; font-weight: 700;
            cursor: pointer; letter-spacing: 0.2px; transition: opacity 0.2s, filter 0.2s; font-family: inherit;
          }
          .btn-primary:hover  { filter: brightness(1.08); }
          .btn-primary:active { opacity: 0.85; }
          .btn-start { border: 2px solid #238636; background: #0d2218; color: #3fb950; }
          .btn-stop  { border: 2px solid #da3633; background: #200d0d; color: #f85149; }
          .btn-secondary {
            min-height: 44px; border-radius: 10px; border: 1px solid #21262d;
            background: #161b22; color: #8b949e; font-size: 13px; font-weight: 500;
            text-decoration: none; display: flex; align-items: center; justify-content: center;
            font-family: inherit; cursor: pointer; transition: opacity 0.2s;
          }
          .btn-secondary:hover { opacity: 0.85; }
          footer { margin-top: 20px; text-align: center; }
          footer p { font-size: 12px; color: #6e7681; margin: 0; }
        </style>
      </head>
      <body>
        <main role="main" aria-label="AFK Bot Dashboard">
          <header>
            <h1>AFK Bot Dashboard</h1>
            <p>Minecraft server bot · Live status</p>
          </header>
          <section id="status-section" role="status" aria-live="polite" aria-label="Bot connection status" class="status-section offline">
            <div id="status-icon" aria-hidden="true" class="status-icon offline">&#x2717;</div>
            <div>
              <div id="status-label" class="status-label offline">Connecting…</div>
              <div id="status-detail" class="status-detail">Establishing connection</div>
            </div>
          </section>
          <section aria-label="Bot statistics">
            <dl>
              <div class="stat-card">
                <dt>Uptime</dt>
                <dd id="uptime-text">—</dd>
                <p class="stat-detail">Time since server start</p>
              </div>
              <div class="stat-card">
                <dt>Coordinates</dt>
                <dd id="coords-text">Searching…</dd>
                <p class="stat-detail">Bot's current in-game position</p>
              </div>
              <div class="stat-card">
                <dt>Server address</dt>
                <dd>${SERVER_HOST}:${SERVER_PORT}</dd>
                <p class="stat-detail">Minecraft server hostname</p>
              </div>
            </dl>
          </section>
          <section class="controls" aria-label="Bot controls">
            <div class="btn-grid btn-grid-2">
              <button class="btn-primary btn-start" onclick="startBot()" aria-label="Start bot">Start bot</button>
              <button class="btn-primary btn-stop" onclick="stopBot()" aria-label="Stop bot">Stop bot</button>
            </div>
            <div class="btn-grid btn-grid-2">
              <a href="/tutorial" class="btn-secondary" aria-label="View setup guide">Setup guide</a>
              <a href="/logs" class="btn-secondary" aria-label="View bot logs">View logs</a>
            </div>
          </section>
          <footer>
            <p>Status updates every 5 seconds</p>
          </footer>
        </main>
        <script>
          function formatUptime(s) {
            const h = Math.floor(s / 3600);
            const m = Math.floor((s % 3600) / 60);
            const sec = s % 60;
            if (h > 0) return h + 'h ' + m + 'm ' + sec + 's';
            if (m > 0) return m + 'm ' + sec + 's';
            return sec + ' seconds';
          }
          async function update() {
            try {
              const r = await fetch('/health');
              const data = await r.json();
              const online = data.status === 'connected';
              document.getElementById('status-section').className = 'status-section ' + (online ? 'online' : 'offline');
              const icon = document.getElementById('status-icon');
              icon.className = 'status-icon ' + (online ? 'online' : 'offline');
              icon.textContent = online ? '✓' : '✗';
              const label = document.getElementById('status-label');
              label.className = 'status-label ' + (online ? 'online' : 'offline');
              label.textContent = online ? 'Connected' : 'Disconnected';
              document.getElementById('status-detail').textContent = online ? 'Bot is active on the server' : 'Attempting to reconnect';
              const uptimeEl = document.getElementById('uptime-text');
              if (uptimeEl) uptimeEl.textContent = formatUptime(data.uptime);
              const coordsEl = document.getElementById('coords-text');
              if (coordsEl) {
                if (data.coords) {
                  coordsEl.textContent = 'X ' + Math.floor(data.coords.x) + ', Y ' + Math.floor(data.coords.y) + ', Z ' + Math.floor(data.coords.z);
                } else {
                  coordsEl.textContent = 'Searching…';
                }
              }
            } catch (e) {
              const label = document.getElementById('status-label');
              label.className = 'status-label offline';
              label.textContent = 'Unreachable';
            }
          }
          async function startBot() {
            const r = await fetch('/start', { method: 'POST' });
            const data = await r.json();
            alert(data.success ? 'Bot started!' : data.msg);
            update();
          }
          async function stopBot() {
            const r = await fetch('/stop', { method: 'POST' });
            const data = await r.json();
            alert(data.success ? 'Bot stopped!' : data.msg);
            update();
          }
          setInterval(update, 5000);
          update();
        </script>
      </body>
    </html>
  `);
});

app.get("/tutorial", (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${config.name} - Render Setup Guide</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          body { font-family: -apple-system, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 40px 24px; }
          main { width: 100%; max-width: 560px; margin: 0 auto; }
          .back-btn {
            display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500;
            color: #8b949e; text-decoration: none; background: #161b22; border: 1px solid #21262d;
            border-radius: 8px; padding: 7px 14px; margin-bottom: 32px;
          }
          .step-card { background: #161b22; border: 1px solid #21262d; border-radius: 12px; padding: 24px; margin-bottom: 16px; }
          .step-title { font-size: 16px; font-weight: 700; color: #f0f6fc; margin: 0 0 12px; }
          ol { margin: 0; padding-left: 18px; color: #8b949e; font-size: 14px; line-height: 1.7; }
          code { background: #21262d; border: 1px solid #30363d; padding: 2px 6px; border-radius: 5px; color: #e6edf3; }
        </style>
      </head>
      <body>
        <main>
          <a href="/" class="back-btn">&#8592; Back to Dashboard</a>
          <h1>Render Setup Guide</h1>
          <div class="step-card">
            <h2 class="step-title">1. Configure Aternos</h2>
            <ol>
              <li>Install <strong>Paper/Bukkit</strong> on Aternos and enable <strong>Cracked</strong> mode.</li>
              <li>Install <code>ViaVersion</code>, <code>ViaBackwards</code>, and <code>ViaRewind</code>.</li>
            </ol>
          </div>
          <div class="step-card">
            <h2 class="step-title">2. Deploy as a Render Web Service</h2>
            <ol>
              <li>Push <code>package.json</code>, <code>.nvmrc</code>, <code>render.yaml</code>, <code>index.js</code>, <code>logger.js</code>, and <code>settings.json</code> to GitHub.</li>
              <li>Create a <strong>Web Service</strong> on Render (Node 22+).</li>
              <li>Build Command: <code>npm install && npm run build</code></li>
              <li>Start Command: <code>npm start</code></li>
              <li>Health Check Path: <code>/health</code></li>
            </ol>
          </div>
          <div class="step-card">
            <h2 class="step-title">3. Keep Free Tier Awake</h2>
            <ol>
              <li>Ping <code>https://your-service.onrender.com/ping</code> every 5–10 minutes using an external uptime monitor.</li>
            </ol>
          </div>
        </main>
      </body>
    </html>
  `);
});

app.get("/health", (req, res) => {
  res.status(200).json({
    status: botState.connected ? "connected" : "disconnected",
    uptime: Math.floor((Date.now() - botState.startTime) / 1000),
    coords: bot && bot.entity ? bot.entity.position : null,
    lastActivity: botState.lastActivity,
    reconnectAttempts: botState.reconnectAttempts,
    memoryUsage: Number((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)),
  });
});

app.get("/ping", (req, res) => res.status(200).send("pong"));

app.get("/logs", (req, res) => {
  const logs = getLogs();
  const escapeHTML = (str) =>
    str.replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[m]));

  res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <title>${config.name} - Logs</title>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          *, *::before, *::after { box-sizing: border-box; }
          body { font-family: -apple-system, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 40px 24px; }
          main { width: 100%; max-width: 760px; margin: 0 auto; }
          .back-btn {
            display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500;
            color: #8b949e; text-decoration: none; background: #161b22; border: 1px solid #21262d;
            border-radius: 8px; padding: 7px 14px; margin-bottom: 24px;
          }
          .log-card { background: #0d1117; border: 1px solid #21262d; border-radius: 12px; overflow: hidden; }
          .log-body { padding: 16px 18px; max-height: 540px; overflow-y: auto; font-family: monospace; font-size: 12.5px; line-height: 1.7; }
          .log-entry { display: block; padding: 1px 0; white-space: pre-wrap; word-break: break-all; }
          .log-entry.error { color: #ff7b72; }
          .log-entry.warn { color: #e3b341; }
          .log-entry.success { color: #3fb950; }
          .log-entry.control { color: #58a6ff; }
          .log-entry.default { color: #8b949e; }
          .console-row { display: flex; align-items: center; border-top: 1px solid #21262d; padding: 10px 18px; gap: 10px; }
          .console-input { flex: 1; background: transparent; border: none; outline: none; font-family: monospace; font-size: 12.5px; color: #e6edf3; }
          .console-send { background: #0d2218; border: 1px solid #238636; color: #3fb950; font-size: 12px; font-weight: 600; padding: 6px 14px; border-radius: 6px; cursor: pointer; }
        </style>
      </head>
      <body>
        <main>
          <a href="/" class="back-btn">&#8592; Back to Dashboard</a>
          <h1>Bot Logs (${logs.length})</h1>
          <div class="log-card">
            <div class="log-body" id="log-body">
              ${logs.length === 0
                ? '<div style="color:#484f58">No log entries yet.</div>'
                : logs.map((l) => {
                    const escaped = escapeHTML(l);
                    const lower = l.toLowerCase();
                    let cls = "default";
                    if (lower.includes("error") || lower.includes("fail")) cls = "error";
                    else if (lower.includes("warn")) cls = "warn";
                    else if (lower.includes("[control]") || lower.includes("[console]")) cls = "control";
                    else if (lower.includes("connect") || lower.includes("spawn")) cls = "success";
                    return '<span class="log-entry ' + cls + '">' + escaped + '</span>';
                  }).join("")}
            </div>
            <div class="console-row">
              <span style="color:#3fb950;font-family:monospace">&gt;</span>
              <input id="console-input" class="console-input" type="text" placeholder="Type /pos, /status, /help, or a chat message..." autocomplete="off">
              <button id="console-send" class="console-send">Send</button>
            </div>
          </div>
        </main>
        <script>
          const input = document.getElementById('console-input');
          const sendBtn = document.getElementById('console-send');
          const logBody = document.getElementById('log-body');
          if (logBody) logBody.scrollTop = logBody.scrollHeight;
          function sendCommand() {
            const cmd = input.value.trim();
            if (!cmd) return;
            input.value = '';
            fetch('/command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ command: cmd })
            }).then(() => location.reload());
          }
          sendBtn.addEventListener('click', sendCommand);
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCommand(); });
        </script>
      </body>
    </html>
  `);
});

app.post("/start", (req, res) => {
  if (botRunning) return res.json({ success: false, msg: "Already running" });
  botRunning = true;
  createBot();
  addLog("[Control] Bot started");
  res.json({ success: true });
});

app.post("/stop", (req, res) => {
  if (!botRunning) return res.json({ success: false, msg: "Already stopped" });
  botRunning = false;
  clearBotTimeouts();
  clearAllIntervals();
  if (bot) {
    try {
      bot.removeAllListeners();
      bot.end();
    } catch (_) {}
    bot = null;
  }
  botState.connected = false;
  addLog("[Control] Bot stopped");
  res.json({ success: true });
});

app.post("/command", (req, res) => {
  const cmd = ((req.body && req.body.command) || "").trim();
  if (!cmd) return res.json({ success: false, msg: "Empty command." });

  addLog(`[Console] > ${cmd}`);

  if (cmd === "/help") {
    const lines = [
      "Available commands:",
      "  /help          - Show this help message",
      "  /pos           - Show bot's current coordinates",
      "  /status        - Show bot connection status",
      "  /<anything>    - Send any Minecraft command directly",
      "  <text>         - Send plain chat (no slash needed)",
    ];
    lines.forEach((l) => addLog(`[Console] ${l}`));
    return res.json({ success: true, msg: lines.join("\n") });
  }

  if (cmd === "/pos" || cmd === "/coords") {
    const pos = bot && bot.entity ? bot.entity.position : null;
    const msg = pos
      ? `Position: X=${Math.floor(pos.x)}  Y=${Math.floor(pos.y)}  Z=${Math.floor(pos.z)}`
      : "Position unavailable (bot not spawned).";
    addLog(`[Console] ${msg}`);
    return res.json({ success: true, msg });
  }

  if (cmd === "/status") {
    const status = botState.connected ? "Connected" : "Disconnected";
    const uptime = Math.floor((Date.now() - botState.startTime) / 1000);
    const msg = `Status: ${status} | Uptime: ${uptime}s | Reconnects: ${botState.reconnectAttempts}`;
    addLog(`[Console] ${msg}`);
    return res.json({ success: true, msg });
  }

  if (!bot || typeof bot.chat !== "function") {
    const msg = bot
      ? "Bot is still connecting — try again in a moment."
      : "Bot is not running.";
    addLog(`[Console] ${msg}`);
    return res.json({ success: false, msg });
  }

  try {
    bot.chat(cmd);
    addLog(`[Console] Sent to server: ${cmd}`);
    return res.json({ success: true, msg: `Sent: ${cmd}` });
  } catch (err) {
    addLog(`[Console] Error: ${err.message}`);
    return res.json({ success: false, msg: err.message });
  }
});

// ============================================================
// HTTP SERVER STARTUP (Render-safe port binding)
// ============================================================
const server = app.listen(PORT, "0.0.0.0", () => {
  const addr = server.address();
  addLog(`[Server] HTTP server listening on 0.0.0.0:${addr ? addr.port : PORT}`);
});

server.on("error", (err) => {
  addLog(`[Server] Fatal HTTP server error: ${err.message}`);
  process.exit(1);
});

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${m}m ${s}s`;
}

// ============================================================
// SELF-PING - Drain response sockets cleanly
// ============================================================
const SELF_PING_INTERVAL = 5 * 60 * 1000;

function startSelfPing() {
  const renderUrl = process.env.RENDER_EXTERNAL_URL;
  if (!renderUrl) {
    addLog("[KeepAlive] RENDER_EXTERNAL_URL not set — self-ping disabled");
    return;
  }

  const timer = setInterval(() => {
    const protocol = renderUrl.startsWith("https") ? https : http;
    const req = protocol.get(`${renderUrl}/ping`, (res) => {
      res.resume();
    });
    req.setTimeout(10000, () => {
      req.destroy();
    });
    req.on("error", (err) => {
      addLog(`[KeepAlive] Self-ping failed: ${err.message}`);
    });
  }, SELF_PING_INTERVAL);
  timer.unref();
  addLog("[KeepAlive] Self-ping system started (every 5 min)");
}

startSelfPing();

// ============================================================
// MEMORY MONITORING
// ============================================================
const memoryTimer = setInterval(() => {
  const mem = process.memoryUsage();
  const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(2);
  addLog(`[Memory] Heap: ${heapMB} MB`);
}, 5 * 60 * 1000);
memoryTimer.unref();

// ============================================================
// RECONNECTION & TIMEOUT MANAGEMENT
// ============================================================
let lastDiscordSend = 0;
const DISCORD_RATE_LIMIT_MS = 5000;

function clearBotTimeouts() {
  if (reconnectTimeoutId) {
    clearTimeout(reconnectTimeoutId);
    reconnectTimeoutId = null;
  }
  if (connectionTimeoutId) {
    clearTimeout(connectionTimeoutId);
    connectionTimeoutId = null;
  }
}

function clearAllIntervals() {
  addLog(`[Cleanup] Clearing ${activeIntervals.length} intervals`);
  activeIntervals.forEach((id) => clearInterval(id));
  activeIntervals = [];
}

function addInterval(callback, delay) {
  const id = setInterval(callback, delay);
  activeIntervals.push(id);
  return id;
}

function getReconnectDelay() {
  if (botState.wasThrottled) {
    botState.wasThrottled = false;
    const throttleDelay = 60000 + Math.floor(Math.random() * 60000);
    addLog(`[Bot] Throttle detected - extended delay: ${throttleDelay / 1000}s`);
    return throttleDelay;
  }

  const baseDelay = config.utils["auto-reconnect-delay"] || 3000;
  const maxDelay = config.utils["max-reconnect-delay"] || 30000;
  const delay = Math.min(
    baseDelay * Math.pow(2, botState.reconnectAttempts),
    maxDelay,
  );
  const jitter = Math.floor(Math.random() * 2000);
  return delay + jitter;
}

function createBot() {
  if (isShuttingDown || !botRunning) return;
  if (isReconnecting) {
    addLog("[Bot] Already reconnecting, skipping...");
    return;
  }

  if (bot) {
    clearAllIntervals();
    try {
      bot.removeAllListeners();
      bot.end();
    } catch (e) {
      addLog("[Cleanup] Error ending previous bot:", e.message);
    }
    bot = null;
  }

  addLog("[Bot] Creating bot instance...");
  addLog(`[Bot] Connecting to ${SERVER_HOST}:${SERVER_PORT}`);

  try {
    const botVersion =
      SERVER_VERSION && String(SERVER_VERSION).trim() !== ""
        ? String(SERVER_VERSION).trim()
        : false;

    const createBotInstance = (versionOption) =>
      mineflayer.createBot({
        username: BOT_USERNAME,
        password: config["bot-account"].password || undefined,
        auth: config["bot-account"].type,
        host: SERVER_HOST,
        port: SERVER_PORT,
        version: versionOption,
        hideErrors: false,
        checkTimeoutInterval: 600000,
      });

    try {
      bot = createBotInstance(botVersion);
    } catch (versionErr) {
      if (botVersion !== false) {
        addLog(
          `[Bot] Version "${botVersion}" failed (${versionErr.message}) — falling back to auto-detect`,
        );
        bot = createBotInstance(false);
      } else {
        throw versionErr;
      }
    }

    bot.loadPlugin(pathfinder);

    clearBotTimeouts();
    connectionTimeoutId = setTimeout(() => {
      if (!botState.connected && !isShuttingDown) {
        addLog("[Bot] Connection timeout - no spawn received");
        if (bot) {
          try {
            bot.removeAllListeners();
            bot.end();
          } catch (_) {}
          bot = null;
        }
        scheduleReconnect();
      }
    }, 150000);

    let spawnHandled = false;

    bot.once("spawn", () => {
      if (spawnHandled) return;
      spawnHandled = true;

      clearBotTimeouts();
      botState.connected = true;
      botState.lastActivity = Date.now();
      botState.reconnectAttempts = 0;
      isReconnecting = false;

      addLog(`[Bot] [+] Successfully spawned on server! (Version: ${bot.version})`);
      if (
        config.discord &&
        config.discord.events &&
        config.discord.events.connect
      ) {
        sendDiscordWebhook(`[+] **Connected** to \`${SERVER_HOST}\``, 0x4ade80);
      }

      let mcData = null;
      try {
        mcData = require("minecraft-data")(bot.version);
      } catch (e) {
        addLog("[Modules] minecraft-data lookup failed:", e.message);
      }

      let defaultMove = null;
      if (mcData) {
        defaultMove = new Movements(bot, mcData);
        defaultMove.allowFreeMotion = false;
        defaultMove.canDig = false;
        defaultMove.liquidCost = 1000;
        defaultMove.fallDamageCost = 1000;
      } else {
        addLog(`[Modules] No minecraft-data for ${bot.version}; pathfinder modules skipped`);
      }

      initializeModules(bot, mcData, defaultMove);

      setTimeout(() => {
        if (bot && botState.connected && config.server["try-creative"]) {
          bot.chat("/gamemode creative");
          addLog("[INFO] Attempted to set creative mode (requires OP)");
        }
      }, 3000);

      bot.on("messagestr", (message) => {
        if (
          message.includes("commands.gamemode.success.self") ||
          message.includes("Set own game mode to Creative Mode")
        ) {
          addLog("[INFO] Bot is now in Creative Mode.");
        }
      });
    });

    bot.on("kicked", (reason) => {
      const kickReason =
        typeof reason === "object" ? JSON.stringify(reason) : reason;
      addLog(`[Bot] Kicked: ${kickReason}`);
      botState.connected = false;
      botState.errors.push({ type: "kicked", reason: kickReason, time: Date.now() });
      clearAllIntervals();

      const reasonStr = String(kickReason).toLowerCase();
      if (
        reasonStr.includes("throttl") ||
        reasonStr.includes("wait before reconnect") ||
        reasonStr.includes("too fast")
      ) {
        addLog("[Bot] Throttle kick detected - using extended reconnect delay");
        botState.wasThrottled = true;
      }

      if (
        config.discord &&
        config.discord.events &&
        config.discord.events.disconnect
      ) {
        sendDiscordWebhook(`[!] **Kicked**: ${kickReason}`, 0xff0000);
      }
    });

    bot.on("end", (reason) => {
      addLog(`[Bot] Disconnected: ${reason || "Unknown reason"}`);
      botState.connected = false;
      clearAllIntervals();
      spawnHandled = false;

      if (
        config.discord &&
        config.discord.events &&
        config.discord.events.disconnect
      ) {
        sendDiscordWebhook(`[-] **Disconnected**: ${reason || "Unknown"}`, 0xf87171);
      }

      if (!isShuttingDown && botRunning) {
        scheduleReconnect();
      }
    });

    bot.on("error", (err) => {
      const msg = err.message || "";
      addLog(`[Bot] Error: ${msg}`);
      botState.errors.push({ type: "error", message: msg, time: Date.now() });
    });
  } catch (err) {
    addLog(`[Bot] Failed to create bot: ${err.message}`);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  if (isShuttingDown || !botRunning) return;
  if (config.utils["auto-reconnect"] === false) {
    addLog("[Bot] Auto-reconnect is disabled in settings.json");
    return;
  }

  clearBotTimeouts();

  if (isReconnecting) {
    addLog("[Bot] Reconnect already scheduled, skipping duplicate.");
    return;
  }

  isReconnecting = true;
  botState.reconnectAttempts++;

  const delay = getReconnectDelay();
  addLog(`[Bot] Reconnecting in ${delay / 1000}s (attempt #${botState.reconnectAttempts})`);

  reconnectTimeoutId = setTimeout(() => {
    reconnectTimeoutId = null;
    isReconnecting = false;
    createBot();
  }, delay);
}

// ============================================================
// MODULE INITIALIZATION
// ============================================================
function initializeModules(bot, mcData, defaultMove) {
  addLog("[Modules] Initializing all modules...");

  if (config.utils["auto-auth"] && config.utils["auto-auth"].enabled && AUTH_PASSWORD) {
    let authHandled = false;
    const tryAuth = (type) => {
      if (authHandled || !bot || !botState.connected) return;
      authHandled = true;
      if (type === "register") {
        bot.chat(`/register ${AUTH_PASSWORD} ${AUTH_PASSWORD}`);
        addLog("[Auth] Detected register prompt - sent /register");
      } else {
        bot.chat(`/login ${AUTH_PASSWORD}`);
        addLog("[Auth] Detected login prompt - sent /login");
      }
    };

    bot.on("messagestr", (message) => {
      if (authHandled) return;
      const msg = message.toLowerCase();
      if (msg.includes("/register") || msg.includes("register ")) {
        tryAuth("register");
      } else if (msg.includes("/login") || msg.includes("login ")) {
        tryAuth("login");
      }
    });

    setTimeout(() => {
      if (!authHandled && bot && botState.connected) {
        addLog("[Auth] Sending /login failsafe");
        bot.chat(`/login ${AUTH_PASSWORD}`);
        authHandled = true;
      }
    }, 10000);
  }

  if (config.utils["chat-messages"] && config.utils["chat-messages"].enabled) {
    const messages = config.utils["chat-messages"].messages || [];
    if (messages.length > 0) {
      if (config.utils["chat-messages"].repeat) {
        let i = 0;
        addInterval(() => {
          if (bot && botState.connected) {
            bot.chat(messages[i]);
            botState.lastActivity = Date.now();
            i = (i + 1) % messages.length;
          }
        }, (config.utils["chat-messages"]["repeat-delay"] || 120) * 1000);
      } else {
        messages.forEach((msg, idx) => {
          setTimeout(() => {
            if (bot && botState.connected) bot.chat(msg);
          }, idx * 1000);
        });
      }
    }
  }

  if (
    defaultMove &&
    config.position &&
    config.position.enabled &&
    !(config.movement && config.movement["circle-walk"] && config.movement["circle-walk"].enabled)
  ) {
    bot.pathfinder.setMovements(defaultMove);
    bot.pathfinder.setGoal(
      new GoalBlock(config.position.x, config.position.y, config.position.z),
    );
    addLog("[Position] Navigating to configured position...");
  }

  if (config.utils["anti-afk"] && config.utils["anti-afk"].enabled) {
    addInterval(() => {
      if (!bot || !botState.connected) return;
      try {
        bot.swingArm();
      } catch (_) {}
    }, 10000 + Math.floor(Math.random() * 50000));

    addInterval(() => {
      if (!bot || !botState.connected) return;
      try {
        bot.setQuickBarSlot(Math.floor(Math.random() * 9));
      } catch (_) {}
    }, 30000 + Math.floor(Math.random() * 90000));

    if (config.utils["anti-afk"].sneak) {
      try {
        if (typeof bot.setControlState === "function")
          bot.setControlState("sneak", true);
      } catch (_) {}
    }
  }

  if (config.movement && config.movement.enabled !== false) {
    if (
      defaultMove &&
      config.movement["circle-walk"] &&
      config.movement["circle-walk"].enabled
    ) {
      startCircleWalk(bot, defaultMove);
    }
    if (
      config.movement["random-jump"] &&
      config.movement["random-jump"].enabled &&
      !(config.movement["circle-walk"] && config.movement["circle-walk"].enabled)
    ) {
      startRandomJump(bot);
    }
    if (config.movement["look-around"] && config.movement["look-around"].enabled) {
      startLookAround(bot);
    }
  }

  if (config.modules.avoidMobs && !config.modules.combat) {
    avoidMobs(bot);
  }
  if (config.modules.combat) {
    combatModule(bot);
  }
  if (config.modules.beds) {
    bedModule(bot);
  }
  if (config.modules.chat) {
    chatModule(bot);
  }

  addLog("[Modules] All modules initialized!");
}

function startCircleWalk(bot, defaultMove) {
  const radius = config.movement["circle-walk"].radius;
  let angle = 0;
  let lastPathTime = 0;

  addInterval(() => {
    if (!bot || !botState.connected || !bot.entity || !bot.entity.position) return;
    const now = Date.now();
    if (now - lastPathTime < 2000) return;
    lastPathTime = now;
    try {
      const x = bot.entity.position.x + Math.cos(angle) * radius;
      const z = bot.entity.position.z + Math.sin(angle) * radius;
      bot.pathfinder.setMovements(defaultMove);
      bot.pathfinder.setGoal(
        new GoalBlock(Math.floor(x), Math.floor(bot.entity.position.y), Math.floor(z)),
      );
      angle += Math.PI / 4;
      botState.lastActivity = Date.now();
    } catch (e) {
      addLog("[CircleWalk] Error:", e.message);
    }
  }, config.movement["circle-walk"].speed);
}

function startRandomJump(bot) {
  addInterval(() => {
    if (!bot || !botState.connected || typeof bot.setControlState !== "function") return;
    try {
      bot.setControlState("jump", true);
      setTimeout(() => {
        if (bot && typeof bot.setControlState === "function")
          bot.setControlState("jump", false);
      }, 300);
      botState.lastActivity = Date.now();
    } catch (e) {
      addLog("[RandomJump] Error:", e.message);
    }
  }, config.movement["random-jump"].interval);
}

function startLookAround(bot) {
  addInterval(() => {
    if (!bot || !botState.connected) return;
    try {
      const yaw = Math.random() * Math.PI * 2 - Math.PI;
      const pitch = (Math.random() * Math.PI) / 2 - Math.PI / 4;
      bot.look(yaw, pitch, false);
      botState.lastActivity = Date.now();
    } catch (e) {
      addLog("[LookAround] Error:", e.message);
    }
  }, config.movement["look-around"].interval);
}

function avoidMobs(bot) {
  const safeDistance = 5;
  addInterval(() => {
    if (!bot || !botState.connected || !bot.entity || !bot.entity.position || typeof bot.setControlState !== "function") return;
    try {
      const entities = Object.values(bot.entities).filter(
        (e) => e.type === "mob" || (e.type === "player" && e.username !== bot.username),
      );
      for (const e of entities) {
        if (!e.position) continue;
        if (bot.entity.position.distanceTo(e.position) < safeDistance) {
          bot.setControlState("back", true);
          setTimeout(() => {
            if (bot && typeof bot.setControlState === "function")
              bot.setControlState("back", false);
          }, 500);
          break;
        }
      }
    } catch (e) {
      addLog("[AvoidMobs] Error:", e.message);
    }
  }, 2000);
}

function combatModule(bot) {
  let lastAttackTime = 0;
  let lockedTarget = null;
  let lockedTargetExpiry = 0;

  bot.on("physicsTick", () => {
    if (!bot || !botState.connected || !bot.entity || !bot.entity.position) return;
    if (!config.combat["attack-mobs"]) return;

    const now = Date.now();
    if (now - lastAttackTime < 620) return;

    try {
      if (
        lockedTarget &&
        now < lockedTargetExpiry &&
        bot.entities[lockedTarget.id] &&
        lockedTarget.position
      ) {
        if (bot.entity.position.distanceTo(lockedTarget.position) < 4) {
          bot.attack(lockedTarget);
          lastAttackTime = now;
          return;
        }
        lockedTarget = null;
      }

      const mobs = Object.values(bot.entities).filter(
        (e) => e.type === "mob" && e.position && bot.entity.position.distanceTo(e.position) < 4,
      );
      if (mobs.length > 0) {
        lockedTarget = mobs[0];
        lockedTargetExpiry = now + 3000;
        bot.attack(lockedTarget);
        lastAttackTime = now;
      }
    } catch (e) {
      addLog("[Combat] Error:", e.message);
    }
  });

  bot.on("health", () => {
    if (!config.combat["auto-eat"]) return;
    try {
      if (bot.food < 14) {
        const food = bot.inventory.items().find((i) => i.foodPoints && i.foodPoints > 0);
        if (food) {
          bot
            .equip(food, "hand")
            .then(() => bot.consume())
            .catch((e) => addLog("[AutoEat] Error:", e.message));
        }
      }
    } catch (e) {
      addLog("[AutoEat] Error:", e.message);
    }
  });
}

function bedModule(bot) {
  let isTryingToSleep = false;

  addInterval(async () => {
    if (!bot || !botState.connected || !bot.time) return;
    if (!config.beds["place-night"]) return;

    try {
      const isNight = bot.time.timeOfDay >= 12500 && bot.time.timeOfDay <= 23500;
      if (isNight && !isTryingToSleep) {
        const bedBlock = bot.findBlock({
          matching: (block) => block.name.includes("bed"),
          maxDistance: 8,
        });
        if (bedBlock) {
          isTryingToSleep = true;
          try {
            await bot.sleep(bedBlock);
            addLog("[Bed] Sleeping...");
          } catch (_) {
          } finally {
            isTryingToSleep = false;
          }
        }
      }
    } catch (e) {
      isTryingToSleep = false;
      addLog("[Bed] Error:", e.message);
    }
  }, 10000);
}

function chatModule(bot) {
  bot.on("chat", (username, message) => {
    if (!bot || username === bot.username) return;
    try {
      if (
        config.discord &&
        config.discord.enabled &&
        config.discord.events &&
        config.discord.events.chat
      ) {
        sendDiscordWebhook(`💬 **${username}**: ${message}`, 0x7289da);
      }
      if (config.chat && config.chat.respond) {
        const lowerMsg = message.toLowerCase();
        if (lowerMsg.includes("hello") || lowerMsg.includes("hi")) {
          bot.chat(`Hello, ${username}!`);
        }
        if (message.startsWith("!tp ")) {
          const target = message.split(" ")[1];
          if (target) bot.chat(`/tp ${target}`);
        }
      }
    } catch (e) {
      addLog("[Chat] Error:", e.message);
    }
  });
}

// ============================================================
// DISCORD WEBHOOK INTEGRATION
// ============================================================
function sendDiscordWebhook(content, color = 0x0099ff) {
  if (
    !config.discord ||
    !config.discord.enabled ||
    !config.discord.webhookUrl ||
    config.discord.webhookUrl.includes("YOUR_DISCORD")
  ) {
    return;
  }

  const now = Date.now();
  if (now - lastDiscordSend < DISCORD_RATE_LIMIT_MS) return;
  lastDiscordSend = now;

  const urlParts = new URL(config.discord.webhookUrl);
  const isHttps = urlParts.protocol === "https:";
  const protocol = isHttps ? https : http;

  const payload = JSON.stringify({
    username: config.name,
    embeds: [
      {
        description: content,
        color,
        timestamp: new Date().toISOString(),
        footer: { text: "Slobos AFK Bot" },
      },
    ],
  });

  const options = {
    hostname: urlParts.hostname,
    port: urlParts.port || (isHttps ? 443 : 80),
    path: urlParts.pathname + urlParts.search,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload, "utf8"),
    },
  };

  const req = protocol.request(options, (res) => {
    res.resume();
  });
  req.on("error", (e) => {
    addLog(`[Discord] Error sending webhook: ${e.message}`);
  });
  req.write(payload);
  req.end();
}

// ============================================================
// CRASH RECOVERY & GRACEFUL RENDER SHUTDOWN
// ============================================================
function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  addLog(`[System] ${signal} received — shutting down cleanly for Render...`);
  clearBotTimeouts();
  clearAllIntervals();

  if (bot) {
    try {
      bot.removeAllListeners();
      bot.end();
    } catch (_) {}
    bot = null;
  }

  server.close(() => {
    process.exit(0);
  });

  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

process.on("uncaughtException", (err) => {
  const msg = err.message || "Unknown";
  addLog(`[FATAL] Uncaught Exception: ${msg}`);
  botState.errors.push({ type: "uncaught", message: msg, time: Date.now() });
  if (botState.errors.length > 100) botState.errors = botState.errors.slice(-50);

  clearAllIntervals();
  botState.connected = false;
  if (isReconnecting) {
    isReconnecting = false;
    clearBotTimeouts();
  }
  setTimeout(() => scheduleReconnect(), 5000);
});

process.on("unhandledRejection", (reason) => {
  const msg = String(reason);
  addLog(`[FATAL] Unhandled Rejection: ${msg}`);
  botState.errors.push({ type: "rejection", message: msg, time: Date.now() });
  if (botState.errors.length > 100) botState.errors = botState.errors.slice(-50);

  if (!isReconnecting) {
    clearAllIntervals();
    botState.connected = false;
    if (bot) {
      try {
        bot.end();
      } catch (_) {}
      bot = null;
    }
    scheduleReconnect();
  }
});

// ============================================================
// START THE BOT
// ============================================================
addLog("=".repeat(50));
addLog("  Minecraft AFK Bot v2.6 - Render-Fixed Edition");
addLog("=".repeat(50));
addLog(`Server: ${SERVER_HOST}:${SERVER_PORT}`);
addLog(`Version: ${SERVER_VERSION || "auto-detect"}`);
addLog(`Auto-Reconnect: ${config.utils["auto-reconnect"] ? "Enabled" : "Disabled"}`);
addLog("=".repeat(50));

createBot();
