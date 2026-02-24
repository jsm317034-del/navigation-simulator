/*
  Navigation Simulator (PC Ver.)
  - Vanilla HTML5 Canvas port of the original React/Vite project.
  - Keeps the same gameplay logic and visuals as closely as practical without external deps.
*/
(() => {
  "use strict";

  // --- Constants & Config (from original) ---
  const WORLD_W = 6000;
  const WORLD_H = 4000;
  const SWT_R = 22;
  const SWT_ACCEL = 1400;
  const SWT_ACCEL_DASH = 2400;
  const SWT_MAXSPD = 600;
  const SWT_MAXSPD_DASH = 900;
  const SWT_DRAG = 3.8;
  const FUEL_MAX = 100;
  const FUEL_IDLE = 0.4;
  const FUEL_MOVE = 1.2;
  const FUEL_DASH = 3.5;
  const FUEL_REFILL_RATE = 55;
  const SCORE_PER_DELIVERY = 100;
  const TARGET_SCORE = 1000;
  const PSC_R = 20;
  const PSC_FIXED_SPEED = 200;
  const PSC_TURN = 4.0;
  const PSC_RESPAWN_MS = 3000;
  const ROCK_BASE = 40;
  const ROCK_R_MIN = 50;
  const ROCK_R_MAX = 120;
  const ZONE_R = 100;
  const COLLISION_ZONE_R = 85;
  const RADAR_RANGE = 2200;
  const DOUBLE_TAP_DELAY = 300;

  const WEATHER_TYPES = ["FOG", "TYPHOON", "CURRENT", "RAIN", "SNOW"];
  const FOG_VISION_RADIUS = 450;
  const RAIN_VISION_RADIUS = 550;
  const SNOW_VISION_RADIUS = 350;
  const TYPHOON_PULL = 1000;
  const CURRENT_PUSH = 400;

  // --- DOM ---
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d", { alpha: false });

  const menuEl = document.getElementById("menu");
  const startBtn = document.getElementById("startBtn");
  const gameoverEl = document.getElementById("gameover");
  const retryBtn = document.getElementById("retryBtn");

  const hudEl = document.getElementById("hud");
  const scoreEl = document.getElementById("score");
  const targetEl = document.getElementById("target");
  const cargoChip = document.getElementById("cargoChip");
  const cargoText = document.getElementById("cargoText");
  const dashChip = document.getElementById("dashChip");

  const fogWarn = document.getElementById("fogWarn");

  const toastEl = document.getElementById("toast");
  const toastInner = document.getElementById("toastInner");

  const resultTitle = document.getElementById("resultTitle");
  const resultReason = document.getElementById("resultReason");
  const finalScoreEl = document.getElementById("finalScore");
  const finalTimeEl = document.getElementById("finalTime");

  const audioBtn = document.getElementById("audioBtn");
  const audioIcon = document.getElementById("audioIcon");

  targetEl.textContent = String(TARGET_SCORE);

  // --- Helpers ---
  const rand = (a, b) => a + Math.random() * (b - a);
  const rint = (a, b) => Math.floor(rand(a, b + 1));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const hypot = Math.hypot;

  const circleHit = (ax, ay, ar, bx, by, br) => {
    const dx = ax - bx, dy = ay - by;
    return (dx * dx + dy * dy) <= (ar + br) * (ar + br);
  };

  const placeRandomPoint = (avoid, minGap, tries = 1000) => {
    for (let i = 0; i < tries; i++) {
      const x = rand(200, WORLD_W - 200);
      const y = rand(200, WORLD_H - 200);
      let ok = true;
      for (const a of avoid) {
        const rr = (a.r || 0) + minGap;
        const dx = x - a.x, dy = y - a.y;
        if (dx * dx + dy * dy < rr * rr) { ok = false; break; }
      }
      if (ok) return { x, y };
    }
    return { x: rand(200, WORLD_W - 200), y: rand(200, WORLD_H - 200) };
  };

  // --- UI state (no React) ---
  let gameState = "MENU"; // MENU | PLAYING | GAME_OVER
  let score = 0;
  let fuel = FUEL_MAX;
  let isLoaded = false;
  let reason = "";
  let finalTime = 0;
  let audioEnabled = true;
  let toast = { msg: "", until: 0 };
  let isFoggy = false;

  const showToast = (msg, ms = 1500) => {
    toast = { msg, until: performance.now() + ms };
    toastInner.textContent = msg;
    toastEl.hidden = false;
  };

  const updateUI = () => {
    // overlays
    menuEl.hidden = gameState !== "MENU";
    gameoverEl.hidden = gameState !== "GAME_OVER";
    hudEl.hidden = gameState !== "PLAYING";

    if (gameState === "PLAYING") {
      scoreEl.textContent = String(score);
      cargoChip.dataset.off = String(!isLoaded);
      cargoText.textContent = isLoaded ? "Cargo Secured" : "Empty Hull";
      dashChip.hidden = !game.isDashActive;
      fogWarn.hidden = !isFoggy;
    } else {
      fogWarn.hidden = true;
    }

    // toast
    if (performance.now() < toast.until) {
      toastEl.hidden = false;
      toastInner.textContent = toast.msg;
    } else {
      toastEl.hidden = true;
    }

    // audio icon
    audioIcon.textContent = audioEnabled ? "🔊" : "🔇";

    if (gameState === "GAME_OVER") {
      const success = score >= TARGET_SCORE;
      resultTitle.textContent = success ? "SUCCESS" : "FAILED";
      resultTitle.classList.toggle("success", success);
      resultReason.textContent = reason;
      finalScoreEl.textContent = String(score);
      const mm = Math.floor(finalTime / 60);
      const ss = String(Math.floor(finalTime % 60)).padStart(2, "0");
      finalTimeEl.textContent = `${mm}:${ss}`;
    }
  };

  // --- Audio (from original) ---
  const audio = {
    ctx: null,
    masterGain: null,
    bgmLoop: false,
  };

  const initAudio = () => {
    if (audio.ctx) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const masterGain = ctx.createGain();
    masterGain.connect(ctx.destination);
    audio.ctx = ctx;
    audio.masterGain = masterGain;
    audio.bgmLoop = false;
  };

  const playSound = (freq, type, duration, vol = 0.1, slide = 0) => {
    if (!audio.ctx || !audio.masterGain || !audioEnabled || audio.ctx.state === "suspended") return;
    const osc = audio.ctx.createOscillator();
    const g = audio.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audio.ctx.currentTime);
    if (slide !== 0) osc.frequency.exponentialRampToValueAtTime(slide, audio.ctx.currentTime + duration);
    g.gain.setValueAtTime(vol, audio.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.ctx.currentTime + duration);
    osc.connect(g);
    g.connect(audio.masterGain);
    osc.start();
    osc.stop(audio.ctx.currentTime + duration);
  };

  const playBGM = () => {
    if (audio.bgmLoop) return;
    audio.bgmLoop = true;
    const notes = [130.81, 0, 155.56, 174.61, 130.81, 0, 155.56, 174.61];
    let step = 0;
    const playTick = () => {
      if (!audio.bgmLoop) return;
      if (audio.ctx && audio.masterGain && audioEnabled && audio.ctx.state !== "suspended") {
        const f = notes[step % notes.length];
        if (f > 0) {
          const osc = audio.ctx.createOscillator();
          const g = audio.ctx.createGain();
          osc.type = "square";
          osc.frequency.setValueAtTime(f, audio.ctx.currentTime);
          g.gain.setValueAtTime(0.02, audio.ctx.currentTime);
          g.gain.exponentialRampToValueAtTime(0.0001, audio.ctx.currentTime + 0.1);
          osc.connect(g);
          g.connect(audio.masterGain);
          osc.start();
          osc.stop(audio.ctx.currentTime + 0.12);
        }
      }
      step++;
      setTimeout(playTick, 150);
    };
    playTick();
  };

  // --- Game state (ported from original gameRef) ---
  const game = {
    player: { x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, r: SWT_R, fuel: FUEL_MAX, loaded: false },
    loadZone: { x: 0, y: 0, r: ZONE_R },
    disZone: { x: 0, y: 0, r: ZONE_R },
    fuelZone: { x: 0, y: 0, r: ZONE_R },
    rocks: [],
    pscs: [],
    respawnQueue: [],
    camera: { x: 0, y: 0 },
    keys: new Set(),
    keyLastTap: {},
    isDashActive: false,
    particles: [],
    trail: [],
    screenShake: 0,
    gameStartTime: 0,
    lastT: 0,
    score: 0,
    fogIntensity: 0,
    weatherIntensity: 0,
    weatherType: "NONE",
    typhoonPos: { x: 0, y: 0 },
    currentDir: { x: 1, y: 0 },
    weatherTimer: 0,
    weatherCooldown: 0,
  };

  const spawnPSC = () => {
    const edge = rint(0, 3);
    let x = 0, y = 0;
    if (edge === 0) { x = 30; y = rand(50, WORLD_H - 50); }
    else if (edge === 1) { x = WORLD_W - 30; y = rand(50, WORLD_H - 50); }
    else if (edge === 2) { x = rand(50, WORLD_W - 50); y = 30; }
    else { x = rand(50, WORLD_W - 50); y = WORLD_H - 30; }
    game.pscs.push({ x, y, vx: 0, vy: 0, r: PSC_R });
  };

  const createRock = (x, y, r) => {
    const vertices = [];
    const count = rint(6, 10);
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const dist = r * rand(0.8, 1.2);
      vertices.push({ x: Math.cos(ang) * dist, y: Math.sin(ang) * dist });
    }
    return { x, y, r, vertices };
  };

  const regenStage = (isInitial = false) => {
    if (isInitial) {
      game.pscs = [];
      game.respawnQueue = [];
      game.weatherType = "NONE";
      game.weatherTimer = performance.now();
    }
    const playerBuffer = { x: game.player.x, y: game.player.y, r: 500 };

    const pL = placeRandomPoint([playerBuffer], 800);
    game.loadZone.x = pL.x; game.loadZone.y = pL.y;

    const pD = placeRandomPoint([playerBuffer, { x: pL.x, y: pL.y, r: ZONE_R }], 1000);
    game.disZone.x = pD.x; game.disZone.y = pD.y;

    const pB = placeRandomPoint([playerBuffer, { x: pL.x, y: pL.y, r: ZONE_R }, { x: pD.x, y: pD.y, r: ZONE_R }], 700);
    game.fuelZone.x = pB.x; game.fuelZone.y = pB.y;

    game.rocks = [];
    const rockCount = ROCK_BASE + Math.floor(game.score / 100) * 3;
    for (let i = 0; i < rockCount; i++) {
      const rr = rand(ROCK_R_MIN, ROCK_R_MAX);
      const avoid = [
        { x: game.player.x, y: game.player.y, r: 400 },
        { x: game.loadZone.x, y: game.loadZone.y, r: 250 },
        { x: game.disZone.x, y: game.disZone.y, r: 250 },
        { x: game.fuelZone.x, y: game.fuelZone.y, r: 250 }
      ];
      const p = placeRandomPoint(avoid, 180, 2000);
      game.rocks.push(createRock(p.x, p.y, rr));
    }

    const targetCount = 1 + Math.floor(game.score / 200);
    while (game.pscs.length + game.respawnQueue.length < targetCount) spawnPSC();
  };

  const initWorld = () => {
    game.score = 0;
    game.player = { x: WORLD_W * 0.5, y: WORLD_H * 0.5, vx: 0, vy: 0, r: SWT_R, fuel: FUEL_MAX, loaded: false };
    game.particles = [];
    game.trail = [];
    game.screenShake = 0;
    game.fogIntensity = 0;
    game.weatherType = "NONE";
    game.weatherTimer = performance.now();

    score = 0;
    fuel = FUEL_MAX;
    isLoaded = false;
    isFoggy = false;

    regenStage(true);
    updateUI();
  };

  const startGame = () => {
    initAudio();
    if (audio.ctx && audio.ctx.state === "suspended") audio.ctx.resume();

    gameState = "PLAYING";
    game.gameStartTime = performance.now();
    game.lastT = performance.now();
    playBGM();
    updateUI();
  };

  const emitParticles = (x, y, count, type) => {
    for (let i = 0; i < count; i++) {
      let vx = 0, vy = 0, life = 0, color = "", size = 0;
      if (type === "wake") {
        vx = rand(-5, 5); vy = rand(-5, 5); life = rand(0.6, 1.2);
        color = `rgba(255, 255, 255, ${rand(0.4, 0.7)})`; size = rand(3, 8);
      } else if (type === "explosion") {
        const ang = rand(0, Math.PI * 2); const spd = rand(30, 200);
        vx = Math.cos(ang) * spd; vy = Math.sin(ang) * spd; life = rand(0.5, 1.5);
        const isSmoke = Math.random() < 0.3;
        color = isSmoke ? "#444444" : (Math.random() > 0.5 ? "#ff4400" : "#ffaa00");
        size = isSmoke ? rand(8, 16) : rand(3, 8);
      } else if (type === "bubble") {
        vx = rand(-10, 10); vy = rand(-20, -50); life = rand(1, 2);
        color = "rgba(200, 240, 255, 0.3)"; size = rand(1, 4);
      } else if (type === "fuel") {
        const ang = rand(0, Math.PI * 2); const spd = rand(10, 50);
        vx = Math.cos(ang) * spd; vy = Math.sin(ang) * spd; life = rand(0.5, 1.0);
        color = "#f59e0b"; size = rand(2, 6);
      } else if (type === "neon") {
        vx = rand(-20, 20); vy = rand(-20, 20); life = rand(0.3, 0.6);
        color = Math.random() > 0.5 ? "#10b981" : "#3b82f6"; size = rand(1, 3);
      } else if (type === "rain") {
        vx = 100; vy = 600; life = rand(0.5, 1.0);
        color = "rgba(150, 180, 255, 0.6)"; size = rand(1, 2);
      } else if (type === "snow") {
        vx = rand(-20, 20); vy = rand(50, 100); life = rand(2, 4);
        color = "rgba(255, 255, 255, 0.8)"; size = rand(2, 4);
      }
      game.particles.push({ x, y, vx, vy, life, maxLife: life, color, size, type });
    }
  };

  // --- Rendering (ported; compacted but same behavior) ---
  const drawOcean = (vw, vh, now) => {
    let baseColor = "#001a33";
    if (game.weatherType === "FOG" || game.weatherType === "RAIN") baseColor = "#000810";
    if (game.weatherType === "SNOW") baseColor = "#001020";

    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, vw, vh);

    const skyGrad = ctx.createLinearGradient(0, 0, 0, vh);
    let skyColor = "rgba(100, 200, 255, 0.1)";
    if (game.weatherType === "RAIN") skyColor = "rgba(50, 50, 100, 0.2)";
    if (game.weatherType === "SNOW") skyColor = "rgba(200, 220, 255, 0.2)";
    skyGrad.addColorStop(0, skyColor);
    skyGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, vw, vh);

    if (game.weatherIntensity > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${game.weatherIntensity * 0.5})`;
      ctx.fillRect(0, 0, vw, vh);
    }

    const drawWaveLayer = (color, speed, amplitude, frequency, ySpacing, opacity) => {
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      const t = now * 0.001 * speed;

      for (let y = 0; y < vh + ySpacing; y += ySpacing) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        for (let x = 0; x <= vw; x += 40) {
          const wx = x + t * 40;
          const waveY = y + Math.sin(wx * frequency + t) * amplitude;
          ctx.lineTo(x, waveY);
        }
        ctx.lineTo(vw, y + ySpacing);
        ctx.lineTo(0, y + ySpacing);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    };

    const intensity = game.weatherIntensity;
    const op = 0.18 * (1 - intensity * 0.4);

    drawWaveLayer("rgba(30, 64, 175, 0.22)", 0.8, 10, 0.012, 140, op);
    drawWaveLayer("rgba(59, 130, 246, 0.16)", 1.2, 14, 0.015, 170, op * 0.9);
    drawWaveLayer("rgba(14, 116, 144, 0.14)", 1.6, 18, 0.018, 210, op * 0.8);

    // Specular highlights
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = "rgba(255,255,255,1)";
    for (let i = 0; i < 30; i++) {
      const x = (i * 220 + (now * 0.06)) % (vw + 220) - 110;
      const y = (i * 130 + (now * 0.03)) % (vh + 130) - 65;
      ctx.beginPath();
      ctx.ellipse(x, y, 60, 10, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const drawPier = (r, now, accent) => {
    // Pier base
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    const wave = Math.sin(now * 0.004) * 8;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72 + wave, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  const drawLoadZone = (z, now, pierceFog = false) => {
    ctx.save(); ctx.translate(z.x, z.y);
    const pulse = 1 + Math.sin(now * 0.005) * 0.12;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, z.r);
    grad.addColorStop(0, pierceFog ? "rgba(59,130,246,0.7)" : "rgba(59,130,246,0.5)");
    grad.addColorStop(1, "rgba(59,130,246,0)");
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, z.r * pulse, 0, Math.PI * 2); ctx.fill();

    if (Math.random() < 0.1) emitParticles(z.x + rand(-z.r, z.r), z.y + rand(-z.r, z.r), 1, "neon");

    drawPier(z.r, now, "#3b82f6");

    // Simplified industrial silhouette
    ctx.fillStyle = "#1e293b"; ctx.strokeStyle = "#3b82f6"; ctx.lineWidth = 3;
    ctx.fillRect(-50, 0, 60, 50); ctx.strokeRect(-50, 0, 60, 50);
    ctx.fillRect(20, -20, 40, 70); ctx.strokeRect(20, -20, 40, 70);

    ctx.restore();
    ctx.fillStyle = "#3b82f6"; ctx.textAlign = "center"; ctx.font = "bold 20px Montserrat";
    ctx.shadowBlur = 10; ctx.shadowColor = "#3b82f6";
    ctx.fillText("LOAD", z.x, z.y + z.r + 40);
    ctx.shadowBlur = 0;
  };

  const drawDischargeZone = (z, now, pierceFog = false) => {
    ctx.save(); ctx.translate(z.x, z.y);
    const pulse = 1 + Math.sin(now * 0.005) * 0.12;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, z.r);
    grad.addColorStop(0, pierceFog ? "rgba(16,185,129,0.7)" : "rgba(16,185,129,0.5)");
    grad.addColorStop(1, "rgba(16,185,129,0)");
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, z.r * pulse, 0, Math.PI * 2); ctx.fill();

    if (Math.random() < 0.1) emitParticles(z.x + rand(-z.r, z.r), z.y + rand(-z.r, z.r), 1, "neon");

    drawPier(z.r, now, "#10b981");

    ctx.fillStyle = "#1e293b"; ctx.strokeStyle = "#10b981"; ctx.lineWidth = 3;
    ctx.fillRect(-10, -60, 20, 100); ctx.strokeRect(-10, -60, 20, 100);
    ctx.fillRect(20, -40, 15, 80); ctx.strokeRect(20, -40, 15, 80);
    ctx.fillRect(-55, 10, 40, 40); ctx.strokeRect(-55, 10, 40, 40);

    ctx.restore();
    ctx.fillStyle = "#10b981"; ctx.textAlign = "center"; ctx.font = "bold 20px Montserrat";
    ctx.shadowBlur = 10; ctx.shadowColor = "#10b981";
    ctx.fillText("DISCH", z.x, z.y + z.r + 40);
    ctx.shadowBlur = 0;
  };

  const drawFuelZone = (z, now, pierceFog = false) => {
    ctx.save(); ctx.translate(z.x, z.y);
    const pulse = 1 + Math.sin(now * 0.004) * 0.1;
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, z.r);
    grad.addColorStop(0, pierceFog ? "rgba(245,158,11,0.7)" : "rgba(245,158,11,0.5)");
    grad.addColorStop(1, "rgba(245,158,11,0)");
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, z.r * pulse, 0, Math.PI * 2); ctx.fill();

    if (Math.random() < 0.1) emitParticles(z.x + rand(-z.r, z.r), z.y + rand(-z.r, z.r), 1, "fuel");

    drawPier(z.r, now, "#f59e0b");

    ctx.fillStyle = "#1e293b"; ctx.strokeStyle = "#f59e0b"; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 50, 40, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillRect(-40, -50, 30, 40); ctx.strokeRect(-40, -50, 30, 40);

    ctx.restore();
    ctx.fillStyle = "#f59e0b"; ctx.textAlign = "center"; ctx.font = "bold 20px Montserrat";
    ctx.shadowBlur = 10; ctx.shadowColor = "#f59e0b";
    ctx.fillText("BUNKER", z.x, z.y + z.r + 40);
    ctx.shadowBlur = 0;
  };

  const drawRock = (r) => {
    ctx.save(); ctx.translate(r.x, r.y);
    ctx.beginPath();
    ctx.moveTo(r.vertices[0].x, r.vertices[0].y);
    for (let i = 1; i < r.vertices.length; i++) ctx.lineTo(r.vertices[i].x, r.vertices[i].y);
    ctx.closePath();
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r.r);
    grad.addColorStop(0, "#334155");
    grad.addColorStop(1, "#0f172a");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  };

  const drawShip = (x, y, vx, vy, r, label, isPlayer, isDashing, now, isGhost) => {
    ctx.save();
    ctx.translate(x, y);
    const ang = hypot(vx, vy) > 5 ? Math.atan2(vy, vx) : -Math.PI / 2;
    ctx.rotate(ang);

    if (isGhost) {
      ctx.beginPath();
      ctx.moveTo(r * 1.6, 0);
      ctx.lineTo(-r, -r);
      ctx.lineTo(-r, r);
      ctx.closePath();
      ctx.fillStyle = "rgba(100, 200, 255, 0.8)";
      ctx.shadowBlur = 15;
      ctx.shadowColor = "#00ffff";
      ctx.fill();
      ctx.restore();
      return;
    }

    if (hypot(vx, vy) > 20) {
      const enginePulse = 1 + Math.sin(now * 0.02) * 0.3;
      const engineGrad = ctx.createRadialGradient(-r * 1.2, 0, 0, -r * 1.2, 0, r * enginePulse);
      engineGrad.addColorStop(0, isPlayer ? "#3b82f6" : "#ef4444");
      engineGrad.addColorStop(1, "transparent");
      ctx.fillStyle = engineGrad;
      ctx.beginPath();
      ctx.arc(-r * 1.2, 0, r * enginePulse, 0, Math.PI * 2);
      ctx.fill();
    }

    if (isDashing && hypot(vx, vy) > 100) {
      ctx.beginPath();
      ctx.moveTo(-r * 1.5, -r * 0.4);
      ctx.lineTo(-r * 3.5, 0);
      ctx.lineTo(-r * 1.5, r * 0.4);
      ctx.fillStyle = "rgba(255, 150, 0, 0.9)";
      ctx.fill();
    }

    const shipColor = isPlayer ? "#ffffff" : "#ef4444";

    ctx.beginPath();
    ctx.moveTo(r * 1.8, 0);
    ctx.bezierCurveTo(r * 1.2, -r * 0.9, -r * 0.8, -r * 0.9, -r * 1.5, -r * 0.6);
    ctx.lineTo(-r * 1.5, r * 0.6);
    ctx.bezierCurveTo(-r * 0.8, r * 0.9, r * 1.2, r * 0.9, r * 1.8, 0);
    ctx.closePath();
    ctx.fillStyle = shipColor;
    ctx.fill();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.ellipse(r * 0.8, 0, r * 0.4, r * 0.25, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.3)";
    ctx.stroke();

    if (isPlayer && game.player.loaded) {
      ctx.fillStyle = "#f39c12";
      ctx.shadowBlur = 10;
      ctx.shadowColor = "#f39c12";
      ctx.fillRect(-r * 0.8, -r * 0.5, r * 0.6, r * 1.0);
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#d35400";
      ctx.strokeRect(-r * 0.8, -r * 0.5, r * 0.6, r * 1.0);
    }

    ctx.restore();

    if (label) {
      ctx.fillStyle = "#fff";
      ctx.textAlign = "center";
      ctx.font = "bold 12px Montserrat";
      ctx.fillText(label, x, y - r - 25);
    }
  };

  const drawFuelGauge = (vw, vh) => {
    // HUD fuel ring + bar, bottom-left
    const p = game.player;
    const fx = 40, fy = vh - 40;

    const pct = clamp(p.fuel / FUEL_MAX, 0, 1);
    let col = "#10b981";
    if (pct <= 0.2) col = "#ef4444";
    else if (pct <= 0.5) col = "#f59e0b";

    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect?.(16, vh - 78, 230, 56, 16);
    if (ctx.roundRect) {
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(16, vh - 78, 230, 56);
      ctx.strokeRect(16, vh - 78, 230, 56);
    }

    // bar
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(64, vh - 52, 160, 10);
    ctx.fillStyle = col;
    ctx.fillRect(64, vh - 52, 160 * pct, 10);

    // label
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.font = "bold 12px Montserrat";
    ctx.textAlign = "left";
    ctx.fillText("FUEL", 64, vh - 58);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = "bold 11px Montserrat";
    ctx.fillText(`${Math.max(0, Math.round(p.fuel))}%`, 200, vh - 58);

    // ring icon
    ctx.strokeStyle = col;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(fx, fy, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.15)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(fx, fy, 18, -Math.PI / 2 + Math.PI * 2 * pct, -Math.PI / 2 + Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  };

  const drawRadar = (vw, vh) => {
    // mini radar, bottom-right
    const size = 170;
    const pad = 22;
    const x0 = vw - size - pad;
    const y0 = vh - size - pad;

    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x0, y0, size, size, 18);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(x0, y0, size, size);
      ctx.strokeRect(x0, y0, size, size);
    }

    const cx = x0 + size / 2;
    const cy = y0 + size / 2;

    // rings
    ctx.strokeStyle = "rgba(59,130,246,0.25)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (size * 0.15) * i, 0, Math.PI * 2);
      ctx.stroke();
    }

    // scan line
    const ang = (performance.now() * 0.002) % (Math.PI * 2);
    ctx.strokeStyle = "rgba(59,130,246,0.5)";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * size * 0.45, cy + Math.sin(ang) * size * 0.45);
    ctx.stroke();

    // points
    const px = game.player.x;
    const py = game.player.y;

    const drawDot = (wx, wy, color) => {
      const dx = wx - px;
      const dy = wy - py;
      const d = hypot(dx, dy);
      if (d > RADAR_RANGE) return;
      const s = (d / RADAR_RANGE) * (size * 0.45);
      const ux = dx / (d || 1);
      const uy = dy / (d || 1);
      const rx = cx + ux * s;
      const ry = cy + uy * s;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(rx, ry, 4, 0, Math.PI * 2);
      ctx.fill();
    };

    drawDot(game.loadZone.x, game.loadZone.y, "#3b82f6");
    drawDot(game.disZone.x, game.disZone.y, "#10b981");
    drawDot(game.fuelZone.x, game.fuelZone.y, "#f59e0b");
    for (const psc of game.pscs) drawDot(psc.x, psc.y, "#ef4444");

    // center dot (player)
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  };

  const drawWeatherOverlay = (vw, vh) => {
    if (game.weatherIntensity <= 0.01) return;

    if (game.weatherType === "FOG") {
      // fog vignette
      const visR = FOG_VISION_RADIUS;
      const p = game.player;
      // convert player world pos to screen pos
      const sx = (p.x - game.camera.x);
      const sy = (p.y - game.camera.y);

      const g = ctx.createRadialGradient(sx, sy, visR * 0.2, sx, sy, visR * 2.5);
      g.addColorStop(0, `rgba(255,255,255,${0.0})`);
      g.addColorStop(1, `rgba(180,180,180,${0.85 * game.weatherIntensity})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, vw, vh);
    } else if (game.weatherType === "RAIN") {
      ctx.fillStyle = `rgba(20, 30, 60, ${0.25 * game.weatherIntensity})`;
      ctx.fillRect(0, 0, vw, vh);
    } else if (game.weatherType === "SNOW") {
      ctx.fillStyle = `rgba(200, 220, 255, ${0.18 * game.weatherIntensity})`;
      ctx.fillRect(0, 0, vw, vh);
    } else if (game.weatherType === "TYPHOON") {
      ctx.fillStyle = `rgba(20, 20, 30, ${0.22 * game.weatherIntensity})`;
      ctx.fillRect(0, 0, vw, vh);
    }
  };

  const drawFrame = (now) => {
    const vw = canvas.width / dpr;
    const vh = canvas.height / dpr;

    drawOcean(vw, vh, now);

    ctx.save();
    if (game.screenShake > 0) ctx.translate((Math.random() - 0.5) * game.screenShake, (Math.random() - 0.5) * game.screenShake);
    ctx.translate(-game.camera.x, -game.camera.y);

    // world elements
    drawLoadZone(game.loadZone, now, false);
    drawDischargeZone(game.disZone, now, false);
    drawFuelZone(game.fuelZone, now, false);

    for (const r of game.rocks) drawRock(r);

    // particles
    for (const p of game.particles) {
      const lifeRatio = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = lifeRatio;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      const currentSize = p.type === "wake" ? p.size * (2 - lifeRatio) : p.size;
      ctx.arc(p.x, p.y, currentSize, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // trail
    for (const t of game.trail) {
      ctx.globalAlpha = (t.life / t.maxLife) * 0.4;
      drawShip(t.x, t.y, t.vx, t.vy, game.player.r, "", true, true, now, true);
    }
    ctx.globalAlpha = 1;

    // enemies
    for (const psc of game.pscs) drawShip(psc.x, psc.y, psc.vx, psc.vy, psc.r, "PSC", false, false, now, false);

    ctx.restore();

    // weather overlay on top
    drawWeatherOverlay(vw, vh);

    // player drawn above some overlays
    ctx.save();
    ctx.translate(-game.camera.x, -game.camera.y);
    if (gameState === "PLAYING" && game.player.fuel > 0) {
      drawShip(game.player.x, game.player.y, game.player.vx, game.player.vy, game.player.r, "SWT", true, game.isDashActive, now, false);
    }
    ctx.restore();

    // HUD drawn last
    if (gameState === "PLAYING") {
      drawFuelGauge(vw, vh);
      drawRadar(vw, vh);
    }
  };

  // --- Game step (ported from original) ---
  const step = (dt, now) => {
    const p = game.player;

    // Weather system (dynamic)
    const baseClearTime = 20000;
    const baseActiveTime = 15000;
    const difficultyFactor = Math.min(game.score / 1000, 0.7);
    const currentClearTime = baseClearTime * (1 - difficultyFactor);
    const currentActiveTime = baseActiveTime * (1 + difficultyFactor * 0.5);
    const weatherCycle = currentClearTime + currentActiveTime;
    const timeInCycle = now % weatherCycle;

    if (timeInCycle < currentClearTime) {
      if (game.weatherType !== "NONE") {
        game.weatherType = "NONE";
        isFoggy = false;
        game.weatherCooldown = now + 5000;
      }
    } else if (now > game.weatherCooldown) {
      if (game.weatherType === "NONE") {
        const newType = WEATHER_TYPES[rint(0, WEATHER_TYPES.length - 1)];
        game.weatherType = newType;
        if (newType === "FOG") {
          isFoggy = true;
          showToast("⚠️ 안개 주의 (Fog Warning)", 2000);
        } else if (newType === "TYPHOON") {
          game.typhoonPos = { x: rand(1000, WORLD_W - 1000), y: rand(800, WORLD_H - 800) };
          showToast("⚠️ 태풍 접근 (Typhoon Warning)", 3000);
        } else if (newType === "CURRENT") {
          const ang = rand(0, Math.PI * 2);
          game.currentDir = { x: Math.cos(ang), y: Math.sin(ang) };
          showToast("⚠️ 거대 조류 발생 (Strong Current)", 3000);
        } else if (newType === "RAIN") {
          showToast("⚠️ 강우 시작 (Rain Started)", 3000);
        } else if (newType === "SNOW") {
          showToast("⚠️ 폭설 주의 (Heavy Snow Warning)", 3000);
        }
      }
    }

    const targetIntensity = (game.weatherType === "FOG" || game.weatherType === "RAIN" || game.weatherType === "SNOW") ? 1 : 0;
    game.weatherIntensity = lerp(game.weatherIntensity, targetIntensity, dt * 0.5);
    game.fogIntensity = game.weatherType === "FOG" ? game.weatherIntensity : lerp(game.fogIntensity, 0, dt * 2);

    // Weather particles
    if (game.weatherType === "RAIN" && Math.random() < 0.8) {
      const rx = rand(game.camera.x, game.camera.x + 1920);
      const ry = game.camera.y - 20;
      emitParticles(rx, ry, 1, "rain");
    }
    if (game.weatherType === "SNOW" && Math.random() < 0.5) {
      const rx = rand(game.camera.x, game.camera.x + 1920);
      const ry = game.camera.y - 20;
      emitParticles(rx, ry, 1, "snow");
    }

    // Input
    let ix = 0, iy = 0;
    if (game.keys.has("ArrowLeft") || game.keys.has("a")) ix -= 1;
    if (game.keys.has("ArrowRight") || game.keys.has("d")) ix += 1;
    if (game.keys.has("ArrowUp") || game.keys.has("w")) iy -= 1;
    if (game.keys.has("ArrowDown") || game.keys.has("s")) iy += 1;
    const mag = hypot(ix, iy) > 0 ? 1 : 0;
    if (mag > 0) {
      const len = hypot(ix, iy);
      ix /= len; iy /= len;
    }

    // Fuel
    if (mag > 0) p.fuel -= (game.isDashActive ? FUEL_DASH : FUEL_MOVE) * dt;
    else p.fuel -= FUEL_IDLE * dt;

    // Bunker refill
    if (circleHit(p.x, p.y, p.r, game.fuelZone.x, game.fuelZone.y, COLLISION_ZONE_R)) {
      if (p.fuel < FUEL_MAX) {
        p.fuel = Math.min(FUEL_MAX, p.fuel + FUEL_REFILL_RATE * dt);
        if (Math.random() < 0.2) emitParticles(p.x, p.y, 2, "fuel");
      }
    }
    fuel = p.fuel;

    if (p.fuel <= 0) {
      p.fuel = 0;
      game.screenShake = 20;
      emitParticles(p.x, p.y, 30, "explosion");
      finalTime = (now - game.gameStartTime) / 1000;
      gameState = "GAME_OVER";
      reason = "연료 부족 (Out of Fuel)";
      audio.bgmLoop = false;
      updateUI();
      return;
    }

    // Physics
    const accel = game.isDashActive ? SWT_ACCEL_DASH : SWT_ACCEL;
    const maxSpd = game.isDashActive ? SWT_MAXSPD_DASH : SWT_MAXSPD;

    let ax = ix * mag * accel;
    let ay = iy * mag * accel;

    // Weather forces
    if (game.weatherType === "TYPHOON") {
      const dx = game.typhoonPos.x - p.x;
      const dy = game.typhoonPos.y - p.y;
      const dist = hypot(dx, dy) || 1;
      const force = (TYPHOON_PULL / (dist * 0.001 + 1)) * (dist < 1000 ? 1.5 : 0.5);
      ax += (dx / dist) * force;
      ay += (dy / dist) * force;
      const swirl = force * 0.5;
      ax += (-dy / dist) * swirl;
      ay += (dx / dist) * swirl;
    } else if (game.weatherType === "CURRENT") {
      ax += game.currentDir.x * CURRENT_PUSH;
      ay += game.currentDir.y * CURRENT_PUSH;
    }

    p.vx += ax * dt;
    p.vy += ay * dt;
    const drag = Math.exp(-SWT_DRAG * dt);
    p.vx *= drag;
    p.vy *= drag;
    const sp = hypot(p.vx, p.vy);
    if (sp > maxSpd) {
      p.vx *= (maxSpd / sp);
      p.vy *= (maxSpd / sp);
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.x = clamp(p.x, p.r, WORLD_W - p.r);
    p.y = clamp(p.y, p.r, WORLD_H - p.r);

    // Trail
    for (let i = game.trail.length - 1; i >= 0; i--) {
      game.trail[i].life -= dt;
      if (game.trail[i].life <= 0) game.trail.splice(i, 1);
    }
    if (game.isDashActive && sp > 100) game.trail.push({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, life: 0.2, maxLife: 0.2 });

    // Wake
    if (sp > 40) {
      const wakeChance = game.isDashActive ? 0.95 : clamp(sp / 400, 0.2, 0.7);
      if (Math.random() < wakeChance) {
        const wakeX = p.x - (p.vx / sp) * p.r;
        const wakeY = p.y - (p.vy / sp) * p.r;
        const sideOffset = (Math.random() - 0.5) * p.r * 0.8;
        const perpX = -p.vy / sp;
        const perpY = p.vx / sp;
        emitParticles(wakeX + perpX * sideOffset, wakeY + perpY * sideOffset, 1, "wake");
        if (game.isDashActive && Math.random() < 0.4) emitParticles(wakeX, wakeY, 1, "bubble");
      }
    }

    // PSC respawn
    for (let i = game.respawnQueue.length - 1; i >= 0; i--) {
      if (now >= game.respawnQueue[i]) {
        spawnPSC();
        game.respawnQueue.splice(i, 1);
      }
    }

    // PSC movement & collisions
    const pscsToKill = new Set();
    for (let i = 0; i < game.pscs.length; i++) {
      const psc = game.pscs[i];
      const dx = p.x - psc.x;
      const dy = p.y - psc.y;
      const d = hypot(dx, dy) || 1;
      const ux = dx / d;
      const uy = dy / d;
      psc.vx = lerp(psc.vx, ux * PSC_FIXED_SPEED, clamp(PSC_TURN * dt, 0, 1));
      psc.vy = lerp(psc.vy, uy * PSC_FIXED_SPEED, clamp(PSC_TURN * dt, 0, 1));
      psc.x += psc.vx * dt;
      psc.y += psc.vy * dt;

      if (circleHit(p.x, p.y, p.r, psc.x, psc.y, psc.r)) {
        game.screenShake = 40;
        emitParticles(p.x, p.y, 50, "explosion");
        finalTime = (now - game.gameStartTime) / 1000;
        gameState = "GAME_OVER";
        reason = "추격선에 잡힘 (Caught by PSC)";
        audio.bgmLoop = false;
        updateUI();
        return;
      }

      for (const r of game.rocks) {
        if (circleHit(psc.x, psc.y, psc.r, r.x, r.y, r.r)) { pscsToKill.add(i); break; }
      }

      for (let j = i + 1; j < game.pscs.length; j++) {
        if (circleHit(psc.x, psc.y, psc.r, game.pscs[j].x, game.pscs[j].y, game.pscs[j].r)) {
          pscsToKill.add(i);
          pscsToKill.add(j);
        }
      }
    }

    if (pscsToKill.size > 0) {
      Array.from(pscsToKill).sort((a, b) => b - a).forEach(idx => {
        const dead = game.pscs[idx];
        game.screenShake = 15;
        emitParticles(dead.x, dead.y, 30, "explosion");
        game.pscs.splice(idx, 1);
        game.respawnQueue.push(now + PSC_RESPAWN_MS);
      });
      showToast("💥 추격선 파괴!", 1000);
      playSound(200, "square", 0.3, 0.08, 60);
    }

    // Rocks collision
    for (const r of game.rocks) {
      if (circleHit(p.x, p.y, p.r, r.x, r.y, r.r)) {
        game.screenShake = 40;
        emitParticles(p.x, p.y, 50, "explosion");
        finalTime = (now - game.gameStartTime) / 1000;
        gameState = "GAME_OVER";
        reason = "암초 충돌 (Hit Rock)";
        audio.bgmLoop = false;
        updateUI();
        return;
      }
    }

    // Zones
    if (!p.loaded && circleHit(p.x, p.y, p.r, game.loadZone.x, game.loadZone.y, COLLISION_ZONE_R)) {
      p.loaded = true;
      isLoaded = true;
      showToast("📦 화물 적재 완료", 1000);
      playSound(440, "triangle", 0.2, 0.1, 880);
    }

    if (p.loaded && circleHit(p.x, p.y, p.r, game.disZone.x, game.disZone.y, COLLISION_ZONE_R)) {
      game.score += SCORE_PER_DELIVERY;
      score = game.score;
      p.loaded = false;
      isLoaded = false;
      showToast(`✅ 운송 성공 +${SCORE_PER_DELIVERY}`, 1500);
      playSound(880, "sine", 0.4, 0.1, 1320);

      if (game.score >= TARGET_SCORE) {
        finalTime = (now - game.gameStartTime) / 1000;
        gameState = "GAME_OVER";
        reason = "임무 완수! (Mission Complete)";
        audio.bgmLoop = false;
      } else {
        regenStage(false);
      }
      updateUI();
    }

    // Camera
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    game.camera.x = lerp(game.camera.x, clamp(p.x - vw / 2, 0, WORLD_W - vw), 0.1);
    game.camera.y = lerp(game.camera.y, clamp(p.y - vh / 2, 0, WORLD_H - vh), 0.1);

    updateUI();
  };

  // --- Canvas sizing ---
  let dpr = 1;
  const resize = () => {
    dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  window.addEventListener("resize", resize, { passive: true });
  resize();

  // --- Input ---
  const handleKeyDown = (e) => {
    if (!game.keys.has(e.key)) {
      const now = performance.now();
      if (now - (game.keyLastTap[e.key] || 0) < DOUBLE_TAP_DELAY) game.isDashActive = true;
      game.keyLastTap[e.key] = now;
    }
    game.keys.add(e.key);

    if (e.code === "Space") {
      if (gameState === "MENU") startGame();
      else if (gameState === "GAME_OVER") { initWorld(); startGame(); }
    }
  };

  const handleKeyUp = (e) => {
    game.keys.delete(e.key);
    const movementKeys = ["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","w","a","s","d"];
    let anyHeld = false;
    movementKeys.forEach(k => { if (game.keys.has(k)) anyHeld = true; });
    if (!anyHeld) game.isDashActive = false;
  };

  window.addEventListener("keydown", handleKeyDown);
  window.addEventListener("keyup", handleKeyUp);

  // --- Buttons ---
  startBtn.addEventListener("click", () => startGame());
  retryBtn.addEventListener("click", () => { initWorld(); startGame(); });

  audioBtn.addEventListener("click", () => {
    audioEnabled = !audioEnabled;
    if (!audioEnabled) {
      // keep ctx alive but mute
      if (audio.masterGain && audio.ctx) audio.masterGain.gain.setValueAtTime(0, audio.ctx.currentTime);
    } else {
      if (audio.masterGain && audio.ctx) audio.masterGain.gain.setValueAtTime(1, audio.ctx.currentTime);
      initAudio();
      if (audio.ctx && audio.ctx.state === "suspended") audio.ctx.resume();
    }
    updateUI();
  });

  // --- Main loop ---
  let raf = 0;
  const loop = (now) => {
    const dt = Math.min((now - game.lastT) / 1000, 0.05);
    game.lastT = now;

    if (gameState === "PLAYING") step(dt, now);

    // particles update
    for (let i = game.particles.length - 1; i >= 0; i--) {
      const part = game.particles[i];
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.life -= dt;
      if (part.life <= 0) game.particles.splice(i, 1);
    }

    // trail fade handled in step

    if (game.screenShake > 0) game.screenShake = Math.max(0, game.screenShake - dt * 60);

    drawFrame(now);

    raf = requestAnimationFrame(loop);
  };

  // --- Start ---
  initWorld();
  updateUI();
  game.lastT = performance.now();
  raf = requestAnimationFrame(loop);
})();
