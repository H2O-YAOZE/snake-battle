const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

// ── 常量 ──────────────────────────────────────────────
const PORT = process.env.PORT || 3456;
const TICK_MS = 33;           // ~30 Hz 游戏逻辑
const SYNC_MS = 33;           // 30 Hz 状态同步（比原 50Hz 省 40% 带宽）
const WORLD_W = 3600;
const WORLD_H = 3600;
const FOOD_TARGET = 150;
const SNAKE_SPEED = 4;
const SEGMENT_GAP = 16;
const START_LEN = 6;
const ROUND_SEC = 360;        // 6 分钟一局（房主时间）
const LOBBY_SEC = 180;        // 最长等待 3 分钟（兜底），房主可随时提前开局
const SHRINK_START = 180;     // 第 180 秒（3分钟）开始缩圈
const XPARK_TARGET = 15;      // xpark 方块数量
const HOST_PASSWORD = 'chaojubian';

// ── 调色板 ────────────────────────────────────────────
const COLORS = [
  '#00d4ff','#ff6b6b','#51cf66','#ffd43b','#cc5de8',
  '#339af0','#f06595','#20c997','#ff922b','#845ef7',
  '#5c7cfa','#22b8cf','#e599f7','#ffa94d','#69db7c',
  '#ff8787','#74c0fc','#da77f2','#ffd8a8','#a9e34b',
];

// ── 游戏状态 ──────────────────────────────────────────
let state = {
  snakes: {},          // id → snake
  foods: [],
  powerups: [],
  xparks: [],          // xpark 方块
  phase: 'lobby',      // lobby | countdown | playing | ended
  phaseEnd: 0,
  round: 0,
  winners: {},         // id → wins
  hostPid: null,
  avatars: {},  // pid → base64 data URL
};

function findClient(pid) {
  for (const ws of wss.clients) {
    if (ws.pid === pid && ws.readyState === WebSocket.OPEN) return ws;
  }
  return null;
}

function ensureHost() {
  if (state.hostPid && findClient(state.hostPid)) return;
  // 房主掉线 → 找在场最久的玩家接管
  state.hostPid = null;
  let oldestWs = null;
  for (const ws of wss.clients) {
    if (ws.name && ws.readyState === WebSocket.OPEN) {
      if (!oldestWs || ws.pid < oldestWs.pid) oldestWs = ws;
    }
  }
  if (oldestWs) {
    state.hostPid = oldestWs.pid;
    try { oldestWs.send(JSON.stringify({ type: 'hostAssigned' })); } catch (e) {}
  }
  broadcastPlayerList();
}

// ── 工具函数 ──────────────────────────────────────────
const r = (a,b) => Math.random() * (b - a) + a;
const ri = (a,b) => Math.floor(r(a, b + 1));
const dist = (a,b) => Math.hypot(a.x - b.x, a.y - b.y);
const now = () => Date.now();

function idGen() {
  return 's' + now().toString(36) + ri(1000,9999);
}

// ── 蛇 ────────────────────────────────────────────────
function createSnake(id, name) {
  const x = r(300, WORLD_W - 300);
  const y = r(300, WORLD_H - 300);
  const dirs = [{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}];
  const dir = dirs[ri(0,3)];
  const segs = [];
  for (let i = 0; i < START_LEN; i++) {
    segs.push({ x: x - dir.x * i * SEGMENT_GAP, y: y - dir.y * i * SEGMENT_GAP });
  }
  return {
    id, name,
    color: COLORS[ri(0, COLORS.length - 1)],
    segments: segs,
    dir: { ...dir },
    alive: true,
    score: 0,
    kills: 0,
    length: START_LEN,
    boostUntil: 0,
    boostCooldownUntil: 0,
    shieldUntil: 0,
  };
}

// ── 食物 & 道具 ───────────────────────────────────────
function spawnFood(n = 1) {
  for (let i = 0; i < n; i++) {
    state.foods.push({
      x: r(60, WORLD_W - 60),
      y: r(60, WORLD_H - 60),
      type: Math.random() < 0.08 ? 'super' : 'normal',
    });
  }
}

