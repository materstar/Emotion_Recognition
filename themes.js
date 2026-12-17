/**
 * themes.js
 * 三套 10 维情绪主题定义 + 52 维 ARKit 面部微表情 (Blendshapes) & 声压融合计算引擎
 * 图层顺序 0..9 严格对应原视频 2×5 网格顺序及 100% 堆叠面积图自底向上顺序。
 */
(function (global) {
  'use strict';

  const PALETTE = {
    mint:   '#44CE9B',
    blue:   '#79A6F8',
    purple: '#B790FC',
    yellow: '#F6CD4C',
    orange: '#F09142',
    red:    '#F85C58',
    pink:   '#F68CB2',
    cyan:   '#42C4F5',
    tan:    '#DDA366',
    silver: '#D5DCE6'
  };

  const THEMES = {
    meme: {
      id: 'meme',
      name: '🔥 红温破防 (原视频同款)',
      shortName: '🔥 红温破防',
      subtitle: '1:1 复刻《GPT 6.3看玩机器回马喷Niko》十维情绪面板',
      dimensions: [
        { key: 'calm',       label: '平静',       color: PALETTE.mint },
        { key: 'helpless',   label: '无奈',       color: PALETTE.blue },
        { key: 'unwilling',  label: '不甘',       color: PALETTE.purple },
        { key: 'cope',       label: '自我安慰',   color: PALETTE.yellow },
        { key: 'frustrated', label: '恨铁不成钢', color: PALETTE.orange },
        { key: 'anger',      label: '愤怒',       color: PALETTE.red },
        { key: 'pain',       label: '痛苦',       color: PALETTE.pink },
        { key: 'regret',     label: '遗憾',       color: PALETTE.cyan },
        { key: 'restraint',  label: '克制',       color: PALETTE.tan },
        { key: 'letdown',    label: '失望',       color: PALETTE.silver }
      ]
    },
    campus: {
      id: 'campus',
      name: '🎓 早八课堂 (大学生状态)',
      shortName: '🎓 早八大学生',
      subtitle: '专为课堂/讲座现场互动定制的精神状态实时监测',
      dimensions: [
        { key: 'calm',       label: '情绪稳定',   color: PALETTE.mint },
        { key: 'naive',      label: '清澈愚蠢',   color: PALETTE.blue },
        { key: 'cpu_burn',   label: 'CPU干烧',    color: PALETTE.purple },
        { key: 'fake_smile', label: '强颜欢笑',   color: PALETTE.yellow },
        { key: 'existential',label: '怀疑人生',   color: PALETTE.orange },
        { key: 'ddl_rage',   label: 'DDL红温',    color: PALETTE.red },
        { key: 'morning_8',  label: '早八痛苦',   color: PALETTE.pink },
        { key: 'pretend_ok', label: '假装听懂',   color: PALETTE.cyan },
        { key: 'hold_laugh', label: '憋笑克制',   color: PALETTE.tan },
        { key: 'zoned_out',  label: '灵魂出窍',   color: PALETTE.silver }
      ]
    },
    psych: {
      id: 'psych',
      name: '🧠 标准微表情 (心理学十维)',
      shortName: '🧠 微表情心理',
      subtitle: '基于 FACS 面部动作编码系统的通用十维情绪识别',
      dimensions: [
        { key: 'calm',       label: '平静',       color: PALETTE.mint },
        { key: 'focus',      label: '专注',       color: PALETTE.blue },
        { key: 'confused',   label: '困惑',       color: PALETTE.purple },
        { key: 'joy',        label: '愉悦',       color: PALETTE.yellow },
        { key: 'disgust',    label: '厌恶',       color: PALETTE.orange },
        { key: 'anger',      label: '愤怒',       color: PALETTE.red },
        { key: 'sadness',    label: '悲伤',       color: PALETTE.pink },
        { key: 'surprise',   label: '惊讶',       color: PALETTE.cyan },
        { key: 'restraint',  label: '克制',       color: PALETTE.tan },
        { key: 'fatigue',    label: '疲惫',       color: PALETTE.silver }
      ]
    }
  };

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function deadzone(v, dz) {
    if (v <= dz) return 0;
    return clamp01((v - dz) / (1 - dz));
  }

  function evaluateEmotions(themeId, blendMap, baselineMap, audioLevel, headMotion) {
    const get = (name, dz = 0.05) => {
      const raw = blendMap[name] || 0;
      const base = (baselineMap && baselineMap[name]) ? baselineMap[name] * 0.65 : 0;
      return deadzone(Math.max(0, raw - base), dz);
    };
    const rawVal = (name) => blendMap[name] || 0;

    const smileL = get('mouthSmileLeft', 0.06);
    const smileR = get('mouthSmileRight', 0.06);
    const smile = (smileL + smileR) * 0.5;
    const smileAsym = Math.abs(smileL - smileR);

    const browDown = (get('browDownLeft', 0.06) + get('browDownRight', 0.06)) * 0.5;
    const browInnerUp = get('browInnerUp', 0.06);
    const browOuterUp = (get('browOuterUpLeft', 0.06) + get('browOuterUpRight', 0.06)) * 0.5;

    const eyeWide = (get('eyeWideLeft', 0.05) + get('eyeWideRight', 0.05)) * 0.5;
    const eyeSquint = (get('eyeSquintLeft', 0.07) + get('eyeSquintRight', 0.07)) * 0.5;
    const eyeClose = (rawVal('eyeBlinkLeft') + rawVal('eyeBlinkRight')) * 0.5;
    const gazeDrift = Math.max(
      (rawVal('eyeLookUpLeft') + rawVal('eyeLookUpRight')) * 0.5,
      (rawVal('eyeLookOutLeft') + rawVal('eyeLookInRight')) * 0.5,
      (rawVal('eyeLookInLeft') + rawVal('eyeLookOutRight')) * 0.5
    );

    const noseSneer = (get('noseSneerLeft', 0.05) + get('noseSneerRight', 0.05)) * 0.5;
    const cheekSquint = (get('cheekSquintLeft', 0.06) + get('cheekSquintRight', 0.06)) * 0.5;
    const cheekPuff = get('cheekPuff', 0.05);

    const jawOpen = get('jawOpen', 0.05);
    const jawForward = get('jawForward', 0.05);
    const jawSide = Math.max(get('jawLeft', 0.05), get('jawRight', 0.05));

    const frown = (get('mouthFrownLeft', 0.05) + get('mouthFrownRight', 0.05)) * 0.5;
    const press = (get('mouthPressLeft', 0.05) + get('mouthPressRight', 0.05)) * 0.5;
    const roll = (get('mouthRollLower', 0.05) + get('mouthRollUpper', 0.05)) * 0.5;
    const shrug = (get('mouthShrugLower', 0.06) + get('mouthShrugUpper', 0.06)) * 0.5;
    const stretch = (get('mouthStretchLeft', 0.05) + get('mouthStretchRight', 0.05)) * 0.5;
    const pucker = Math.max(get('mouthPucker', 0.07), get('mouthFunnel', 0.06));
    const upperUp = (get('mouthUpperUpLeft', 0.05) + get('mouthUpperUpRight', 0.05)) * 0.5;
    const lowerDown = (get('mouthLowerDownLeft', 0.06) + get('mouthLowerDownRight', 0.06)) * 0.5;
    const dimple = (get('mouthDimpleLeft', 0.05) + get('mouthDimpleRight', 0.05)) * 0.5;

    const voice = clamp01(audioLevel || 0);
    const motion = clamp01(headMotion || 0);

    const muscleActivation = clamp01(
      smile * 1.15 +
      browDown * 1.35 +
      browInnerUp * 1.15 +
      browOuterUp * 0.85 +
      eyeWide * 1.1 +
      noseSneer * 1.3 +
      jawOpen * 1.25 +
      frown * 1.2 +
      press * 1.1 +
      roll * 1.05 +
      shrug * 0.9 +
      stretch * 1.1 +
      upperUp * 1.1 +
      cheekPuff * 0.9 +
      voice * 1.1 +
      motion * 0.45
    );

    const scores = new Array(10).fill(0);

    if (themeId === 'meme') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.18), 1.8) * 1.55);
      scores[1] = 0.04 + shrug * 1.35 + cheekPuff * 1.2 + gazeDrift * 0.75 + smileAsym * 1.5 + browInnerUp * 0.55 + dimple * 0.7;
      scores[2] = 0.02 + jawForward * 1.4 + jawSide * 1.3 + roll * 1.1 + browDown * 0.75 + frown * 0.65;
      scores[3] = 0.01 + smile * 2.45 + cheekSquint * 0.85 + (smile * browInnerUp) * 1.2;
      scores[4] = 0.02 + browDown * 1.45 + noseSneer * 1.55 + upperUp * 1.05 + motion * 0.75 + voice * 0.55;
      scores[5] = 0.01 +
        (jawOpen * (0.65 + browDown * 1.6 + upperUp * 1.2 + eyeWide * 0.9)) * 1.85 +
        (browDown * noseSneer) * 1.6 +
        (pucker * browDown) * 1.1 +
        Math.pow(voice, 1.25) * (1.35 + jawOpen * 1.4 + browDown * 1.1);
      scores[6] = 0.02 +
        browInnerUp * 1.25 +
        stretch * 1.65 +
        (eyeSquint * (frown + jawOpen + browInnerUp)) * 1.8 +
        (eyeClose > 0.35 ? (eyeClose - 0.3) * (0.9 + browInnerUp + jawOpen) : 0) +
        lowerDown * 0.85;
      scores[7] = 0.02 + browInnerUp * 1.05 + frown * 1.15 + browOuterUp * 0.65 + pucker * 0.55;
      scores[8] = 0.02 + press * 2.15 + roll * 1.55 + dimple * 1.15 + cheekPuff * 0.65;
      const lowEnergyDroop = (eyeClose > 0.22 && jawOpen < 0.2) ? (eyeClose - 0.2) * 1.15 : 0;
      scores[9] = 0.03 + frown * 1.25 + shrug * 0.85 + lowEnergyDroop + gazeDrift * 0.55;
    } else if (themeId === 'campus') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.15), 1.75) * 1.45);
      scores[1] = 0.03 + eyeWide * 2.15 + browOuterUp * 1.15 + (jawOpen > 0.08 && jawOpen < 0.45 ? jawOpen * 1.1 : 0);
      scores[2] = 0.02 + browDown * 1.85 + eyeSquint * 1.1 + jawSide * 1.15 + motion * 0.5;
      scores[3] = 0.01 + smile * 2.4 + cheekSquint * 0.8 + smileAsym * 1.1;
      scores[4] = 0.02 + browInnerUp * 1.3 + noseSneer * 1.25 + shrug * 1.1 + frown * 0.9;
      scores[5] = 0.01 +
        (jawOpen * (0.65 + browDown * 1.5 + upperUp * 1.2)) * 1.85 +
        Math.pow(voice, 1.25) * (1.4 + jawOpen * 1.3) +
        (browDown * noseSneer) * 1.4;
      scores[6] = 0.02 +
        (jawOpen * (eyeClose * 1.6 + eyeSquint * 1.2)) * 2.2 +
        stretch * 1.55 +
        browInnerUp * 1.05 +
        frown * 0.95;
      scores[7] = 0.03 + browOuterUp * 1.35 + (smile * 0.55 + press * 0.6) + motion * 0.85;
      scores[8] = 0.02 + press * 2.1 + roll * 1.65 + dimple * 1.25 + (cheekSquint * press) * 1.8 + cheekPuff * 1.1;
      const zoned = (eyeClose > 0.20 ? (eyeClose - 0.18) * 1.65 : 0) + gazeDrift * 1.15;
      scores[9] = 0.04 + zoned;
    } else {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.2), 1.8) * 1.55);
      scores[1] = 0.04 + (browDown > 0.04 && browDown < 0.4 ? browDown * 1.1 : 0) + eyeSquint * 0.75 + (1 - motion) * 0.08;
      scores[2] = 0.02 + browDown * 1.2 + browInnerUp * 0.85 + jawSide * 1.25 + shrug * 1.05;
      scores[3] = 0.01 + smile * 2.55 + cheekSquint * 1.15;
      scores[4] = 0.01 + noseSneer * 2.15 + upperUp * 1.55 + frown * 0.5;
      scores[5] = 0.01 +
        browDown * 1.45 +
        jawForward * 1.2 +
        (jawOpen * browDown) * 1.9 +
        Math.pow(voice, 1.3) * (1.25 + browDown + jawOpen);
      scores[6] = 0.02 + browInnerUp * 1.65 + frown * 1.65 + stretch * 0.85;
      scores[7] = 0.01 + eyeWide * 1.95 + browOuterUp * 1.45 + (jawOpen * (eyeWide + browOuterUp + 0.35)) * 1.75;
      scores[8] = 0.02 + press * 2.1 + roll * 1.6 + dimple * 1.1;
      scores[9] = 0.03 + (eyeClose > 0.22 ? (eyeClose - 0.2) * 1.85 : 0) + (jawOpen * eyeClose) * 1.4;
    }

    let sum = 0;
    for (let i = 0; i < 10; i++) {
      scores[i] = Math.pow(Math.max(0, scores[i]), 1.42);
      if (scores[i] < 0.018) scores[i] = 0;
      sum += scores[i];
    }
    if (sum <= 0.0001) {
      scores[0] = 1;
      sum = 1;
    }

    const ratios = scores.map((s) => s / sum);

    const nonCalmRatio = clamp01(1 - ratios[0]);
    const highArousalBoost = (ratios[5] * 0.42 + ratios[6] * 0.28 + ratios[4] * 0.22 + ratios[3] * 0.16);
    const rawIntensity = clamp01(
      0.10 +
      nonCalmRatio * 0.56 +
      muscleActivation * 0.34 +
      highArousalBoost +
      voice * 0.22
    );

    return {
      ratios,
      intensity: clamp01(rawIntensity)
    };
  }

  function ratiosToExactPercentages(ratios) {
    let total = 0;
    for (let i = 0; i < ratios.length; i++) total += Math.max(0, ratios[i]);
    if (total <= 0) return [100, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    const exact = ratios.map((r) => (Math.max(0, r) / total) * 100);
    const floored = exact.map((v) => Math.floor(v));
    let remainderSum = 100 - floored.reduce((a, b) => a + b, 0);

    const order = exact
      .map((v, idx) => ({ idx, rem: v - floored[idx] }))
      .sort((a, b) => b.rem - a.rem);

    for (let k = 0; k < remainderSum && k < order.length; k++) {
      floored[order[k].idx] += 1;
    }
    return floored;
  }

  function evaluateDemoTimeline(tSec) {
    const t = tSec % 47;
    const keyframes = [
      [0.0,  0.24, [56, 26,  0,  4,  0,  0,  0,  4, 10,  0], true,   0.00,  0.00],
      [4.5,  0.32, [34, 38,  4,  6,  0,  0,  0,  5, 13,  0], true,  -0.02,  0.01],
      [9.0,  0.39, [18, 28,  6, 16,  0,  0,  0,  6, 22,  4], true,   0.02,  0.02],
      [14.0, 0.44, [26, 32,  9, 12,  0,  0,  0,  6,  9,  6], true,  -0.01,  0.00],
      [18.2, 0.48, [30, 28, 12,  4,  4,  0,  0,  8,  6,  8], true,   0.01, -0.01],
      [19.1, 0.84, [ 0,  2,  3,  0, 18, 71,  4,  0,  0,  2], true,   0.04, -0.03],
      [21.5, 0.92, [ 0,  0,  2,  0, 15, 76,  5,  0,  0,  2], true,  -0.03, -0.02],
      [24.5, 0.86, [ 0,  0,  4,  0, 28, 42, 22,  0,  0,  4], true,   0.03,  0.01],
      [28.5, 0.82, [ 0,  3, 18,  0, 34, 24, 15,  4,  0,  2], true,  -0.02,  0.02],
      [32.5, 0.78, [ 0,  6, 36,  0, 12, 10,  8, 22,  2,  4], true,   0.01,  0.01],
      [36.5, 0.74, [ 0, 12, 14,  0, 10,  4, 14, 32,  4, 10], true,   0.00,  0.03],
      [38.2, 0.81, [ 0, 14, 10,  0, 12,  2, 24, 24,  0, 14], false,  0.00,  0.00],
      [40.2, 0.87, [ 0, 15,  6,  0,  8,  0, 33, 21,  0, 17], false,  0.00,  0.00],
      [43.5, 0.68, [ 0, 18,  8,  0, 24,  0, 18, 16,  0, 16], false,  0.00,  0.00],
      [47.0, 0.48, [ 6, 22,  6,  0, 30,  0, 10, 12,  0, 14], false,  0.00,  0.00]
    ];

    let k0 = keyframes[0];
    let k1 = keyframes[keyframes.length - 1];
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (t >= keyframes[i][0] && t <= keyframes[i + 1][0]) {
        k0 = keyframes[i];
        k1 = keyframes[i + 1];
        break;
      }
    }

    const span = Math.max(0.001, k1[0] - k0[0]);
    const u = clamp01((t - k0[0]) / span);
    const s = u * u * (3 - 2 * u);

    const ratios = new Array(10);
    for (let i = 0; i < 10; i++) {
      const base = k0[2][i] * (1 - s) + k1[2][i] * s;
      const wave = base > 1.5 ? Math.sin(t * 5.3 + i * 1.7) * 0.8 : 0;
      ratios[i] = Math.max(0, (base + wave) / 100);
    }

    const intensity = clamp01(k0[1] * (1 - s) + k1[1] * s + Math.sin(t * 6.5) * 0.012);
    const faceVisible = t < 38.0;
    const headX = 0.5 + (k0[4] * (1 - s) + k1[4] * s) + Math.sin(t * 3.1) * 0.008;
    const headY = 0.44 + (k0[5] * (1 - s) + k1[5] * s) + Math.cos(t * 2.4) * 0.007;

    return {
      t,
      ratios,
      intensity,
      faceVisible,
      headX,
      headY,
      headRadiusNorm: 0.235 + Math.sin(t * 2.8) * 0.005
    };
  }

  global.EmotionThemes = {
    PALETTE,
    THEMES,
    evaluateEmotions,
    ratiosToExactPercentages,
    evaluateDemoTimeline
  };
})(window);
