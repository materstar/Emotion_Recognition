#!/usr/bin/env node
/**
 * build.mjs
 * 腾讯云 EdgeOne Pages / 通用 Node.js 静态站点打包脚本
 * - 复制前端静态页面到 dist/
 * - 优先从 node_modules/@mediapipe/tasks-vision 复制 MediaPipe 0.10.18 JS + WASM（零外网波动）
 * - 多国内/国际镜像拉取 52 维微表情模型 dist/vendor/face_landmarker.task
 * - 原生拉取 Bilibili 干净原片 BV17MCBBCEun 到 dist/demo.mp4（不裁剪任何画面）
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DIST_DIR = path.join(__dirname, 'dist');
const VENDOR_DIR = path.join(DIST_DIR, 'vendor');
const WASM_DIR = path.join(VENDOR_DIR, 'wasm');

const MP_VERSION = '0.10.18';
const BVID = 'BV17MCBBCEun';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const STATIC_FILES = [
  'index.html',
  'styles.css',
  'themes.js',
  'qrcode.js',
  'app.js',
  'manifest.json',
  'sw.js',
  'icon.svg',
];

const MEDIAPIPE_FILES = [
  { rel: 'vision_bundle.mjs', dest: path.join(VENDOR_DIR, 'vision_bundle.mjs'), minBytes: 50_000, kind: 'js' },
  { rel: 'wasm/vision_wasm_internal.js', dest: path.join(WASM_DIR, 'vision_wasm_internal.js'), minBytes: 50_000, kind: 'js' },
  { rel: 'wasm/vision_wasm_internal.wasm', dest: path.join(WASM_DIR, 'vision_wasm_internal.wasm'), minBytes: 1_000_000, kind: 'wasm' },
  { rel: 'wasm/vision_wasm_nosimd_internal.js', dest: path.join(WASM_DIR, 'vision_wasm_nosimd_internal.js'), minBytes: 50_000, kind: 'js' },
  { rel: 'wasm/vision_wasm_nosimd_internal.wasm', dest: path.join(WASM_DIR, 'vision_wasm_nosimd_internal.wasm'), minBytes: 1_000_000, kind: 'wasm' },
];

const MODEL_MIRRORS = [
  'https://hf-mirror.com/ipsilondev/mediapipe-face-landmarker/resolve/main/face_landmarker.task',
  'https://hf-mirror.com/litert-community/MediaPipe-FaceLandmarker/resolve/main/face_landmarker.task',
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'https://materstar.github.io/Emotion_Recognition/vendor/face_landmarker.task',
];

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62,
  11, 36, 20, 34, 44, 52,
];

function validateBuffer(buf, minBytes, kind) {
  if (!buf || buf.length < minBytes) return false;
  if (kind === 'wasm') {
    return buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;
  }
  if (kind === 'task') {
    // MediaPipe .task bundle is a ZIP archive starting with 'PK'
    return buf[0] === 0x50 && buf[1] === 0x4b;
  }
  if (kind === 'mp4') {
    return buf.length > 16 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (kind === 'js') {
    const head = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
    return !head.startsWith('<!doctype') && !head.startsWith('<html');
  }
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 45_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadFromMirrors(urls, destPath, minBytes, kind, extraHeaders = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  for (const url of urls) {
    try {
      console.log(`  [download] ${path.basename(destPath)} <- ${url}`);
      const res = await fetchWithTimeout(
        url,
        { headers: { 'User-Agent': UA, ...extraHeaders } },
        60_000
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!validateBuffer(buf, minBytes, kind)) {
        throw new Error(`invalid ${kind} payload (${buf.length} bytes)`);
      }
      fs.writeFileSync(destPath, buf);
      console.log(`  [ok] ${path.basename(destPath)} (${(buf.length / 1024).toFixed(1)} KB)`);
      return true;
    } catch (err) {
      console.warn(`  [mirror skip] ${url}: ${err.message}`);
    }
  }
  return false;
}

function tryCopyExisting(candidates, destPath, minBytes, kind) {
  for (const src of candidates) {
    if (fs.existsSync(src)) {
      const buf = fs.readFileSync(src);
      if (validateBuffer(buf, minBytes, kind)) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, buf);
        console.log(`  [local] ${path.basename(destPath)} <- ${path.relative(__dirname, src)} (${(buf.length / 1024).toFixed(1)} KB)`);
        return true;
      }
    }
  }
  return false;
}

function getMixinKey(orig) {
  return MIXIN_KEY_ENC_TAB.map((i) => orig[i] || '').join('').slice(0, 32);
}

function encWbi(params, imgKey, subKey) {
  const mixinKey = getMixinKey(imgKey + subKey);
  const signed = { ...params, wts: Math.floor(Date.now() / 1000) };
  const keys = Object.keys(signed).sort();
  const usp = new URLSearchParams();
  for (const k of keys) {
    usp.append(k, String(signed[k]).replace(/[!'()*]/g, ''));
  }
  const query = usp.toString();
  const wRid = crypto.createHash('md5').update(query + mixinKey).digest('hex');
  usp.append('w_rid', wRid);
  return usp.toString();
}

function hasFfmpeg() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function fetchBilibiliDemoMp4(destPath) {
  const referer = `https://www.bilibili.com/video/${BVID}/`;
  const cookies = [`b_nut=${Math.floor(Date.now() / 1000)}`, 'CURRENT_FNVAL=4048'];

  const getJson = async (url) => {
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          'User-Agent': UA,
          Referer: referer,
          Accept: 'application/json, text/plain, */*',
          Cookie: cookies.join('; '),
        },
      },
      25_000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  };

  try {
    const spi = await getJson('https://api.bilibili.com/x/frontend/finger/spi');
    if (spi?.code === 0 && spi?.data) {
      if (spi.data.b_3) cookies.push(`buvid3=${spi.data.b_3}`);
      if (spi.data.b_4) cookies.push(`buvid4=${spi.data.b_4}`);
    }
  } catch (err) {
    console.warn(`  [bili] finger/spi skip: ${err.message}`);
  }

  const view = await getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${BVID}`);
  if (view?.code !== 0 || !view?.data) {
    throw new Error(`view api failed: ${view?.code} ${view?.message}`);
  }
  const { aid, cid, title } = view.data;
  console.log(`  [bili] resolved ${BVID}: aid=${aid}, cid=${cid}, title=${title}`);

  const nav = await getJson('https://api.bilibili.com/x/web-interface/nav');
  const wbiImg = nav?.data?.wbi_img || {};
  const imgKey = (wbiImg.img_url || '').split('/').pop().split('.')[0];
  const subKey = (wbiImg.sub_url || '').split('/').pop().split('.')[0];

  const ffmpegAvailable = hasFfmpeg();
  const qnOrder = ffmpegAvailable ? [64, 32, 16] : [32, 64, 16];
  const attempts = [];

  if (imgKey && subKey) {
    for (const qn of qnOrder) {
      const qs = encWbi(
        { bvid: BVID, avid: aid, cid, qn, fnval: 1, platform: 'html5', high_quality: 1 },
        imgKey,
        subKey
      );
      attempts.push(`https://api.bilibili.com/x/player/wbi/playurl?${qs}`);
    }
  }
  for (const qn of qnOrder) {
    attempts.push(
      `https://api.bilibili.com/x/player/playurl?avid=${aid}&bvid=${BVID}&cid=${cid}&qn=${qn}&fnval=1&platform=html5&high_quality=1`
    );
  }

  const rawTmp = path.join(DIST_DIR, '.raw_demo.mp4');
  for (const apiUrl of attempts) {
    try {
      const play = await getJson(apiUrl);
      const durl0 = play?.data?.durl?.[0];
      if (play?.code !== 0 || !durl0?.url) continue;

      const mediaUrls = [durl0.url, ...(durl0.backup_url || [])].filter(Boolean);
      const ok = await downloadFromMirrors(mediaUrls, rawTmp, 200_000, 'mp4', {
        Referer: referer,
        Origin: 'https://www.bilibili.com',
        Cookie: cookies.join('; '),
      });
      if (!ok) continue;

      if (ffmpegAvailable) {
        try {
          console.log('  [bili] optimizing uncropped stream with ffmpeg +faststart...');
          execFileSync(
            'ffmpeg',
            [
              '-y',
              '-i', rawTmp,
              '-vf', "scale='min(720,iw)':-2",
              '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '23',
              '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
              '-movflags', '+faststart',
              destPath,
            ],
            { stdio: 'ignore' }
          );
          if (fs.existsSync(destPath) && fs.statSync(destPath).size > 200_000) {
            fs.rmSync(rawTmp, { force: true });
            return true;
          }
        } catch (ffErr) {
          console.warn(`  [bili] ffmpeg optimize skipped, using raw MP4: ${ffErr.message}`);
        }
      }

      fs.renameSync(rawTmp, destPath);
      return true;
    } catch (err) {
      console.warn(`  [bili] playurl attempt failed: ${err.message}`);
    }
  }

  fs.rmSync(rawTmp, { force: true });
  return false;
}