function spawnPowerup() {
  if (state.powerups.length >= 10) return;
  const types = ['speed', 'shield', 'magnet', 'double', 'ghost', 'shrink'];
  state.powerups.push({
    x: r(120, WORLD_W - 120),
    y: r(120, WORLD_H - 120),
    type: types[ri(0, 5)],
    spawned: now(),
  });
}

function fillFood() {
  while (state.foods.length < FOOD_TARGET) spawnFood(1);
}

function spawnXpark() {
  state.xparks.push({
    x: r(120, WORLD_W - 120),
    y: r(120, WORLD_H - 120),
  });
}

function fillXparks() {
  while (state.xparks.length < XPARK_TARGET) spawnXpark();
}

// ── 缩圈（已禁用）────────────────────────────────────
function safeZone() {
  return null;
}

// ── 击杀播报 ──────────────────────────────────────────
let killFeed = []; // [{killer, victim, time}]

function addKillFeed(killerId, victimId) {
  const k = state.snakes[killerId];
  const v = state.snakes[victimId] || { name: '?' };
  killFeed.push({
    killer: k ? k.name : '毒圈',
    victim: v.name,
    time: now(),
  });
  if (killFeed.length > 20) killFeed.shift();
  broadcast({ type: 'killFeed', feed: killFeed.slice(-5) });
}

// ── 击杀 ──────────────────────────────────────────────
function killSnake(snake, killerId) {
  if (!snake.alive) return;
  snake.alive = false;
  // 掉落食物
  const head = snake.segments[0];
  const drop = Math.min(snake.length * 2, 60);
  for (let i = 0; i < drop; i++) {
    state.foods.push({
      x: head.x + r(-80, 80),
      y: head.y + r(-80, 80),
      type: 'normal',
    });
  }
  // 击杀者加分
  if (killerId && state.snakes[killerId] && state.snakes[killerId].alive) {
    state.snakes[killerId].kills++;
    state.snakes[killerId].score += Math.floor(snake.score * 0.3);
  }
  // 击杀播报
  if (killerId) addKillFeed(killerId, snake.id);
}

