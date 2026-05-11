# Snake Battle Arena — 游戏制作流程

## 技术选型

| 层 | 技术 | 理由 |
|---|---|---|
| 服务端 | Node.js + ws | 高并发 WebSocket，单文件 550 行 |
| 客户端 | 原生 Canvas + JS | 零框架依赖，极低带宽开销 |
| 进程管理 | pm2 | 崩溃自动重启、开机自启 |
| 部署 | 阿里云 ECS | 公网 IP，无平台限制 |

## 架构

```
浏览器                         服务器
  │                              │
  ├─ WebSocket ────────→  server.js (http + ws 同一端口)
  │    join / input             ├─ tick 循环 (66ms, ~15Hz)
  │    forceStart / forceEnd    ├─ sync 广播 (100ms, ~10Hz)
  │                              ├─ 碰撞检测 (蛇-蛇、边界、缩圈)
  │ ← state / playerList ────   ├─ 缩圈逻辑 (50s 后开始)
  │ ← killFeed / roundEnd       ├─ 道具系统 (6 种 powerup)
  │                              └─ 回合管理 (lobby→countdown→playing→ended)
```

## 核心机制

### 游戏循环
- **tick** 66ms（~15Hz）：移动、碰撞、食物/道具收集
- **state sync** 100ms（10Hz）：向所有客户端广播快照（蛇位置截断 80 段、食物截断 200 个）
- **lobby tick** 1s：等待阶段倒计时同步

### 碰撞系统
- 边界碰撞 → 死亡（世界 3600×3600）
- 蛇-蛇碰撞 → 击杀者加分（30% 积分转移）
- 缩圈碰撞 → 死亡（50s 后开始，easeIn 缩到 15%）
- 自碰判定从第 8 段开始（防误判）
- 幽灵模式（ghost）穿透、护盾消耗

### 道具系统 (6 种)
| 道具 | 效果 | 持续 |
|------|------|------|
| speed | 1.6× 速度 | 12s |
| shield | 免疫一次碰撞 | 12s |
| magnet | 吸引 200px 内食物 | 即时 |
| double | 食物 2× 积分 | 15s |
| ghost | 穿透其他蛇 | 10s |
| shrink | 附近敌人 -3 长度 | 即时 |

### 缩圈
- 第 50 秒开始，到 120 秒结束
- 使用 ease-in（progress²）让后期加速
- 缩到原始地图 15%

### 回合流程
```
lobby (180s max) → countdown (3s) → playing (120s) → ended (8s) → lobby...
```
- 房主可随时提前开局
- 60s 无人开局自动倒计时
- 结束时积分最高者获胜

## 客户端渲染

### 性能策略
- devicePixelRatio 上限 1.5（防高分屏 GPU 过载）
- 食物用 `fillRect` 替代 arc（减少 GPU 调用）
- 排行榜缓存比较（避免 innerHTML 重写）
- 蛇身体从尾到头画（头部在最上层）
- 视口剔除（屏幕外不绘制）

### 插值
- 客户端维护 prevGs + gs 双缓冲
- 100ms 内线性插值平滑过渡
- 头部预测因子 1.3× 补偿延迟

### 输入
- 8 方向：WASD/方向键 + 组合键（upLeft 等）
- 空格加速（消耗身体长度）
- 移动端：触屏滑动 8 方向 + 虚拟摇杆
- 80ms 持续发送 input loop

## 状态同步协议

### 服务端 → 客户端
| type | 内容 | 频率 |
|------|------|------|
| state | 蛇/食物/道具/排行榜/缩圈 | 100ms |
| playerList | 玩家列表+房主 | 变化时 |
| lobby/lobbyTick | 倒计时 | 1s |
| countdown | 开局倒计时 | 一次性 |
| killFeed | 击杀播报 | 击杀时 |
| roundEnd | 排行榜+冠军 | 回合结束 |

### 客户端 → 服务端
| type | 内容 |
|------|------|
| join | 昵称 |
| input | 方向+加速 |
| forceStart | 房主开局 |
| forceEnd | 房主结束 |
| ping | 延迟测量 |

## 关键数字
- 世界大小：3600×3600
- 食物目标：500 个
- 蛇速度：5 px/tick
- 最大蛇段：300
- 每段间距：16px
- 初始长度：6 段
- 一局最长：120 秒
