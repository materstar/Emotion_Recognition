/**
 * themes.js
 * 三套 10 维情绪主题定义 + 干净校准版 MediaPipe 52 维 ARKit 面部微表情 (Blendshapes) & 持续声压融合计算引擎
 * - 还原第一版精准稳定的 FACS 肌肉组合逻辑，并修复正常张嘴说话与戴眼镜/低头看手机导致的误判
 * - 仅对明显高于正常讲话音量的持续呐喊 (loudVoice) 进行红温加成，彻底消除辅音与单字锯齿尖峰
 */
(function (global) {
  'use strict';

  const PALETTE = {
    mint:   '#44CE9B', // 0: 平静
    blue:   '#79A6F8', // 1: 无奈
    purple: '#B790FC', // 2: 不甘
    yellow: '#F6CD4C', // 3: 自我安慰
    orange: '#F09142', // 4: 恨铁不成钢
    red:    '#F85C58', // 5: 愤怒
    pink:   '#F68CB2', // 6: 痛苦
    cyan:   '#42C4F5', // 7: 遗憾
    tan:    '#DDA366', // 8: 克制
    silver: '#D5DCE6'  // 9: 失望
  };

  const THEMES = {
    meme: {
      id: 'meme',
      name: '🔥 红温破防 (十维遥测)',
      shortName: '🔥 红温破防',
      subtitle: '实时微表情 + 声压红温十维遥测面板',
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

  function sym(a, b) {
    return Math.max(a, b) * 0.56 + Math.min(a, b) * 0.44;
  }

  function evaluateEmotions(themeId, blendMap, baselineMap, loudVoice, headMotion, sustainedClose) {
    const get = (name, dz = 0.06) => {
      const raw = blendMap[name] || 0;
      const base = (baselineMap && baselineMap[name]) ? baselineMap[name] * 0.7 : 0;
      return deadzone(Math.max(0, raw - base), dz);
    };

    const smileL = get('mouthSmileLeft', 0.08);
    const smileR = get('mouthSmileRight', 0.08);
    const smile = sym(smileL, smileR);
    const smileAsym = Math.abs(smileL - smileR);

    const browDown = sym(get('browDownLeft', 0.08), get('browDownRight', 0.08));
    const browInnerUp = get('browInnerUp', 0.08);
    const browOuterUp = sym(get('browOuterUpLeft', 0.08), get('browOuterUpRight', 0.08));

    const eyeWide = sym(get('eyeWideLeft', 0.08), get('eyeWideRight', 0.08));
    const eyeSquint = sym(get('eyeSquintLeft', 0.10), get('eyeSquintRight', 0.10));
    const eyeClose = clamp01(sustainedClose || 0);

    const noseSneer = sym(get('noseSneerLeft', 0.07), get('noseSneerRight', 0.07));
    const cheekSquint = sym(get('cheekSquintLeft', 0.09), get('cheekSquintRight', 0.09));
    const cheekPuff = get('cheekPuff', 0.08);

    const jawOpen = get('jawOpen', 0.08);
    const jawForward = get('jawForward', 0.07);
    const jawSide = Math.max(get('jawLeft', 0.08), get('jawRight', 0.08));

    const frown = sym(get('mouthFrownLeft', 0.08), get('mouthFrownRight', 0.08));
    const press = sym(get('mouthPressLeft', 0.08), get('mouthPressRight', 0.08));
    const roll = sym(get('mouthRollLower', 0.08), get('mouthRollUpper', 0.08));
    const shrug = sym(get('mouthShrugLower', 0.09), get('mouthShrugUpper', 0.09));
    const stretch = sym(get('mouthStretchLeft', 0.08), get('mouthStretchRight', 0.08));
    const pucker = Math.max(get('mouthPucker', 0.10), get('mouthFunnel', 0.09));
    const upperUp = sym(get('mouthUpperUpLeft', 0.08), get('mouthUpperUpRight', 0.08));
    const lowerDown = sym(get('mouthLowerDownLeft', 0.09), get('mouthLowerDownRight', 0.09));
    const dimple = sym(get('mouthDimpleLeft', 0.08), get('mouthDimpleRight', 0.08));

    const shout = clamp01(loudVoice || 0);
    const motion = clamp01(headMotion || 0);

    const expressiveJaw = jawOpen * clamp01(browDown * 1.6 + browInnerUp * 1.2 + eyeWide * 1.2 + upperUp * 1.2 + noseSneer * 1.4 + shout * 1.5);

    const muscleActivation = clamp01(
      smile * 1.2 +
      browDown * 1.35 +
      browInnerUp * 1.15 +
      browOuterUp * 0.85 +
      eyeWide * 1.05 +
      noseSneer * 1.3 +
      expressiveJaw * 1.2 +
      frown * 1.2 +
      press * 1.05 +
      roll * 1.0 +
      shrug * 0.85 +
      stretch * 1.1 +
      upperUp * 1.05 +
      cheekPuff * 0.85 +
      shout * 1.15 +
      motion * 0.35
    );

    const scores = new Array(10).fill(0);

    if (themeId === 'meme') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.12), 1.65) * 1.65);
      scores[1] = 0.04 + shrug * 1.35 + cheekPuff * 1.2 + smileAsym * 1.5 + browInnerUp * 0.55 + dimple * 0.7;
      scores[2] = 0.02 + jawForward * 1.35 + jawSide * 1.25 + roll * 1.05 + browDown * 0.72 + frown * 0.65;
      scores[3] = 0.01 + smile * 2.5 + cheekSquint * 0.85 + (smile * browInnerUp) * 1.1;
      scores[4] = 0.02 + browDown * 1.35 + noseSneer * 1.5 + upperUp * 1.05 + motion * 0.55 + shout * 0.45;
      scores[5] = 0.01 +
        (browDown * (0.65 + jawOpen * 1.9 + noseSneer * 1.6 + upperUp * 1.3 + eyeWide * 0.9)) +
        (jawOpen * (noseSneer * 1.5 + upperUp * 1.3 + lowerDown * 0.75)) +
        (pucker * browDown) * 1.1 +
        Math.pow(shout, 1.3) * (1.35 + jawOpen * 1.45 + browDown * 1.25);
      scores[6] = 0.02 +
        browInnerUp * 1.25 +
        stretch * 1.55 +
        (eyeSquint * (frown + jawOpen * 0.7 + browInnerUp)) * 1.6 +
        eyeClose * (0.75 + browInnerUp * 1.2 + frown * 0.9) +
        lowerDown * 0.65;
      scores[7] = 0.02 + browInnerUp * 1.05 + frown * 1.15 + browOuterUp * 0.65 + pucker * 0.5;
      scores[8] = 0.02 + press * 2.1 + roll * 1.5 + dimple * 1.1 + cheekPuff * 0.6;
      scores[9] = 0.02 + frown * 1.25 + shrug * 0.8 + eyeClose * (jawOpen < 0.2 ? 0.95 : 0.25);
    } else if (themeId === 'campus') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.1), 1.6) * 1.55);
      scores[1] = 0.03 + eyeWide * 2.15 + browOuterUp * 1.15 + (jawOpen > 0.12 && browDown < 0.12 ? jawOpen * 0.85 : 0);
      scores[2] = 0.02 + browDown * 1.75 + eyeSquint * 1.0 + jawSide * 1.1 + motion * 0.4;
      scores[3] = 0.01 + smile * 2.45 + cheekSquint * 0.8 + smileAsym * 1.1;
      scores[4] = 0.02 + browInnerUp * 1.25 + noseSneer * 1.25 + shrug * 1.05 + frown * 0.85;
      scores[5] = 0.01 +
        (browDown * (0.65 + jawOpen * 1.85 + noseSneer * 1.5 + upperUp * 1.2)) +
        Math.pow(shout, 1.3) * (1.4 + jawOpen * 1.35 + browDown * 1.2);
      scores[6] = 0.02 +
        (jawOpen * (eyeClose * 1.6 + eyeSquint * 1.1)) * 1.9 +
        stretch * 1.45 +
        browInnerUp * 1.05 +
        frown * 0.9;
      scores[7] = 0.03 + browOuterUp * 1.35 + (smile * 0.5 + press * 0.6) + motion * 0.65;
      scores[8] = 0.02 + press * 2.1 + roll * 1.6 + dimple * 1.2 + (cheekSquint * press) * 1.7 + cheekPuff * 1.05;
      scores[9] = 0.03 + eyeClose * 1.55 + frown * 0.45;
    } else {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.12), 1.65) * 1.65);
      scores[1] = 0.04 + (browDown > 0.05 && browDown < 0.38 ? browDown * 1.05 : 0) + eyeSquint * 0.65 + (1 - motion) * 0.06;
      scores[2] = 0.02 + browDown * 1.15 + browInnerUp * 0.85 + jawSide * 1.2 + shrug * 1.0;
      scores[3] = 0.01 + smile * 2.6 + cheekSquint * 1.15;
      scores[4] = 0.01 + noseSneer * 2.15 + upperUp * 1.55 + frown * 0.45;
      scores[5] = 0.01 +
        browDown * 1.4 +
        jawForward * 1.1 +
        (jawOpen * browDown) * 1.95 +
        Math.pow(shout, 1.3) * (1.35 + browDown + jawOpen);
      scores[6] = 0.02 + browInnerUp * 1.65 + frown * 1.65 + stretch * 0.8;
      scores[7] = 0.01 + eyeWide * 1.95 + browOuterUp * 1.45 + (jawOpen * (eyeWide + browOuterUp + 0.25)) * 1.6;
      scores[8] = 0.02 + press * 2.1 + roll * 1.6 + dimple * 1.1;
      scores[9] = 0.02 + eyeClose * 1.7 + (jawOpen * eyeClose) * 1.3;
    }

    let sum = 0;
    for (let i = 0; i < 10; i++) {
      scores[i] = Math.pow(Math.max(0, scores[i]), 1.35);
      if (scores[i] < 0.02) scores[i] = 0;
      sum += scores[i];
    }
    if (sum <= 0.0001) {
      scores[0] = 1;
      sum = 1;
    }

    const ratios = scores.map((s) => s / sum);

    const nonCalmRatio = clamp01(1 - ratios[0]);
    const highArousalBoost = (ratios[5] * 0.40 + ratios[6] * 0.26 + ratios[4] * 0.20 + ratios[3] * 0.16);
    const rawIntensity = clamp01(
      0.12 +
      nonCalmRatio * 0.54 +
      muscleActivation * 0.30 +
      highArousalBoost +
      shout * 0.22
    );

    return {
      ratios,
      intensity: clamp01(rawIntensity)
    };
  }

  function stepNoFaceInertia(prevRatios, prevIntensity, loudVoice, dt) {
    const next = prevRatios.slice();
    const shout = clamp01(loudVoice || 0);

    if (shout > 0.15) {
      next[5] += shout * 0.65 * dt;
      next[4] += shout * 0.35 * dt;
    }

    const acuteDecay = Math.exp(-dt * (shout > 0.15 ? 0.35 : 0.78));
    const releasedAnger = next[5] * (1 - acuteDecay);
    next[5] *= acuteDecay;
    next[3] *= Math.exp(-dt * 0.85);

    if (prevIntensity > 0.48 && releasedAnger > 0.0005) {
      next[6] += releasedAnger * 0.34;
      next[7] += releasedAnger * 0.26;
      next[9] += releasedAnger * 0.20;
      next[1] += releasedAnger * 0.20;
    }

    const calmPull = (1 - Math.exp(-dt * 0.12)) * (shout < 0.12 ? 1 : 0.25);
    next[0] += calmPull * 0.35;

    let sum = 0;
    for (let i = 0; i < 10; i++) {
      if (next[i] < 0.002) next[i] = 0;
      sum += next[i];
    }
    const ratios = sum > 0 ? next.map((v) => v / sum) : [1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const floor = shout > 0.15 ? clamp01(0.40 + shout * 0.45) : 0.14;
    const intensity = Math.max(floor, prevIntensity * Math.exp(-dt * 0.15));

    return { ratios, intensity: clamp01(intensity) };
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

  global.EmotionThemes = {
    PALETTE,
    THEMES,
    evaluateEmotions,
    stepNoFaceInertia,
    ratiosToExactPercentages
  };
})(window);