// ── 游戏主循环 ────────────────────────────────────────
function tick() {
  if (state.phase !== 'playing') return;

  const n = now();
  const alive = Object.values(state.snakes).filter(s => s.alive);
  const zone = safeZone();

  for (const s of alive) {
    // 速度：道具加速（1.6x, 12s）> 手动加速（1.5x, 5s, 8s CD）
    let spd = SNAKE_SPEED;
    if (s.boostUntil > n) {
      const manual = s.boostCooldownUntil > 0 && s.boostUntil > s.boostCooldownUntil - 3000;
      spd = manual ? SNAKE_SPEED * 1.5 : SNAKE_SPEED * 1.6;
    }
    s._boostEffect = s.boostUntil > n;

    const head = s.segments[0];
    const nh = { x: head.x + s.dir.x * spd, y: head.y + s.dir.y * spd };

    // 边界死亡
    if (nh.x < 10 || nh.x > WORLD_W - 10 || nh.y < 10 || nh.y > WORLD_H - 10) {
      killSnake(s, null);
      continue;
    }

    // 缩圈死亡
    if (zone && (nh.x < zone.x || nh.x > zone.x + zone.w || nh.y < zone.y || nh.y > zone.y + zone.h)) {
      killSnake(s, null);
      continue;
    }

    s.segments.unshift(nh);
    while (s.segments.length > s.length + 1) s.segments.pop();
    if (s.segments.length > 500) s.segments.length = 500;

    // 食物碰撞
    for (let i = state.foods.length - 1; i >= 0; i--) {
      const f = state.foods[i];
      if (dist(nh, f) < 20) {
        const val = f.type === 'super' ? 4 : 1;
        s.length += val;
        const mult = (s._doubleUntil > n) ? (s._doubleMult || 2) : 1;
        s.score += val * 15 * mult;
        state.foods.splice(i, 1);
      }
    }

    // xpark 碰撞 — 体长翻倍
    for (let i = state.xparks.length - 1; i >= 0; i--) {
      const xp = state.xparks[i];
      if (dist(nh, xp) < 30) {
        s.length = Math.min(s.length * 2, 2000);
        s.score += 50;
        state.xparks.splice(i, 1);
      }
    }

    // 道具碰撞
    for (let i = state.powerups.length - 1; i >= 0; i--) {
      const p = state.powerups[i];
      if (dist(nh, p) < 28) {
        if (p.type === 'speed') s.boostUntil = n + 12000;
        if (p.type === 'shield') s.shieldUntil = n + 12000;
        if (p.type === 'magnet') {
          for (const f of state.foods) {
            if (dist(nh, f) < 200) {
              f.x += (nh.x - f.x) * 0.5;
              f.y += (nh.y - f.y) * 0.5;
            }
          }
        }
        if (p.type === 'double') { s._doubleUntil = n + 15000; s._doubleMult = 2; }
        if (p.type === 'ghost') s._ghostUntil = n + 10000;
        if (p.type === 'shrink') {
          // 缩小效果：附近敌人缩 3 节
          for (const other of alive) {
            if (other.id !== s.id && dist(nh, other.segments[0]) < 250) {
              other.length = Math.max(6, other.length - 3);
            }
          }
        }
        state.powerups.splice(i, 1);
      }
    }
  }

  // 蛇-蛇碰撞
  const alive2 = Object.values(state.snakes).filter(s => s.alive);
  for (const s of alive2) {
    const head = s.segments[0];
    for (const o of alive2) {
      if (!o.alive) continue;
      const start = o.id === s.id ? 8 : 0; // 自己从第8段开始判（防自碰误判）
      for (let i = start; i < o.segments.length; i++) {
        if (dist(head, o.segments[i]) < 15) {
          if (s._ghostUntil > n) break; // 幽灵模式穿透
          if (s.shieldUntil > n) {
            s.shieldUntil = 0; // 护盾消耗
            break;
          }
          killSnake(s, o.id);
          break;
        }
      }
      if (!s.alive) break;
    }
  }

  fillFood();
  fillXparks();
  if (state.powerups.length < 6 && Math.random() < 0.03) spawnPowerup();

  // 检查结束 — 仅时间到或房主手动结束
  const elapsed = (n - state.phaseEnd + ROUND_SEC * 1000) / 1000;
  if (elapsed >= ROUND_SEC) {
    const remaining = Object.values(state.snakes).filter(s => s.alive);
    endRound();
  }
}

// ── 回合管理 ──────────────────────────────────────────
let _lobbyTimer = null;
let _roundTimer = null;

function startLobby() {
  clearTimeout(_lobbyTimer); clearTimeout(_roundTimer);
  state.phase = 'lobby';
  state.phaseEnd = now() + LOBBY_SEC * 1000;
  state.foods = [];
  state.powerups = [];
  state.xparks = [];
  for (const s of Object.values(state.snakes)) {
    const ns = createSnake(s.id, s.name);
    ns.color = s.color;
    state.snakes[s.id] = ns;
  }
  broadcast({ type: 'lobby', countdown: LOBBY_SEC, round: state.round });
  _lobbyCreated = now();
  _lobbyTimer = setTimeout(() => startRound(), LOBBY_SEC * 1000);
}

function startRound() {
  clearTimeout(_roundTimer);
  state.phase = 'playing';
  state.phaseEnd = now() + ROUND_SEC * 1000;
  state.foods = [];
  state.powerups = [];
  state.xparks = [];
  for (const s of Object.values(state.snakes)) {
    const ns = createSnake(s.id, s.name);
    ns.color = s.color;
    state.snakes[s.id] = ns;
  }
  fillFood();
  fillXparks();
  for (let i = 0; i < 4; i++) spawnPowerup();
  broadcast({ type: 'start', round: state.round });
}

function endRound() {
  state.phase = 'ended';
  const all = Object.values(state.snakes).sort((a, b) => b.score - a.score);
  const winner = all[0] || null;
  if (winner) {
    state.winners[winner.id] = (state.winners[winner.id] || 0) + 1;
  }
  const lb = all.map(s => ({ id: s.id, name: s.name, score: s.score, kills: s.kills, alive: s.alive }));
  broadcast({ type: 'roundEnd', winner: winner ? { id: winner.id, name: winner.name, score: winner.score } : null, leaderboard: lb });

  state.round++;
  _lobbyTimer = setTimeout(() => startLobby(), 15000);
}

