/**
 * app.js
 * 端侧 60FPS 实时微表情与声纹情绪遥测控制器（真机摄像头 + 任意视频统一原生推理）
 * - MediaPipe Face Landmarker 多镜像流式加载 (同源 ./vendor 无条件优先 + 分块超时重置 + 实时百分比进度 + 即时追踪先行兜底)
 * - Web Audio API 实时音频波形 & 高频声带紧绷度 (950Hz~3600Hz) 多模态声纹融合（支持真机麦克风与任意视频原声）
 * - 动态变色头部追踪圆圈 + 折线箭头胶囊 (带独立 EMA 滞后平滑，自动适配 cover/contain 任意长宽比视频)
 * - 100% 堆叠面积图 (零接缝分层样条绘制 + 色块内动态中文标签 + 右缘实时游标圆点)
 * - 一键导入/拖拽任意本地视频实时分析 + 一键合成 720×1280 (9:16) 高清情绪战报长图
 */
(function () {
  'use strict';

  if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, radii) {
      const r = Math.max(0, Math.min(typeof radii === 'number' ? radii : (Array.isArray(radii) ? radii[0] : 0), Math.min(w, h) * 0.5));
      this.moveTo(x + r, y);
      this.arcTo(x + w, y, x + w, y + h, r);
      this.arcTo(x + w, y + h, x, y + h, r);
      this.arcTo(x, y + h, x, y, r);
      this.arcTo(x, y, x + w, y, r);
      this.closePath();
      return this;
    };
  }

  const { THEMES, evaluateEmotions, stepNoFaceInertia, ratiosToExactPercentages } = window.EmotionThemes;

  const state = {
    themeId: 'meme',
    mode: 'idle', // 'idle' | 'live' | 'video'
    facingMode: 'user',
    videoLabel: '回马喷原片',
    customVideoUrl: null,
    startTimeMs: 0,
    elapsedSec: 0,

    faceLandmarker: null,
    mpLoading: false,
    mpReady: false,
    mpDelegate: '',
    mpStatusText: '正在准备端侧模型...',
    useOpticalFallback: false,
    lastMpTimestamp: 0,
    lastVideoTime: -1,
    lastInferenceMs: 0,
    faceLostSec: 1,

    videoReady: false,
    mediaStream: null,
    micEnabled: false,
    audioStream: null,
    audioCtx: null,
    analyser: null,
    micTimeData: null,
    micFreqData: null,
    videoMediaSource: null,
    videoAnalyser: null,
    videoTimeData: null,
    videoFreqData: null,
    audioRollingPeak: 0.16,
    audioLevel: 0,
    audioStrain: 0,

    faceDetected: false,
    faceAlpha: 0,
    targetHead: { nx: 0.5, ny: 0.45, nr: 0.23 },
    smoothHead: { x: 0, y: 0, r: 60, inited: false },
    prevHeadNx: 0.5,
    prevHeadNy: 0.45,
    headMotion: 0,
    prevJawOpen: 0,
    jawSpeed: 0,

    latestBlendMap: {},
    baselineMap: null,
    autoCalibFrames: 0,
    autoCalibAccum: {},

    targetRatios: [0.72, 0.14, 0, 0.02, 0, 0, 0, 0.04, 0.08, 0],
    smoothRatios: [0.72, 0.14, 0, 0.02, 0, 0, 0, 0.04, 0.08, 0],
    pillRatios:   [0.72, 0.14, 0, 0.02, 0, 0, 0, 0.04, 0.08, 0],
    gridPercentages: [72, 14, 0, 2, 0, 0, 0, 4, 8, 0],
    dominantIdx: 0,
    pillDominantIdx: 0,

    targetIntensity: 0.16,
    smoothIntensity: 0.16,
    peakIntensity: 0.16,
    peakHoldTimer: 0,

    circleRGB: [68, 206, 155],

    history: [],
    lastSampleSec: -1,

    fallbackCanvas: null,
    fallbackCtx: null,
    prevLumaFrame: null,

    deferredInstallPrompt: null
  };

  const dom = {
    hudShell: document.getElementById('hud-shell'),
    video: document.getElementById('camera-video'),
    demoVideo: document.getElementById('demo-video'),
    videoFileInput: document.getElementById('video-file-input'),
    faceCanvas: document.getElementById('face-overlay-canvas'),
    chartCanvas: document.getElementById('area-chart-canvas'),
    startOverlay: document.getElementById('start-overlay'),
    btnStartCamera: document.getElementById('btn-start-camera'),
    btnStartDemo: document.getElementById('btn-start-demo'),
    btnStartUpload: document.getElementById('btn-start-upload'),
    btnUploadVideo: document.getElementById('btn-upload-video'),
    btnDemoSound: document.getElementById('btn-demo-sound'),
    btnSwitchLive: document.getElementById('btn-switch-live'),
    envWarning: document.getElementById('env-warning'),
    engineBadge: document.getElementById('engine-badge'),
    engineDot: document.getElementById('engine-dot'),
    engineText: document.getElementById('engine-text'),
    intensityPct: document.getElementById('intensity-pct'),
    intensityClip: document.getElementById('intensity-clip'),
    intensityPeak: document.getElementById('intensity-peak'),
    timerText: document.getElementById('timer-text'),
    emotionGrid: document.getElementById('emotion-grid'),
    themePills: Array.from(document.querySelectorAll('.theme-pill')),
    btnMic: document.getElementById('btn-mic'),
    btnFlip: document.getElementById('btn-flip'),
    btnCalibrate: document.getElementById('btn-calibrate'),
    btnSnap: document.getElementById('btn-snap'),
    btnQr: document.getElementById('btn-qr'),
    qrModal: document.getElementById('qr-modal'),
    btnCloseQr: document.getElementById('btn-close-qr'),
    qrSvgBox: document.getElementById('qr-svg-box'),
    qrUrlInput: document.getElementById('qr-url-input'),
    btnCopyUrl: document.getElementById('btn-copy-url'),
    btnPwaInstall: document.getElementById('btn-pwa-install'),
    snapModal: document.getElementById('snap-modal'),
    btnCloseSnap: document.getElementById('btn-close-snap'),
    snapPreviewImg: document.getElementById('snap-preview-img'),
    btnDownloadSnap: document.getElementById('btn-download-snap')
  };

  const faceCtx = dom.faceCanvas.getContext('2d');
  const chartCtx = dom.chartCanvas.getContext('2d');
  let gridCells = [];

  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function rgbCss(rgb, alpha = 1) {
    const r = Math.round(rgb[0]);
    const g = Math.round(rgb[1]);
    const b = Math.round(rgb[2]);
    return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
  }

  function formatMMSS(sec) {
    const total = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const m = String(Math.floor(total / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function setEngineStatus(type, text, subtle = false) {
    dom.engineDot.className = `status-dot ${type}`;
    dom.engineText.textContent = text;
    dom.engineBadge.classList.toggle('subtle', subtle);
  }

  function getVideoDisplayRect(videoEl, boxW, boxH, isLiveCamera) {
    const vw = (videoEl && videoEl.videoWidth) || boxW || 640;
    const vh = (videoEl && videoEl.videoHeight) || boxH || 480;
    const ratio = vw / Math.max(1, vh);
    const fit = isLiveCamera ? 'cover' : ((ratio >= 1.52 || ratio <= 0.86) ? 'contain' : 'cover');
    const scale = fit === 'contain' ? Math.min(boxW / vw, boxH / vh) : Math.max(boxW / vw, boxH / vh);
    const rw = vw * scale;
    const rh = vh * scale;
    const ox = (boxW - rw) * 0.5;
    const oy = (boxH - rh) * 0.5;
    return { vw, vh, fit, scale, rw, rh, ox, oy };
  }

  function applyDemoVideoFit() {
    if (!dom.demoVideo || !dom.demoVideo.videoWidth) return;
    const vw = dom.demoVideo.videoWidth;
    const vh = dom.demoVideo.videoHeight;
    const ratio = vw / Math.max(1, vh);
    const fit = (ratio >= 1.52 || ratio <= 0.86) ? 'contain' : 'cover';
    dom.demoVideo.style.inset = '0';
    dom.demoVideo.style.width = '100%';
    dom.demoVideo.style.height = '100%';
    dom.demoVideo.style.objectFit = fit;
    dom.demoVideo.style.objectPosition = 'center center';
  }

  function buildEmotionGrid() {
    const theme = THEMES[state.themeId];
    dom.emotionGrid.innerHTML = '';
    gridCells = theme.dimensions.map((dim, idx) => {
      const cell = document.createElement('div');
      cell.className = 'emotion-cell';
      cell.innerHTML = `
        <div class="emo-head">
          <span class="emo-dot"></span>
          <span class="emo-name">${dim.label}</span>
        </div>
        <div class="emo-pct">0%</div>
      `;
      dom.emotionGrid.appendChild(cell);
      return {
        el: cell,
        dot: cell.querySelector('.emo-dot'),
        name: cell.querySelector('.emo-name'),
        pct: cell.querySelector('.emo-pct'),
        idx
      };
    });
    updateDashboardDOM();
  }

  function updateDashboardDOM() {
    const theme = THEMES[state.themeId];
    const pctInt = Math.round(state.smoothIntensity * 100);
    const peakInt = Math.round(state.peakIntensity * 100);

    dom.intensityPct.textContent = `${pctInt}%`;
    dom.intensityClip.style.clipPath = `inset(0 ${100 - pctInt}% 0 0 round 999px)`;
    dom.intensityPeak.style.left = `${Math.min(99.5, Math.max(0.5, peakInt))}%`;

    if (state.mode === 'video' && dom.demoVideo) {
      const dur = Number.isFinite(dom.demoVideo.duration) && dom.demoVideo.duration > 0
        ? formatMMSS(dom.demoVideo.duration)
        : 'LIVE';
      dom.timerText.textContent = `${formatMMSS(state.elapsedSec)} / ${dur}`;
    } else if (state.mode === 'live') {
      dom.timerText.textContent = `${formatMMSS(state.elapsedSec)} / LIVE`;
    } else {
      dom.timerText.textContent = `00:00 / LIVE`;
    }

    const domIdx = state.dominantIdx;
    for (let i = 0; i < 10; i++) {
      const cell = gridCells[i];
      if (!cell) continue;
      const dim = theme.dimensions[i];
      const val = state.gridPercentages[i];
      const isDom = (i === domIdx && val > 0);

      cell.pct.textContent = `${val}%`;
      if (val <= 0) {
        cell.dot.style.background = '#4b5565';
        cell.name.style.color = '#525b6b';
        cell.pct.style.color = '#525b6b';
        cell.el.style.borderTopColor = 'transparent';
        cell.el.style.backgroundColor = 'transparent';
      } else {
        cell.dot.style.background = dim.color;
        cell.name.style.color = '#f3f4f6';
        cell.pct.style.color = dim.color;
        if (isDom) {
          const [r, g, b] = hexToRgb(dim.color);
          cell.el.style.borderTopColor = dim.color;
          cell.el.style.backgroundColor = `rgba(${r}, ${g}, ${b}, 0.21)`;
        } else {
          cell.el.style.borderTopColor = 'transparent';
          cell.el.style.backgroundColor = 'transparent';
        }
      }
    }
  }

  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${label || '操作'}超时 (${ms}ms)`)), ms);
      promise.then(
        (val) => { clearTimeout(timer); resolve(val); },
        (err) => { clearTimeout(timer); reject(err); }
      );
    });
  }

  async function fetchBytesWithProgress(url, expectedBytes, stallMs, onPct) {
    const ctrl = new AbortController();
    let stallTimer = null;
    const armStall = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => ctrl.abort(), stallMs);
    };
    armStall();

    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const total = Number(res.headers.get('Content-Length')) || expectedBytes || 0;
      if (!res.body || !res.body.getReader) {
        const buf = await res.arrayBuffer();
        clearTimeout(stallTimer);
        if (onPct) onPct(1);
        return new Uint8Array(buf);
      }

      const reader = res.body.getReader();
      const chunks = [];
      let received = 0;
      let lastReportMs = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        armStall();
        chunks.push(value);
        received += value.byteLength;
        const now = performance.now();
        if (onPct && now - lastReportMs > 90) {
          lastReportMs = now;
          const denom = Math.max(total, received, expectedBytes || 1);
          onPct(Math.min(0.99, received / denom));
        }
      }
      clearTimeout(stallTimer);

      const out = new Uint8Array(received);
      let offset = 0;
      for (let i = 0; i < chunks.length; i++) {
        out.set(chunks[i], offset);
        offset += chunks[i].byteLength;
      }
      if (out.byteLength < 50000) {
        throw new Error('文件体积异常');
      }
      if (onPct) onPct(1);
      return out;
    } catch (err) {
      if (stallTimer) clearTimeout(stallTimer);
      throw err;
    }
  }

  function updateMpProgress(text) {
    state.mpStatusText = text;
    refreshActiveEngineBadge();
  }

  let mpInitPromise = null;

  function initFaceLandmarker() {
    if (state.mpReady) return Promise.resolve(true);
    if (mpInitPromise) return mpInitPromise;

    state.mpLoading = true;
    mpInitPromise = (async () => {
      updateMpProgress('正在连接端侧视觉引擎...');

      const bundleSources = [];
      if (location.protocol === 'https:' || location.protocol === 'http:') {
        bundleSources.push({
          mjs: new URL('./vendor/vision_bundle.mjs', location.href).href,
          wasm: new URL('./vendor/wasm', location.href).href,
          tag: '同源引擎',
          timeoutMs: 20000,
          stallMs: 14000
        });
      }
      bundleSources.push(
        {
          mjs: 'https://unpkg.com/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
          wasm: 'https://unpkg.com/@mediapipe/tasks-vision@0.10.18/wasm',
          tag: 'Unpkg',
          timeoutMs: 8000,
          stallMs: 7000
        },
        {
          mjs: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
          wasm: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
          tag: 'jsDelivr',
          timeoutMs: 8000,
          stallMs: 7000
        },
        {
          mjs: 'https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs',
          wasm: 'https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
          tag: 'Fastly',
          timeoutMs: 7000,
          stallMs: 6500
        }
      );

      const modelSources = [];
      if (location.protocol === 'https:' || location.protocol === 'http:') {
        modelSources.push({
          url: new URL('./vendor/face_landmarker.task', location.href).href,
          tag: '同源模型',
          stallMs: 14000
        });
      }
      modelSources.push(
        {
          url: 'https://hf-mirror.com/ipsilondev/mediapipe-face-landmarker/resolve/main/face_landmarker.task',
          tag: '国内镜像1',
          stallMs: 8500
        },
        {
          url: 'https://hf-mirror.com/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task',
          tag: '国内镜像2',
          stallMs: 8500
        },
        {
          url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          tag: 'Google源',
          stallMs: 6000
        }
      );

      let visionModule = null;
      let fileset = null;
      let wasmBlobUrl = null;

      for (const src of bundleSources) {
        try {
          updateMpProgress(`正在加载视觉运行时 (${src.tag})...`);
          visionModule = await withTimeout(import(src.mjs), src.timeoutMs, `${src.tag} mjs`);
          fileset = await withTimeout(
            visionModule.FilesetResolver.forVisionTasks(src.wasm),
            src.timeoutMs,
            `${src.tag} resolver`
          );
          if (fileset && fileset.wasmBinaryPath) {
            const wasmBytes = await fetchBytesWithProgress(
              fileset.wasmBinaryPath,
              9600000,
              src.stallMs,
              (r) => updateMpProgress(`正在加载 52 维视觉核心 ${Math.max(1, Math.round(r * 68))}%...`)
            );
            wasmBlobUrl = URL.createObjectURL(new Blob([wasmBytes], { type: 'application/wasm' }));
          }
          break;
        } catch (err) {
          console.warn('[MediaPipe] Bundle/WASM mirror failed:', src.tag, err);
          visionModule = null;
          fileset = null;
        }
      }

      let modelBytes = null;
      if (visionModule && fileset) {
        for (const mSrc of modelSources) {
          try {
            modelBytes = await fetchBytesWithProgress(
              mSrc.url,
              3760000,
              mSrc.stallMs,
              (r) => updateMpProgress(`正在加载 52 维微表情模型 ${68 + Math.round(r * 30)}%...`)
            );
            break;
          } catch (err) {
            console.warn('[MediaPipe] Model mirror failed:', mSrc.tag, err);
          }
        }
      }

      if (visionModule && fileset && modelBytes) {
        const localFileset = wasmBlobUrl
          ? Object.assign({}, fileset, { wasmBinaryPath: wasmBlobUrl })
          : fileset;

        for (const fsCandidate of (wasmBlobUrl ? [localFileset, fileset] : [fileset])) {
          for (const delegate of ['GPU', 'CPU']) {
            try {
              updateMpProgress(`正在编译端侧神经网格 (${delegate})...`);
              state.faceLandmarker = await withTimeout(
                visionModule.FaceLandmarker.createFromOptions(fsCandidate, {
                  baseOptions: {
                    modelAssetBuffer: new Uint8Array(modelBytes),
                    delegate
                  },
                  runningMode: 'VIDEO',
                  numFaces: 1,
                  minFaceDetectionConfidence: 0.32,
                  minFacePresenceConfidence: 0.32,
                  minTrackingConfidence: 0.30,
                  outputFaceBlendshapes: true,
                  outputFacialTransformationMatrixes: false
                }),
                delegate === 'GPU' ? 7000 : 10000,
                `FaceLandmarker ${delegate}`
              );
              state.mpReady = true;
              state.mpDelegate = delegate;
              state.mpLoading = false;
              state.useOpticalFallback = false;
              refreshActiveEngineBadge();
              return true;
            } catch (err) {
              console.warn('[MediaPipe] Compile attempt failed:', delegate, err);
            }
          }
        }
      }

      state.mpLoading = false;
      state.useOpticalFallback = true;
      mpInitPromise = null;
      state.mpStatusText = '轻量即时视觉引擎运行中';
      refreshActiveEngineBadge();
      return false;
    })();

    return mpInitPromise;
  }

  function refreshActiveEngineBadge() {
    if (state.mpReady) {
      const tag = state.mpDelegate ? ` (${state.mpDelegate})` : '';
      if (state.mode === 'live') {
        setEngineStatus('', `端侧 52 维微表情实时推理中${tag}`, true);
      } else if (state.mode === 'video') {
        setEngineStatus('', `端侧实时推理中 · ${state.videoLabel}`, true);
      } else {
        setEngineStatus('', `端侧 52 维微表情引擎已就绪${tag}`, false);
      }
      return;
    }

    if (state.mpLoading) {
      const suffix = state.mode !== 'idle' ? ' · 即时追踪已开启' : '';
      setEngineStatus('loading', `${state.mpStatusText}${suffix}`, false);
      return;
    }

    setEngineStatus('warn', state.mpStatusText || '轻量即时视觉引擎运行中', false);
  }

  function resetTelemetrySession() {
    state.startTimeMs = performance.now();
    state.elapsedSec = 0;
    state.lastVideoTime = -1;
    state.lastInferenceMs = performance.now();
    state.history = [];
    state.lastSampleSec = -1;
    state.smoothHead.inited = false;
    state.faceDetected = false;
    state.baselineMap = null;
    state.autoCalibFrames = 0;
    state.autoCalibAccum = {};
    state.prevJawOpen = 0;
    state.jawSpeed = 0;
    state.audioRollingPeak = 0.16;
    state.audioLevel = 0;
    state.audioStrain = 0;
    state.peakIntensity = 0.16;
  }

  async function connectVideoAnalyserIfRunning() {
    if (!dom.demoVideo) return;
    try {
      const AudioContextCls = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCls) return;
      if (!state.audioCtx) state.audioCtx = new AudioContextCls();
      if (state.audioCtx.state === 'suspended') {
        await Promise.race([
          state.audioCtx.resume().catch(() => {}),
          new Promise((r) => setTimeout(r, 220))
        ]);
      }
      if (state.audioCtx.state === 'running' && !state.videoMediaSource) {
        state.videoMediaSource = state.audioCtx.createMediaElementSource(dom.demoVideo);
        const analyser = state.audioCtx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.58;
        state.videoMediaSource.connect(analyser);
        analyser.connect(state.audioCtx.destination);
        state.videoAnalyser = analyser;
        state.videoTimeData = new Uint8Array(analyser.fftSize);
        state.videoFreqData = new Uint8Array(analyser.frequencyBinCount);
      }
    } catch (err) {
      console.warn('[VideoAudio] Analyser hook skipped:', err);
    }
  }

  async function toggleMicrophone() {
    if (state.micEnabled) {
      state.micEnabled = false;
      state.audioLevel = 0;
      state.audioStrain = 0;
      dom.btnMic.classList.remove('active-mic');
      if (state.audioStream) {
        state.audioStream.getTracks().forEach((t) => t.stop());
        state.audioStream = null;
      }
      return;
    }

    try {
      const aStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false
      });
      state.audioStream = aStream;
      const AudioContextCls = window.AudioContext || window.webkitAudioContext;
      if (!state.audioCtx) state.audioCtx = new AudioContextCls();
      if (state.audioCtx.state === 'suspended') await state.audioCtx.resume();

      const source = state.audioCtx.createMediaStreamSource(aStream);
      const analyser = state.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);

      state.analyser = analyser;
      state.micTimeData = new Uint8Array(analyser.fftSize);
      state.micFreqData = new Uint8Array(analyser.frequencyBinCount);
      state.micEnabled = true;
      dom.btnMic.classList.add('active-mic');
    } catch (err) {
      console.warn('[Mic] Audio permission declined:', err);
      alert('未能开启麦克风（可能未授权或非 HTTPS 环境），将继续使用视觉微表情分析。');
    }
  }

  function sampleActiveAudio() {
    let analyser = null;
    let timeBuf = null;
    let freqBuf = null;

    if (state.mode === 'live' && state.micEnabled && state.analyser) {
      analyser = state.analyser;
      timeBuf = state.micTimeData;
      freqBuf = state.micFreqData;
    } else if (state.mode === 'video' && state.videoAnalyser && dom.demoVideo && !dom.demoVideo.muted && !dom.demoVideo.paused) {
      analyser = state.videoAnalyser;
      timeBuf = state.videoTimeData;
      freqBuf = state.videoFreqData;
    }

    if (!analyser || !timeBuf || !freqBuf) {
      state.audioLevel *= 0.84;
      state.audioStrain *= 0.84;
      return { level: state.audioLevel, strain: state.audioStrain };
    }

    analyser.getByteTimeDomainData(timeBuf);
    let sumSq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const norm = (timeBuf[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / timeBuf.length);

    state.audioRollingPeak = Math.max(0.10, Math.max(rms, state.audioRollingPeak * 0.9992));
    const refPeak = Math.max(0.15, state.audioRollingPeak * 0.88);
    const instLevel = Math.max(0, Math.min(1, (rms - 0.014) / refPeak));

    analyser.getByteFrequencyData(freqBuf);
    const sr = (state.audioCtx && state.audioCtx.sampleRate) || 48000;
    const binHz = sr / analyser.fftSize;
    const lowStart = Math.max(1, Math.round(140 / binHz));
    const lowEnd = Math.max(lowStart + 1, Math.round(700 / binHz));
    const hiStart = Math.max(lowEnd + 1, Math.round(950 / binHz));
    const hiEnd = Math.min(freqBuf.length - 1, Math.round(3600 / binHz));

    let lowSum = 0, lowCnt = 0;
    for (let b = lowStart; b <= lowEnd; b++) {
      lowSum += freqBuf[b];
      lowCnt++;
    }
    let hiSum = 0, hiCnt = 0;
    for (let b = hiStart; b <= hiEnd; b++) {
      hiSum += freqBuf[b];
      hiCnt++;
    }

    const lowAvg = lowCnt > 0 ? lowSum / lowCnt : 1;
    const hiAvg = hiCnt > 0 ? hiSum / hiCnt : 0;
    let instStrain = 0;
    if (rms > 0.018 && hiAvg > 18) {
      const ratio = hiAvg / Math.max(20, lowAvg * 0.82);
      instStrain = Math.max(0, Math.min(1, (ratio - 0.46) / 0.72)) * Math.min(1, instLevel * 1.35);
    }

    state.audioLevel = state.audioLevel * 0.68 + instLevel * 0.32;
    state.audioStrain = state.audioStrain * 0.68 + instStrain * 0.32;
    return { level: state.audioLevel, strain: state.audioStrain };
  }

  function checkEnvironmentTips() {
    const isWeChat = /MicroMessenger/i.test(navigator.userAgent);
    const insecure = !window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';

    if (insecure) {
      dom.envWarning.classList.remove('hidden');
      dom.envWarning.innerHTML =
        '⚠️ 当前为非加密 <code>http://</code> 局域网地址，手机浏览器会禁止开启摄像头。请访问 <code>https://</code> 链接，或直接分析下方原片/本地视频。';
    } else if (isWeChat) {
      dom.envWarning.classList.remove('hidden');
      dom.envWarning.innerHTML =
        '💡 检测到微信内置浏览器：点击上方按钮可直接授权；若个别机型弹窗被拦截，请点右上角 <code>···</code> 选择「在默认浏览器中打开」。';
    }
  }

  async function startCamera(facing = state.facingMode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      dom.envWarning.classList.remove('hidden');
      dom.envWarning.innerHTML =
        '❌ 当前浏览器环境禁用了摄像头 API（通常是因为使用了非 <code>https://</code> 链接）。请切换至 Safari / Chrome 访问 HTTPS 链接。';
      return;
    }

    try {
      setEngineStatus('loading', '请求前置摄像头权限...');
      if (dom.demoVideo) {
        dom.demoVideo.pause();
        dom.demoVideo.classList.add('hidden');
      }
      if (dom.btnDemoSound) dom.btnDemoSound.classList.add('hidden');
      dom.video.classList.remove('hidden');

      if (state.mediaStream) {
        state.mediaStream.getTracks().forEach((t) => t.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 720 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 }
        },
        audio: false
      });
      state.mediaStream = stream;
      state.facingMode = facing;
      dom.video.classList.toggle('no-mirror', facing === 'environment');
      dom.video.srcObject = stream;
      await dom.video.play();

      state.mode = 'live';
      resetTelemetrySession();

      dom.startOverlay.classList.add('hidden');
      dom.btnSwitchLive.classList.add('hidden');

      initFaceLandmarker();
      refreshActiveEngineBadge();
    } catch (err) {
      console.error('[Camera] getUserMedia failed:', err);
      dom.envWarning.classList.remove('hidden');
      const isDenied = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
      dom.envWarning.innerHTML = isDenied
        ? '⚠️ 摄像头权限被拒绝。请在浏览器地址栏设置中允许摄像头权限，或在系统默认浏览器中打开。'
        : `⚠️ 无法启动摄像头 (${err.name || '未知错误'})。您也可以点击下方按钮直接对回马喷原片或任意本地视频进行实时分析。`;
      setEngineStatus('warn', '等待摄像头授权');
    }
  }

  function updateSoundBtnUI() {
    if (!dom.btnDemoSound || !dom.demoVideo) return;
    if (dom.demoVideo.muted) {
      dom.btnDemoSound.textContent = '🔇 点击开启原声与声纹';
      dom.btnDemoSound.classList.add('muted-warn');
    } else {
      dom.btnDemoSound.textContent = '🔊 原声+声纹开启';
      dom.btnDemoSound.classList.remove('muted-warn');
    }
  }

  async function toggleDemoSound() {
    if (!dom.demoVideo) return;
    dom.demoVideo.muted = !dom.demoVideo.muted;
    if (!dom.demoVideo.muted) {
      await connectVideoAnalyserIfRunning();
      if (dom.demoVideo.paused) {
        dom.demoVideo.play().catch(() => {});
      }
    }
    updateSoundBtnUI();
  }

  async function startVideoAnalysis(videoUrl, labelName) {
    if (state.mediaStream) {
      state.mediaStream.getTracks().forEach((t) => t.stop());
      state.mediaStream = null;
      dom.video.srcObject = null;
    }
    dom.video.classList.add('hidden');
    dom.demoVideo.classList.remove('hidden');

    state.mode = 'video';
    state.videoLabel = labelName || '视频实时分析';
    state.videoReady = false;
    resetTelemetrySession();

    dom.startOverlay.classList.add('hidden');
    dom.btnSwitchLive.classList.remove('hidden');
    dom.btnDemoSound.classList.remove('hidden');

    const targetHref = new URL(videoUrl, location.href).href;
    if (dom.demoVideo.src !== targetHref) {
      dom.demoVideo.src = videoUrl;
      dom.demoVideo.load();
    } else {
      try {
        dom.demoVideo.currentTime = 0;
      } catch (_) {}
    }

    initFaceLandmarker();
    setEngineStatus('loading', `正在加载视频并启动实时推理 · ${state.videoLabel}`, false);

    dom.demoVideo.muted = false;
    await connectVideoAnalyserIfRunning();
    updateSoundBtnUI();

    try {
      await dom.demoVideo.play();
      state.videoReady = true;
      applyDemoVideoFit();
      updateSoundBtnUI();
      refreshActiveEngineBadge();
    } catch (_) {
      try {
        dom.demoVideo.muted = true;
        await dom.demoVideo.play();
        state.videoReady = true;
        applyDemoVideoFit();
        updateSoundBtnUI();
        refreshActiveEngineBadge();
      } catch (err2) {
        console.warn('[VideoAnalysis] Video play failed:', err2);
        setEngineStatus('warn', '视频加载失败，请点击 📂 选择任意本地视频分析', false);
      }
    }
  }

  function openVideoPicker() {
    if (!dom.videoFileInput) return;
    dom.videoFileInput.value = '';
    dom.videoFileInput.click();
  }

  function handleCustomVideoFile(file) {
    if (!file) return;
    if (state.customVideoUrl) {
      URL.revokeObjectURL(state.customVideoUrl);
      state.customVideoUrl = null;
    }
    const objUrl = URL.createObjectURL(file);
    state.customVideoUrl = objUrl;
    const shortName = (file.name || '本地视频').replace(/\.[^.]+$/, '').slice(0, 14);
    startVideoAnalysis(objUrl, shortName);
  }

  function calibrateBaselineNow() {
    if (Object.keys(state.latestBlendMap).length === 0) return;
    state.baselineMap = Object.assign({}, state.latestBlendMap);
    setEngineStatus('', '🎯 已按当前表情完成基线校准！', false);
    setTimeout(() => refreshActiveEngineBadge(), 1800);
  }

  function processActiveVideoFrame(video) {
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;
    if (video.currentTime === state.lastVideoTime && !video.paused) return;
    state.lastVideoTime = video.currentTime;

    const nowPerf = performance.now();
    const frameDt = Math.min(0.15, Math.max(0.008, (nowPerf - (state.lastInferenceMs || nowPerf)) / 1000));
    state.lastInferenceMs = nowPerf;

    const audio = sampleActiveAudio();

    if (state.mpReady && state.faceLandmarker) {
      let nowMs = Math.round(nowPerf);
      if (nowMs <= state.lastMpTimestamp) nowMs = state.lastMpTimestamp + 1;
      state.lastMpTimestamp = nowMs;

      let result = null;
      try {
        result = state.faceLandmarker.detectForVideo(video, nowMs);
      } catch (err) {
        console.warn('[MediaPipe] detectForVideo transient error:', err);
        return;
      }

      if (result && result.faceLandmarks && result.faceLandmarks.length > 0) {
        const lm = result.faceLandmarks[0];
        let minX = 1, maxX = 0, minY = 1, maxY = 0;
        for (let i = 0; i < lm.length; i++) {
          const p = lm[i];
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const fw = maxX - minX;
        const fh = maxY - minY;
        const nx = (minX + maxX) * 0.5;
        const ny = (minY + maxY) * 0.5 - fh * 0.06;
        const nr = Math.max(fw, fh) * 0.62;

        if (state.faceDetected) {
          const dx = nx - state.prevHeadNx;
          const dy = ny - state.prevHeadNy;
          const instMotion = Math.min(1, (Math.hypot(dx, dy) / Math.max(0.016, frameDt)) * 0.55);
          state.headMotion = state.headMotion * 0.75 + instMotion * 0.25;
        }
        state.prevHeadNx = nx;
        state.prevHeadNy = ny;
        state.targetHead = { nx, ny, nr };
        state.faceLostSec = 0;
        state.faceDetected = true;

        const blendMap = {};
        if (result.faceBlendshapes && result.faceBlendshapes.length > 0) {
          const cats = result.faceBlendshapes[0].categories;
          for (let i = 0; i < cats.length; i++) {
            blendMap[cats[i].categoryName] = cats[i].score;
          }
        }
        state.latestBlendMap = blendMap;

        const curJaw = blendMap.jawOpen || 0;
        const instJawSpeed = Math.min(1, (Math.abs(curJaw - state.prevJawOpen) / Math.max(0.016, frameDt)) * 0.28);
        state.prevJawOpen = curJaw;
        state.jawSpeed = state.jawSpeed * 0.72 + instJawSpeed * 0.28;

        if (!state.baselineMap && state.autoCalibFrames < 20) {
          const roughSmile = Math.max(blendMap.mouthSmileLeft || 0, blendMap.mouthSmileRight || 0);
          const roughBrow = Math.max(blendMap.browDownLeft || 0, blendMap.browDownRight || 0);
          if (roughSmile < 0.20 && curJaw < 0.14 && roughBrow < 0.14) {
            state.autoCalibFrames++;
            for (const k in blendMap) {
              state.autoCalibAccum[k] = (state.autoCalibAccum[k] || 0) + blendMap[k] / 20;
            }
            if (state.autoCalibFrames === 20) {
              state.baselineMap = Object.assign({}, state.autoCalibAccum);
            }
          }
        }

        const evaluated = evaluateEmotions(
          state.themeId,
          blendMap,
          state.baselineMap,
          audio.level,
          state.headMotion,
          { voiceStrain: audio.strain, jawSpeed: state.jawSpeed }
        );
        state.targetRatios = evaluated.ratios;
        state.targetIntensity = evaluated.intensity;
      } else {
        state.faceLostSec = (state.faceLostSec || 0) + frameDt;
        if (state.faceLostSec >= 0.42) {
          state.faceDetected = false;
        }
        state.jawSpeed *= 0.8;
        const decayed = stepNoFaceInertia(
          state.targetRatios,
          state.targetIntensity,
          audio.level,
          audio.strain,
          frameDt
        );
        state.targetRatios = decayed.ratios;
        state.targetIntensity = decayed.intensity;
      }
      return;
    }

    runOpticalFallback(video, audio, frameDt);
  }

  function runOpticalFallback(video, audio, frameDt) {
    const W = 48, H = 48;
    if (!state.fallbackCanvas) {
      state.fallbackCanvas = document.createElement('canvas');
      state.fallbackCanvas.width = W;
      state.fallbackCanvas.height = H;
      state.fallbackCtx = state.fallbackCanvas.getContext('2d', { willReadFrequently: true });
    }
    const ctx = state.fallbackCtx;
    ctx.drawImage(video, 0, 0, W, H);
    const img = ctx.getImageData(0, 0, W, H).data;
    const luma = new Float32Array(W * H);

    let skinWeight = 0, sumX = 0, sumY = 0, diffAcc = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const r = img[idx], g = img[idx + 1], b = img[idx + 2];
        const yVal = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        luma[y * W + x] = yVal;

        if (state.prevLumaFrame) {
          diffAcc += Math.abs(yVal - state.prevLumaFrame[y * W + x]);
        }
        const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
        if (r > 60 && cr > 132 && cr < 178 && cb > 76 && cb < 128) {
          const centerBias = 1.2 - Math.hypot(x / W - 0.5, y / H - 0.48);
          const w = Math.max(0.1, centerBias);
          skinWeight += w;
          sumX += (x / W) * w;
          sumY += (y / H) * w;
        }
      }
    }
    state.prevLumaFrame = luma;

    if (skinWeight > 18) {
      state.faceDetected = true;
      state.targetHead = {
        nx: sumX / skinWeight,
        ny: Math.max(0.2, sumY / skinWeight - 0.04),
        nr: 0.24
      };
      const motion = Math.min(1, (diffAcc / (W * H)) * 18);
      const pseudoBlend = {
        jawOpen: Math.min(1, audio.level * 0.9 + motion * 0.45),
        browDownLeft: motion * 0.55 + audio.level * 0.4,
        browDownRight: motion * 0.55 + audio.level * 0.4,
        mouthSmileLeft: (motion > 0.12 && audio.level < 0.2) ? motion * 0.7 : 0,
        mouthSmileRight: (motion > 0.12 && audio.level < 0.2) ? motion * 0.7 : 0
      };
      const evaluated = evaluateEmotions(
        state.themeId,
        pseudoBlend,
        null,
        audio.level,
        motion,
        { voiceStrain: audio.strain, jawSpeed: motion * 0.5 }
      );
      state.targetRatios = evaluated.ratios;
      state.targetIntensity = evaluated.intensity;
    } else {
      state.faceDetected = false;
      const decayed = stepNoFaceInertia(state.targetRatios, state.targetIntensity, audio.level, audio.strain, frameDt);
      state.targetRatios = decayed.ratios;
      state.targetIntensity = decayed.intensity;
    }
  }

  function stepInferenceAndSmoothing(dt) {
    if (state.mode === 'idle') return;

    if (state.mode === 'video') {
      if (dom.demoVideo && dom.demoVideo.readyState >= 2) {
        state.elapsedSec = dom.demoVideo.currentTime || 0;
        processActiveVideoFrame(dom.demoVideo);
      }
    } else if (state.mode === 'live') {
      state.elapsedSec = (performance.now() - state.startTimeMs) / 1000;
      processActiveVideoFrame(dom.video);
    }

    const gridAlpha = 1 - Math.exp(-dt * 11.5);
    const pillAlpha = 1 - Math.exp(-dt * 5.2);

    let sumGrid = 0;
    let sumPill = 0;
    for (let i = 0; i < 10; i++) {
      state.smoothRatios[i] += (state.targetRatios[i] - state.smoothRatios[i]) * gridAlpha;
      state.pillRatios[i]   += (state.targetRatios[i] - state.pillRatios[i]) * pillAlpha;
      if (state.smoothRatios[i] < 0.001) state.smoothRatios[i] = 0;
      if (state.pillRatios[i] < 0.001) state.pillRatios[i] = 0;
      sumGrid += state.smoothRatios[i];
      sumPill += state.pillRatios[i];
    }

    if (sumGrid > 0) {
      for (let i = 0; i < 10; i++) state.smoothRatios[i] /= sumGrid;
    }
    if (sumPill > 0) {
      for (let i = 0; i < 10; i++) state.pillRatios[i] /= sumPill;
    }

    state.gridPercentages = ratiosToExactPercentages(state.smoothRatios);

    let bestGridIdx = 0;
    for (let i = 1; i < 10; i++) {
      if (state.gridPercentages[i] > state.gridPercentages[bestGridIdx]) bestGridIdx = i;
    }
    state.dominantIdx = bestGridIdx;

    let bestPillIdx = 0;
    for (let i = 1; i < 10; i++) {
      if (state.pillRatios[i] > state.pillRatios[bestPillIdx]) bestPillIdx = i;
    }
    state.pillDominantIdx = bestPillIdx;

    state.smoothIntensity += (state.targetIntensity - state.smoothIntensity) * gridAlpha;
    if (state.smoothIntensity >= state.peakIntensity) {
      state.peakIntensity = state.smoothIntensity;
      state.peakHoldTimer = 1.4;
    } else if (state.peakHoldTimer > 0) {
      state.peakHoldTimer -= dt;
    } else {
      state.peakIntensity = Math.max(state.smoothIntensity, state.peakIntensity - dt * 0.18);
    }

    const targetAlpha = state.faceDetected ? 1 : 0;
    state.faceAlpha += (targetAlpha - state.faceAlpha) * (1 - Math.exp(-dt * 14));

    const theme = THEMES[state.themeId];
    const targetRGB = hexToRgb(theme.dimensions[state.pillDominantIdx].color);
    const colorAlpha = 1 - Math.exp(-dt * 10);
    for (let c = 0; c < 3; c++) {
      state.circleRGB[c] += (targetRGB[c] - state.circleRGB[c]) * colorAlpha;
    }

    const chartTime = state.elapsedSec;
    if (state.mode === 'video' && state.lastSampleSec > 0 && chartTime < state.lastSampleSec - 0.5) {
      state.history = [];
      state.lastSampleSec = -1;
    }

    if (state.lastSampleSec < 0 || chartTime - state.lastSampleSec >= 0.05) {
      state.history.push({
        t: chartTime,
        ratios: Float32Array.from(state.smoothRatios)
      });
      state.lastSampleSec = chartTime;
      const cutoff = chartTime - 32;
      while (state.history.length > 2 && state.history[0].t < cutoff) {
        state.history.shift();
      }
    }
  }

  function syncCanvasDPR(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return { w: 0, h: 0, dpr: 1 };
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    return { w, h, dpr };
  }

  function renderFaceOverlay(targetCtx, w, h, dt, isSnapshot = false) {
    const ctx = targetCtx;
    if (!isSnapshot) {
      ctx.clearRect(0, 0, w, h);
    }

    if (state.faceAlpha < 0.02 || state.mode === 'idle') return;

    const activeVideo = state.mode === 'live' ? dom.video : dom.demoVideo;
    const isLive = state.mode === 'live';
    let targetX, targetY, targetR;

    if (activeVideo && activeVideo.videoWidth > 0) {
      const rect = getVideoDisplayRect(activeVideo, w, h, isLive);
      const isMirrored = isLive && state.facingMode !== 'environment';
      const mx = isMirrored ? (1 - state.targetHead.nx) : state.targetHead.nx;
      targetX = rect.ox + mx * rect.rw;
      targetY = rect.oy + state.targetHead.ny * rect.rh;
      targetR = state.targetHead.nr * Math.min(rect.rw, rect.rh);
    } else {
      targetX = state.targetHead.nx * w;
      targetY = state.targetHead.ny * h;
      targetR = state.targetHead.nr * Math.min(w, h);
    }

    if (!state.smoothHead.inited || isSnapshot) {
      if (!state.smoothHead.inited) {
        state.smoothHead.x = targetX;
        state.smoothHead.y = targetY;
        state.smoothHead.r = targetR;
        state.smoothHead.inited = true;
      }
    } else {
      const posAlpha = 1 - Math.exp(-dt * 16);
      state.smoothHead.x += (targetX - state.smoothHead.x) * posAlpha;
      state.smoothHead.y += (targetY - state.smoothHead.y) * posAlpha;
      state.smoothHead.r += (targetR - state.smoothHead.r) * posAlpha;
    }

    const cx = isSnapshot ? (state.smoothHead.x / Math.max(1, dom.faceCanvas.clientWidth)) * w : state.smoothHead.x;
    const cy = isSnapshot ? (state.smoothHead.y / Math.max(1, dom.faceCanvas.clientHeight)) * h : state.smoothHead.y;
    const scaleFactor = isSnapshot ? (w / Math.max(1, dom.faceCanvas.clientWidth)) : 1;
    const r = Math.max(28 * scaleFactor, state.smoothHead.r * scaleFactor);

    const theme = THEMES[state.themeId];
    const pillIdx = state.pillDominantIdx;
    const pillLabel = theme.dimensions[pillIdx].label;
    const pillPct = Math.max(1, Math.min(99, Math.round(state.pillRatios[pillIdx] * 100)));
    const strokeColor = rgbCss(state.circleRGB, state.faceAlpha);

    ctx.save();
    ctx.globalAlpha = state.faceAlpha;

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.2 * scaleFactor;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const fontSize = Math.round(13 * scaleFactor);
    ctx.font = `700 ${fontSize}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
    const labelW = ctx.measureText(pillLabel).width;
    const pctStr = `${pillPct}%`;
    const pctW = ctx.measureText(pctStr).width;
    const padX = 10 * scaleFactor;
    const gapText = 6 * scaleFactor;
    const pillW = padX * 2 + labelW + gapText + pctW;
    const pillH = 27 * scaleFactor;

    const placeLeft = (cx + r * 0.75 + 24 * scaleFactor + pillW > w - 8 * scaleFactor);
    const placeUp = (cy + r * 0.75 + 22 * scaleFactor + pillH > h - 8 * scaleFactor);

    const angleDeg = placeLeft
      ? (placeUp ? 218 : 142)
      : (placeUp ? -38 : 38);
    const rad = (angleDeg * Math.PI) / 180;

    const tipX = cx + Math.cos(rad) * (r + 2 * scaleFactor);
    const tipY = cy + Math.sin(rad) * (r + 2 * scaleFactor);
    const lineLen = 22 * scaleFactor;
    const endX = cx + Math.cos(rad) * (r + lineLen);
    const endY = cy + Math.sin(rad) * (r + lineLen);

    ctx.strokeStyle = strokeColor;
    ctx.fillStyle = strokeColor;
    ctx.lineWidth = 1.6 * scaleFactor;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    const arrowLen = 6.5 * scaleFactor;
    const arrowSpread = 0.44;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX + Math.cos(rad - arrowSpread) * arrowLen, tipY + Math.sin(rad - arrowSpread) * arrowLen);
    ctx.lineTo(tipX + Math.cos(rad + arrowSpread) * arrowLen, tipY + Math.sin(rad + arrowSpread) * arrowLen);
    ctx.closePath();
    ctx.fill();

    let boxX = placeLeft ? (endX - pillW) : endX;
    let boxY = placeUp ? (endY - pillH) : (endY - pillH * 0.35);
    boxX = Math.max(6 * scaleFactor, Math.min(w - pillW - 6 * scaleFactor, boxX));
    boxY = Math.max(6 * scaleFactor, Math.min(h - pillH - 6 * scaleFactor, boxY));

    ctx.fillStyle = 'rgba(17, 21, 30, 0.88)';
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.5 * scaleFactor;
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, pillW, pillH, 7 * scaleFactor);
    ctx.fill();
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const textY = boxY + pillH * 0.5 + 0.5 * scaleFactor;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(pillLabel, boxX + padX, textY);
    ctx.fillStyle = theme.dimensions[pillIdx].color;
    ctx.fillText(pctStr, boxX + padX + labelW + gapText, textY);

    ctx.restore();
  }

  function renderStackedAreaChart(targetCtx, w, h, scaleFactor = 1) {
    const ctx = targetCtx;
    ctx.clearRect(0, 0, w, h);
    if (w < 40 || h < 40) return;

    const theme = THEMES[state.themeId];
    const padLeft = 36 * scaleFactor;
    const padRight = 8 * scaleFactor;
    const padTop = 7 * scaleFactor;
    const padBottom = 20 * scaleFactor;

    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;
    const plotRight = padLeft + plotW;
    const plotBottom = padTop + plotH;

    const nowT = state.elapsedSec;
    let winStart = 0;
    let winEnd = 10;
    if (nowT > 10 && nowT <= 25) {
      winStart = 0;
      winEnd = nowT;
    } else if (nowT > 25) {
      winStart = nowT - 25;
      winEnd = nowT;
    }
    const winSpan = Math.max(0.001, winEnd - winStart);

    ctx.fillStyle = '#1a202c';
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    const visible = [];
    for (let i = 0; i < state.history.length; i++) {
      const pt = state.history[i];
      if (pt.t >= winStart - 0.3 && pt.t <= nowT) {
        visible.push(pt);
      }
    }
    if (state.mode !== 'idle') {
      if (visible.length === 0 || nowT - visible[visible.length - 1].t > 0.005) {
        visible.push({ t: nowT, ratios: Float32Array.from(state.smoothRatios) });
      }
      if (visible.length === 1) {
        visible.unshift({ t: Math.max(0, nowT - 0.05), ratios: visible[0].ratios });
      }
    }

    const pts = visible.map((s) => {
      const clampedT = Math.max(winStart, Math.min(winEnd, s.t));
      const x = padLeft + ((clampedT - winStart) / winSpan) * plotW;
      const cum = new Float32Array(11);
      cum[0] = 0;
      let total = 0;
      for (let k = 0; k < 10; k++) total += Math.max(0, s.ratios[k]);
      const inv = total > 0 ? (1 / total) : 1;
      for (let k = 0; k < 10; k++) {
        cum[k + 1] = cum[k] + (total > 0 ? Math.max(0, s.ratios[k]) * inv : (k === 0 ? 1 : 0));
      }
      cum[10] = 1.0;
      return { x, t: clampedT, cum };
    });

    if (pts.length >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(padLeft, padTop, plotW, plotH);
      ctx.clip();

      const firstX = pts[0].x;
      const lastX = pts[pts.length - 1].x;

      for (let k = 9; k >= 0; k--) {
        let anyHeight = false;
        for (let i = 0; i < pts.length; i++) {
          if (pts[i].cum[k + 1] - pts[i].cum[k] > 0.002) {
            anyHeight = true;
            break;
          }
        }
        if (!anyHeight && k > 0) continue;

        ctx.fillStyle = theme.dimensions[k].color;
        ctx.beginPath();
        const y0 = plotBottom - pts[0].cum[k + 1] * plotH;
        ctx.moveTo(firstX, plotBottom);
        ctx.lineTo(firstX, y0);

        for (let i = 0; i < pts.length - 1; i++) {
          const pCurr = pts[i];
          const pNext = pts[i + 1];
          const yc = plotBottom - pCurr.cum[k + 1] * plotH;
          const yn = plotBottom - pNext.cum[k + 1] * plotH;
          const midX = (pCurr.x + pNext.x) * 0.5;
          const midY = (yc + yn) * 0.5;
          ctx.quadraticCurveTo(pCurr.x, yc, midX, midY);
        }

        const yLast = plotBottom - pts[pts.length - 1].cum[k + 1] * plotH;
        ctx.lineTo(lastX, yLast);
        ctx.lineTo(lastX, plotBottom);
        ctx.closePath();
        ctx.fill();
      }

      const placedBoxes = [];
      const labelFont = Math.round(11 * scaleFactor);
      ctx.font = `700 ${labelFont}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const winRadius = Math.max(2, Math.floor(pts.length * 0.06));
      for (let k = 0; k < 10; k++) {
        const label = theme.dimensions[k].label;
        const tw = ctx.measureText(label).width;
        if (lastX - firstX < tw + 14 * scaleFactor) continue;

        let bestMinThick = 0;
        let bestIdx = -1;

        for (let i = winRadius; i < pts.length - winRadius; i++) {
          const xPos = pts[i].x;
          if (xPos - tw * 0.55 < padLeft + 4 * scaleFactor || xPos + tw * 0.55 > lastX - 6 * scaleFactor) {
            continue;
          }
          let minThick = 1;
          for (let j = i - winRadius; j <= i + winRadius; j++) {
            const thick = pts[j].cum[k + 1] - pts[j].cum[k];
            if (thick < minThick) minThick = thick;
          }
          if (minThick > bestMinThick) {
            bestMinThick = minThick;
            bestIdx = i;
          }
        }

        if (bestIdx >= 0 && bestMinThick * plotH >= 17 * scaleFactor) {
          const p = pts[bestIdx];
          const lx = p.x;
          const ly = plotBottom - ((p.cum[k] + p.cum[k + 1]) * 0.5) * plotH;
          const box = {
            x0: lx - tw * 0.55,
            x1: lx + tw * 0.55,
            y0: ly - 8 * scaleFactor,
            y1: ly + 8 * scaleFactor
          };
          const collides = placedBoxes.some(
            (b) => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1)
          );
          if (!collides) {
            placedBoxes.push(box);
            ctx.fillStyle = '#181d27';
            ctx.fillText(label, lx, ly);
          }
        }
      }

      ctx.restore();
    }

    ctx.font = `600 ${Math.round(10 * scaleFactor)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const yTicks = [0, 0.25, 0.5, 0.75, 1.0];
    for (const ratio of yTicks) {
      const y = plotBottom - ratio * plotH;
      ctx.fillStyle = '#8b94a5';
      ctx.fillText(`${Math.round(ratio * 100)}%`, padLeft - 6 * scaleFactor, y);

      if (ratio > 0 && ratio < 1) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1 * scaleFactor;
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#8b94a5';
    const stepSec = winSpan <= 10.1 ? 2 : 5;
    const firstTick = Math.ceil(winStart / stepSec) * stepSec;
    for (let tTick = firstTick; tTick <= winEnd + 0.01; tTick += stepSec) {
      const x = padLeft + ((tTick - winStart) / winSpan) * plotW;
      if (x < padLeft - 2 || x > plotRight + 2) continue;
      const labelStr = tTick < 10 ? `0${tTick}s` : `${tTick}s`;
      ctx.fillText(labelStr, x, plotBottom + 5 * scaleFactor);
    }

    if (pts.length >= 1 && state.mode !== 'idle') {
      const lastPt = pts[pts.length - 1];
      const dom = state.dominantIdx;
      const midRatio = (lastPt.cum[dom] + lastPt.cum[dom + 1]) * 0.5;
      const dotX = lastPt.x;
      const dotY = plotBottom - midRatio * plotH;

      ctx.beginPath();
      ctx.arc(dotX, dotY, 4.8 * scaleFactor, 0, Math.PI * 2);
      ctx.fillStyle = '#141821';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dotX, dotY, 3.7 * scaleFactor, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dotX, dotY, 2.5 * scaleFactor, 0, Math.PI * 2);
      ctx.fillStyle = theme.dimensions[dom].color;
      ctx.fill();
    }
  }

  async function captureBattleReport() {
    if (state.mode === 'idle') {
      await startVideoAnalysis('./demo.mp4', '回马喷原片');
    }
    const W = 720;
    const H = 1280;
    const topH = Math.round(H * 0.465);
    const botH = H - topH;

    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d');

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, topH);

    const activeVideo = state.mode === 'live' ? dom.video : dom.demoVideo;
    const isLive = state.mode === 'live';

    if (activeVideo && activeVideo.videoWidth > 0) {
      const rect = getVideoDisplayRect(activeVideo, W, topH, isLive);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, topH);
      ctx.clip();
      if (isLive && state.facingMode !== 'environment') {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(activeVideo, rect.ox, rect.oy, rect.rw, rect.rh);
      ctx.restore();
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, topH);
    ctx.clip();
    renderFaceOverlay(ctx, W, topH, 0.016, true);
    ctx.restore();

    ctx.fillStyle = '#11151e';
    ctx.fillRect(0, topH, W, botH);

    const theme = THEMES[state.themeId];
    const pctInt = Math.round(state.smoothIntensity * 100);
    const padX = 24;
    let curY = topH + 26;

    ctx.font = '700 24px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = '#e5e7eb';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('情绪强度', padX, curY);

    ctx.font = '800 28px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${pctInt}%`, padX + 108, curY);

    const barX = padX + 190;
    const barW = 330;
    const barH = 18;
    ctx.fillStyle = '#252b37';
    ctx.beginPath();
    ctx.roundRect(barX, curY - barH * 0.5, barW, barH, 999);
    ctx.fill();

    if (pctInt > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(barX, curY - barH * 0.5, (barW * pctInt) / 100, barH, 999);
      ctx.clip();
      const g = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      g.addColorStop(0, '#5be7c4');
      g.addColorStop(0.26, '#86efac');
      g.addColorStop(0.55, '#fde047');
      g.addColorStop(0.78, '#fb923c');
      g.addColorStop(1, '#f85c58');
      ctx.fillStyle = g;
      ctx.fillRect(barX, curY - barH * 0.5, barW, barH);
      ctx.restore();
    }

    ctx.font = '600 21px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'right';
    ctx.fillText(dom.timerText.textContent, W - padX, curY);

    curY += 30;
    const cellW = (W - padX * 2) / 5;
    const cellH = 68;
    for (let i = 0; i < 10; i++) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const cx = padX + col * cellW;
      const cy = curY + row * (cellH + 6);
      const dim = theme.dimensions[i];
      const val = state.gridPercentages[i];
      const isDom = (i === state.dominantIdx && val > 0);

      if (isDom) {
        const [r, g, b] = hexToRgb(dim.color);
        ctx.fillStyle = `rgba(${r},${g},${b},0.22)`;
        ctx.fillRect(cx, cy, cellW - 6, cellH);
        ctx.fillStyle = dim.color;
        ctx.fillRect(cx, cy, cellW - 6, 3.5);
      }

      ctx.beginPath();
      ctx.arc(cx + 12, cy + 20, 5, 0, Math.PI * 2);
      ctx.fillStyle = val > 0 ? dim.color : '#4b5565';
      ctx.fill();

      ctx.textAlign = 'left';
      ctx.font = '700 20px -apple-system, "PingFang SC", sans-serif';
      ctx.fillStyle = val > 0 ? '#f3f4f6' : '#525b6b';
      ctx.fillText(dim.label, cx + 23, cy + 20);

      ctx.font = '800 25px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = val > 0 ? dim.color : '#525b6b';
      ctx.fillText(`${val}%`, cx + 23, cy + 49);
    }

    const chartTop = curY + (cellH + 6) * 2 + 8;
    const chartH = H - chartTop - 32;
    const subChart = document.createElement('canvas');
    subChart.width = W - 16;
    subChart.height = chartH;
    renderStackedAreaChart(subChart.getContext('2d'), subChart.width, subChart.height, 1.85);
    ctx.drawImage(subChart, 8, chartTop);

    ctx.font = '600 16px -apple-system, "PingFang SC", sans-serif';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.textAlign = 'center';
    ctx.fillText(`AI 实时情绪遥测仪 · ${theme.name}`, W * 0.5, H - 14);

    const dataUrl = out.toDataURL('image/png');
    dom.snapPreviewImg.src = dataUrl;
    dom.btnDownloadSnap.href = dataUrl;
    dom.btnDownloadSnap.download = `情绪遥测战报_${Date.now()}.png`;
    dom.snapModal.classList.remove('hidden');
  }

  function updateQrSvg(urlText) {
    const cleanUrl = (urlText || '').trim() || location.href;
    dom.qrSvgBox.innerHTML = window.LocalQRCode.toSVG(cleanUrl);
  }

  async function openQrModal() {
    let bestUrl = location.href;
    if ((location.hostname === 'localhost' || location.hostname === '127.0.0.1') && location.protocol.startsWith('http')) {
      try {
        const res = await fetch('./api/info');
        if (res.ok) {
          const info = await res.json();
          if (info.https_url) bestUrl = info.https_url;
          else if (info.lan_url) bestUrl = info.lan_url;
        }
      } catch (_) {}
    }
    dom.qrUrlInput.value = bestUrl;
    updateQrSvg(bestUrl);
    dom.qrModal.classList.remove('hidden');
  }

  function registerPWA() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      dom.btnPwaInstall.classList.remove('hidden');
    });
    dom.btnPwaInstall.addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      dom.btnPwaInstall.classList.add('hidden');
    });
  }

  let lastFrameMs = performance.now();
  let uiDomTick = 0;

  function mainLoop(nowMs) {
    const dt = Math.min(0.1, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    stepInferenceAndSmoothing(dt);

    const fDim = syncCanvasDPR(dom.faceCanvas);
    if (fDim.w > 0) {
      faceCtx.save();
      faceCtx.scale(fDim.dpr, fDim.dpr);
      renderFaceOverlay(faceCtx, fDim.w, fDim.h, dt, false);
      faceCtx.restore();
    }

    const cDim = syncCanvasDPR(dom.chartCanvas);
    if (cDim.w > 0) {
      chartCtx.save();
      chartCtx.scale(cDim.dpr, cDim.dpr);
      renderStackedAreaChart(chartCtx, cDim.w, cDim.h, 1);
      chartCtx.restore();
    }

    uiDomTick += dt;
    if (uiDomTick >= 0.045) {
      uiDomTick = 0;
      updateDashboardDOM();
    }

    requestAnimationFrame(mainLoop);
  }

  function bindEvents() {
    dom.btnStartCamera.addEventListener('click', () => startCamera(state.facingMode));
    dom.btnStartDemo.addEventListener('click', () => startVideoAnalysis('./demo.mp4', '回马喷原片'));
    dom.btnSwitchLive.addEventListener('click', () => startCamera(state.facingMode));

    if (dom.btnStartUpload) dom.btnStartUpload.addEventListener('click', openVideoPicker);
    if (dom.btnUploadVideo) dom.btnUploadVideo.addEventListener('click', openVideoPicker);
    if (dom.videoFileInput) {
      dom.videoFileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) handleCustomVideoFile(file);
      });
    }

    if (dom.hudShell) {
      dom.hudShell.addEventListener('dragover', (e) => {
        e.preventDefault();
      });
      dom.hudShell.addEventListener('drop', (e) => {
        e.preventDefault();
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file && file.type.startsWith('video/')) {
          handleCustomVideoFile(file);
        }
      });
    }

    if (dom.btnDemoSound) {
      dom.btnDemoSound.addEventListener('click', toggleDemoSound);
    }
    if (dom.demoVideo) {
      dom.demoVideo.addEventListener('loadedmetadata', applyDemoVideoFit);
      dom.demoVideo.addEventListener('loadeddata', () => {
        if (state.mode === 'video') {
          state.videoReady = true;
          applyDemoVideoFit();
        }
      });
    }

    document.addEventListener('pointerdown', () => {
      if (state.mode === 'video' && !state.videoMediaSource) {
        connectVideoAnalyserIfRunning();
      }
    }, { passive: true });

    dom.themePills.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTheme = btn.dataset.theme;
        if (!THEMES[nextTheme] || nextTheme === state.themeId) return;
        state.themeId = nextTheme;
        dom.themePills.forEach((b) => b.classList.toggle('active', b === btn));
        buildEmotionGrid();
      });
    });

    dom.btnMic.addEventListener('click', toggleMicrophone);
    dom.btnFlip.addEventListener('click', () => {
      const nextFacing = state.facingMode === 'user' ? 'environment' : 'user';
      startCamera(nextFacing);
    });
    dom.btnCalibrate.addEventListener('click', calibrateBaselineNow);
    dom.btnSnap.addEventListener('click', captureBattleReport);

    dom.btnQr.addEventListener('click', openQrModal);
    dom.btnCloseQr.addEventListener('click', () => dom.qrModal.classList.add('hidden'));
    dom.qrModal.addEventListener('click', (e) => {
      if (e.target === dom.qrModal) dom.qrModal.classList.add('hidden');
    });
    dom.qrUrlInput.addEventListener('input', (e) => updateQrSvg(e.target.value));
    dom.btnCopyUrl.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(dom.qrUrlInput.value.trim());
        dom.btnCopyUrl.textContent = '已复制';
        setTimeout(() => { dom.btnCopyUrl.textContent = '复制'; }, 1400);
      } catch (_) {
        dom.qrUrlInput.select();
        document.execCommand('copy');
      }
    });

    dom.btnCloseSnap.addEventListener('click', () => dom.snapModal.classList.add('hidden'));
    dom.snapModal.addEventListener('click', (e) => {
      if (e.target === dom.snapModal) dom.snapModal.classList.add('hidden');
    });

    const params = new URLSearchParams(location.search);
    if (params.get('theme') && THEMES[params.get('theme')]) {
      state.themeId = params.get('theme');
      dom.themePills.forEach((b) => b.classList.toggle('active', b.dataset.theme === state.themeId));
    }
    if (params.get('demo') === '1') {
      startVideoAnalysis('./demo.mp4', '回马喷原片');
    }
  }

  function bootstrap() {
    buildEmotionGrid();
    checkEnvironmentTips();
    bindEvents();
    registerPWA();
    requestAnimationFrame(mainLoop);
    setTimeout(() => initFaceLandmarker(), 120);
  }

  bootstrap();
})();