async function main() {
  console.log('=== Building Emotion Recognition HUD into dist/ ===');
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(WASM_DIR, { recursive: true });

  // 1. Copy static site files
  for (const file of STATIC_FILES) {
    const src = path.join(__dirname, file);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required static file: ${file}`);
    }
    fs.copyFileSync(src, path.join(DIST_DIR, file));
  }
  console.log(`  [static] copied ${STATIC_FILES.length} core files`);

  // 2. Copy or download MediaPipe 0.10.18 bundle & WASM files
  for (const item of MEDIAPIPE_FILES) {
    const localCandidates = [
      path.join(__dirname, 'node_modules', '@mediapipe', 'tasks-vision', item.rel),
      path.join(__dirname, 'vendor', item.rel),
    ];
    if (tryCopyExisting(localCandidates, item.dest, item.minBytes, item.kind)) {
      continue;
    }
    const mirrors = [
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/${item.rel}`,
      `https://fastly.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/${item.rel}`,
      `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}/${item.rel}`,
      `https://registry.npmmirror.com/@mediapipe/tasks-vision/${MP_VERSION}/files/${item.rel}`,
      `https://materstar.github.io/Emotion_Recognition/vendor/${item.rel}`,
    ];
    const ok = await downloadFromMirrors(mirrors, item.dest, item.minBytes, item.kind);
    if (!ok) {
      throw new Error(`Failed to fetch required MediaPipe asset: ${item.rel}`);
    }
  }

  // 3. Copy or download 52D Face Landmarker model
  const modelDest = path.join(VENDOR_DIR, 'face_landmarker.task');
  const hasLocalModel = tryCopyExisting(
    [path.join(__dirname, 'vendor', 'face_landmarker.task')],
    modelDest,
    1_000_000,
    'task'
  );
  if (!hasLocalModel) {
    const ok = await downloadFromMirrors(MODEL_MIRRORS, modelDest, 1_000_000, 'task');
    if (!ok) {
      throw new Error('Failed to download face_landmarker.task from all mirrors');
    }
  }

  // 4. Copy or download clean Bilibili original video BV17MCBBCEun -> dist/demo.mp4
  const demoDest = path.join(DIST_DIR, 'demo.mp4');
  let hasDemo = tryCopyExisting([path.join(__dirname, 'demo.mp4')], demoDest, 200_000, 'mp4');
  if (!hasDemo) {
    try {
      hasDemo = await fetchBilibiliDemoMp4(demoDest);
    } catch (err) {
      console.warn(`  [bili] API download failed: ${err.message}`);
    }
  }
  if (!hasDemo) {
    hasDemo = await downloadFromMirrors(
      ['https://materstar.github.io/Emotion_Recognition/demo.mp4'],
      demoDest,
      200_000,
      'mp4'
    );
  }
  if (!hasDemo) {
    console.warn('  [warn] demo.mp4 unavailable; camera & custom video upload will still work.');
  }

  // Summary
  const summarize = (dir, prefix = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        summarize(full, `${prefix}${entry.name}/`);
      } else {
        const sizeKb = (fs.statSync(full).size / 1024).toFixed(1);
        console.log(`  dist/${prefix}${entry.name} (${sizeKb} KB)`);
      }
    }
  };
  console.log('=== Build output summary ===');
  summarize(DIST_DIR);
}

main().catch((err) => {
  console.error('[BUILD FAILED]', err);
  process.exit(1);
});