// ── 广播 ──────────────────────────────────────────────
function broadcast(msg) {
  const raw = JSON.stringify(msg);
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.send(raw); } catch (e) {
        // 客户端在 readyState 检查和 send 之间断开 → 跳过
      }
    }
  }
}

function broadcastPlayerList() {
  const players = [];
  for (const ws of wss.clients) {
    if (ws.name && ws.readyState === WebSocket.OPEN) {
      players.push({ id: ws.pid, name: ws.name, isHost: ws.pid === state.hostPid });
    }
  }
  broadcast({ type: 'playerList', players });
}

function sendState() {
  if (state.phase !== 'playing') return;
  const n = now();
  const zone = safeZone();
  const payload = {
    type: 'state',
    timeLeft: Math.max(0, Math.ceil((state.phaseEnd - n) / 1000)),
    zone,
    snakes: Object.values(state.snakes).filter(s => s.alive).map(s => ({
      id: s.id, name: s.name, color: s.color,
      segments: s.segments.slice(0, 80),
      dir: s.dir, score: s.score, kills: s.kills, length: s.length,
      boost: s.boostUntil > n ? Math.ceil((s.boostUntil - n) / 1000) : (s.boostCooldownUntil > n ? -Math.ceil((s.boostCooldownUntil - n) / 1000) : 0),
      shield: s.shieldUntil > n,
      ghost: s._ghostUntil > n,
      double: s._doubleUntil > n,
    })),
    foods: state.foods.slice(0, 80),
    powerups: state.powerups,
    xparks: state.xparks,
    leaderboard: Object.values(state.snakes)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10)
      .map(s => ({ id: s.id, name: s.name, score: s.score, kills: s.kills })),
  };
  broadcast(payload);
}

// ── HTTP 服务器 ────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, 'public');
const server = http.createServer((req, res) => {
  let file = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  file = path.join(__dirname, 'public', file);

  // 路径穿越防护
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  };
  const ext = path.extname(file);

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
    } else {
      res.writeHead(200, { 'Content-Type': mime[ext] || 'text/plain' });
      res.end(data);
    }
  });
});

// ── WebSocket ──────────────────────────────────────────
const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
  const pid = idGen();
  ws.pid = pid;
  ws.name = '';
  ws.send(JSON.stringify({ type: 'welcome', id: pid }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    switch (msg.type) {
      case 'join': {
        const rawName = (msg.name || 'Player').slice(0, 12);
        // 敏感词过滤：投屏场景防社死
        if (/[艹操草肏]{1,2}[你尼\w]{0,2}[妈马吗玛]|傻[逼比屄]|[日艹肏][你尼\w]{0,2}[妈马吗玛]|[fF][uU][cC][kK]|[sS][hH][iI][tT]|[dD][aA][mM][nN]|nigger|faggot|妓女|婊子|脑残|去死|垃圾公司|垃圾企业|sb|cnm|nmsl/i.test(rawName)) {
          ws.send(JSON.stringify({ type: 'nameRejected', reason: '请使用文明昵称' }));
          break;
        }
        const nameExists = Object.values(state.snakes).some(
          s => s.name === rawName && s.alive !== false
        );
        if (nameExists) {
          ws.send(JSON.stringify({ type: 'nameTaken', name: rawName }));
          break;
        }
        ws.name = rawName;
        // 密码验证 → 房主
        const isHost = msg.password === HOST_PASSWORD && !state.hostPid;
        if (isHost) {
          state.hostPid = pid;
        }
        const snake = createSnake(pid, ws.name);
        state.snakes[pid] = snake;
        // 如果正在游戏中，立即复活
        if (state.phase === 'playing') {
          snake.alive = true;
        }
        ws.send(JSON.stringify({
          type: 'joined',
          id: pid,
          color: snake.color,
          phase: state.phase,
          countdown: state.phase === 'lobby' ? Math.ceil((state.phaseEnd - now()) / 1000) : 0,
          isHost: pid === state.hostPid,
          avatars: state.avatars,
        }));
        _lobbyCreated = now(); // 重置自动开局计时
        broadcast({ type: 'playerCount', count: wss.clients.size });
        broadcastPlayerList();
        break;
      }
      case 'forceStart': {
        if (pid !== state.hostPid || state.phase !== 'lobby') break;
        clearTimeout(_lobbyTimer);
        clearTimeout(_roundTimer);
        startRound();
        break;
      }
      case 'input': {
        const s = state.snakes[pid];
        if (!s || !s.alive || state.phase !== 'playing') break;
        const dirs = {
          up:    { x: 0, y:-1 },
          down:  { x: 0, y: 1 },
          left:  { x:-1, y: 0 },
          right: { x: 1, y: 0 },
          upLeft:    { x:-0.7071, y:-0.7071 },
          upRight:   { x: 0.7071, y:-0.7071 },
          downLeft:  { x:-0.7071, y: 0.7071 },
          downRight: { x: 0.7071, y: 0.7071 },
        };
        const nd = dirs[msg.dir];
        if (nd && !(nd.x === -s.dir.x && nd.y === -s.dir.y)) {
          s.dir = nd;
        }
        // 加速：按下触发 5 秒加速（8 秒冷却）
        if (msg.boost && s.boostCooldownUntil < now()) {
          s.boostUntil = now() + 5000;
          s.boostCooldownUntil = now() + 8000;
        }
        break;
      }
      case 'forceEnd': {
        if (pid !== state.hostPid || state.phase !== 'playing') break;
        endRound();
        break;
      }
      case 'avatar': {
        if (!ws.name || !msg.data) break;
        const raw = msg.data;
        // 服务端兜底：单张 > 50KB 拒（正常压缩后仅 ~3KB）
        if (raw.length > 51200) { ws.send(JSON.stringify({type:'avatarRejected',reason:'server: too large'})); break; }
        // 总存储 > 500KB 拒
        let total = raw.length;
        for (const v of Object.values(state.avatars)) total += v.length;
        if (total > 512000) { ws.send(JSON.stringify({type:'avatarRejected',reason:'server: storage full'})); break; }
        state.avatars[pid] = raw;
        broadcast({ type: 'avatarUpdate', pid, avatar: raw });
        break;
      }
      case 'ping': {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t }));
        break;
      }
    }
  });

  ws.on('close', () => {
    if (state.snakes[pid]) {
      delete state.snakes[pid];
    }
    delete state.avatars[pid];
    if (state.hostPid === pid) state.hostPid = null;
    ensureHost();
    broadcast({ type: 'playerCount', count: wss.clients.size });
    broadcastPlayerList();
  });
});

// ── 定时器 ────────────────────────────────────────────
setInterval(tick, TICK_MS);
setInterval(sendState, SYNC_MS);

let _lobbyCreated = 0;
// 等待阶段每秒同步倒计时，确保新加入的客户端看到正确时间
setInterval(() => {
  if (state.phase === 'lobby') {
    const left = Math.max(0, Math.ceil((state.phaseEnd - now()) / 1000));
    broadcast({ type: 'lobbyTick', countdown: left });
    // 兜底：有玩家但 60s 没人开局 → 自动开始（防止房主掉线卡死）
    const hasPlayers = Object.values(state.snakes).length > 0;
    if (hasPlayers && _lobbyCreated && now() - _lobbyCreated > 60000) {
      clearTimeout(_lobbyTimer);
      const sec = 3;
      state.phaseEnd = now() + sec * 1000;
      _lobbyTimer = setTimeout(() => startRound(), sec * 1000);
      broadcast({ type: 'lobby', countdown: sec, round: state.round });
      _lobbyCreated = 0;
    }
  }
}, 1000);

// ── 全局兜底：未捕获异常不杀进程 ──────────────────────
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err.message || err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

// ── 启动 ──────────────────────────────────────────────
state.round = 1;
startLobby();

server.listen(PORT, () => {
  console.log(`\n  🐍 Snake Battle Arena`);
  console.log(`  ────────────────────────`);
  console.log(`  Server : http://localhost:${PORT}`);
  console.log(`  Players: up to 50`);
  console.log(`  Round  : ${ROUND_SEC / 60} min\n`);
});
