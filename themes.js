/**
 * themes.js
 * 三套 10 维情绪主题定义 + 100% 原生端侧 52 维 ARKit 面部微表情 (Blendshapes) & 实时声纹融合计算引擎
 * - 零硬编码时间轴：所有摄像头画面与任意视频文件均通过同一套端侧多模态推理管线实时解算
 * - 双侧主导加权 (bi)：兼顾正脸与 3/4 侧脸（如看副屏、侧头）的微表情灵敏度
 */
(function (global) {
  'use strict';

  // 1:1 调色盘（自底向上堆叠色块高辨识度且柔和）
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
      subtitle: '实时微表情 + 声纹红温十维遥测面板',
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

  // 正脸对称时等价于均值，3/4 侧脸时保留近机位一侧的微表情灵敏度
  function bi(a, b) {
    return Math.max(a, b) * 0.68 + Math.min(a, b) * 0.32;
  }

  /**
   * 从 MediaPipe 52 维 Blendshapes + 个人基线校准值 + 实时声压/高频声带紧绷度 + 头部与下颌运动速率
   * 原生提取高层 FACS 面部动作编码特征并映射至当前主题的 10 个情绪维度与总强度。
   */
  function evaluateEmotions(themeId, blendMap, baselineMap, audioLevel, headMotion, extra) {
    const get = (name, dz = 0.045) => {
      const raw = blendMap[name] || 0;
      const base = (baselineMap && baselineMap[name]) ? baselineMap[name] * 0.6 : 0;
      return deadzone(Math.max(0, raw - base), dz);
    };
    const rawVal = (name) => blendMap[name] || 0;

    const voice = clamp01(audioLevel || 0);
    const voiceStrain = clamp01((extra && extra.voiceStrain) || 0);
    const jawSpeed = clamp01((extra && extra.jawSpeed) || 0);
    const motion = clamp01(headMotion || 0);

    const smileL = get('mouthSmileLeft', 0.055);
    const smileR = get('mouthSmileRight', 0.055);
    const smile = bi(smileL, smileR);
    const smileAsym = Math.abs(smileL - smileR);

    const browDown = bi(get('browDownLeft', 0.05), get('browDownRight', 0.05));
    const browInnerUp = get('browInnerUp', 0.05);
    const browOuterUp = bi(get('browOuterUpLeft', 0.055), get('browOuterUpRight', 0.055));

    const eyeWide = bi(get('eyeWideLeft', 0.045), get('eyeWideRight', 0.045));
    const eyeSquint = bi(get('eyeSquintLeft', 0.06), get('eyeSquintRight', 0.06));
    const eyeClose = bi(rawVal('eyeBlinkLeft'), rawVal('eyeBlinkRight'));
    const gazeDrift = Math.max(
      bi(rawVal('eyeLookUpLeft'), rawVal('eyeLookUpRight')),
      Math.max(rawVal('eyeLookOutLeft'), rawVal('eyeLookOutRight'))
    );

    const noseSneer = bi(get('noseSneerLeft', 0.045), get('noseSneerRight', 0.045));
    const cheekSquint = bi(get('cheekSquintLeft', 0.055), get('cheekSquintRight', 0.055));
    const cheekPuff = get('cheekPuff', 0.045);

    const jawOpen = get('jawOpen', 0.045);
    const jawForward = get('jawForward', 0.045);
    const jawSide = Math.max(get('jawLeft', 0.045), get('jawRight', 0.045));

    const frown = bi(get('mouthFrownLeft', 0.045), get('mouthFrownRight', 0.045));
    const press = bi(get('mouthPressLeft', 0.045), get('mouthPressRight', 0.045));
    const roll = bi(get('mouthRollLower', 0.045), get('mouthRollUpper', 0.045));
    const shrug = bi(get('mouthShrugLower', 0.05), get('mouthShrugUpper', 0.05));
    const stretch = bi(get('mouthStretchLeft', 0.045), get('mouthStretchRight', 0.045));
    const pucker = Math.max(get('mouthPucker', 0.06), get('mouthFunnel', 0.05));
    const upperUp = bi(get('mouthUpperUpLeft', 0.045), get('mouthUpperUpRight', 0.045));
    const lowerDown = bi(get('mouthLowerDownLeft', 0.05), get('mouthLowerDownRight', 0.05));
    const dimple = bi(get('mouthDimpleLeft', 0.045), get('mouthDimpleRight', 0.045));

    const muscleActivation = clamp01(
      smile * 1.15 +
      browDown * 1.4 +
      browInnerUp * 1.2 +
      browOuterUp * 0.85 +
      eyeWide * 1.1 +
      noseSneer * 1.35 +
      jawOpen * 1.25 +
      frown * 1.25 +
      press * 1.1 +
      roll * 1.05 +
      shrug * 0.9 +
      stretch * 1.15 +
      upperUp * 1.15 +
      cheekPuff * 0.9 +
      voice * 1.05 +
      voiceStrain * 0.85 +
      jawSpeed * 0.55 +
      motion * 0.45
    );

    const vocalRage =
      Math.pow(voice, 1.2) * (0.95 + voiceStrain * 1.65 + jawOpen * 1.35 + browDown * 1.15 + jawSpeed * 0.85) +
      voiceStrain * (1.25 + jawOpen * 1.2 + upperUp * 0.9);

    const scores = new Array(10).fill(0);

    if (themeId === 'meme') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.2), 1.8) * 1.55);
      scores[1] = 0.04 + shrug * 1.35 + cheekPuff * 1.2 + gazeDrift * 0.72 + smileAsym * 1.5 + browInnerUp * 0.55 + dimple * 0.7;
      scores[2] = 0.02 + jawForward * 1.4 + jawSide * 1.3 + roll * 1.1 + browDown * 0.78 + frown * 0.65 + jawSpeed * 0.45;
      scores[3] = 0.01 + smile * 2.45 + cheekSquint * 0.85 + (smile * browInnerUp) * 1.2;
      scores[4] = 0.02 + browDown * 1.45 + noseSneer * 1.55 + upperUp * 1.1 + motion * 0.8 + jawSpeed * 0.6 + voice * 0.55;
      scores[5] = 0.01 +
        (jawOpen * (0.65 + browDown * 1.65 + upperUp * 1.25 + lowerDown * 0.8 + eyeWide * 0.9)) * 1.85 +
        (browDown * (noseSneer + upperUp)) * 1.5 +
        (pucker * browDown) * 1.1 +
        vocalRage;
      scores[6] = 0.02 +
        browInnerUp * 1.3 +
        stretch * 1.7 +
        (eyeSquint * (frown + jawOpen + browInnerUp + 0.25)) * 1.75 +
        (eyeClose > 0.34 ? (eyeClose - 0.3) * (0.95 + browInnerUp + jawOpen + voice * 0.6) : 0) +
        lowerDown * 0.85;
      scores[7] = 0.02 + browInnerUp * 1.05 + frown * 1.18 + browOuterUp * 0.65 + pucker * 0.55;
      scores[8] = 0.02 + press * 2.15 + roll * 1.55 + dimple * 1.15 + cheekPuff * 0.65;
      const lowEnergyDroop = (eyeClose > 0.22 && jawOpen < 0.2) ? (eyeClose - 0.2) * 1.18 : 0;
      scores[9] = 0.03 + frown * 1.25 + shrug * 0.85 + lowEnergyDroop + gazeDrift * 0.52;
    } else if (themeId === 'campus') {
      scores[0] = Math.max(0.01, Math.pow(clamp01(1.0 - muscleActivation * 1.16), 1.75) * 1.45);
      scores[1] = 0.03 + eyeWide * 2.15 + browOuterUp * 1.15 + (jawOpen > 0.08 && jawOpen < 0.45 ? jawOpen * 1.1 : 0);
      scores[2] = 0.02 + browDown * 1.85 + eyeSquint * 1.1 + jawSide * 1.15 + motion * 0.5 + jawSpeed * 0.45;
      scores[3] = 0.01 + smile * 2.4 + cheekSquint * 0.8 + smileAsym * 1.1;
      scores[4] = 0.02 + browInnerUp * 1.3 + noseSneer * 1.25 + shrug * 1.1 + frown * 0.9;
      scores[5] = 0.01 +
        (jawOpen * (0.65 + browDown * 1.55 + upperUp * 1.2)) * 1.85 +
        (browDown * noseSneer) * 1.4 +
        vocalRage;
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
        vocalRage;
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
    const highArousalBoost = (ratios[5] * 0.44 + ratios[6] * 0.28 + ratios[4] * 0.22 + ratios[3] * 0.16);
    const rawIntensity = clamp01(
      0.10 +
      nonCalmRatio * 0.55 +
      muscleActivation * 0.34 +
      highArousalBoost +
      voice * 0.20 +
      voiceStrain * 0.18
    );

    return {
      ratios,
      intensity: clamp01(rawIntensity)
    };
  }

  function stepNoFaceInertia(prevRatios, prevIntensity, voiceLevel, voiceStrain, dt) {
    const next = prevRatios.slice();
    const voice = clamp01(voiceLevel || 0);
    const strain = clamp01(voiceStrain || 0);

    if (voice > 0.06) {
      next[5] += (voice * strain * 1.4) * dt;
      next[4] += (voice * 0.45) * dt;
      next[6] += (voice * (0.55 + (1 - strain) * 0.35)) * dt;
      next[7] += (voice * 0.35) * dt;
    }

    const acuteDecay = Math.exp(-dt * (voice > 0.15 ? 0.45 : 0.95));
    const releasedAnger = next[5] * (1 - acuteDecay);
    next[5] *= acuteDecay;
    next[3] *= Math.exp(-dt * 0.9);

    if (prevIntensity > 0.48 && releasedAnger > 0.0005) {
      next[6] += releasedAnger * 0.34;
      next[7] += releasedAnger * 0.26;
      next[9] += releasedAnger * 0.20;
      next[1] += releasedAnger * 0.20;
    }

    const calmPull = (1 - Math.exp(-dt * 0.14)) * (voice < 0.08 ? 1 : 0.25);
    next[0] += calmPull * 0.35;

    let sum = 0;
    for (let i = 0; i < 10; i++) {
      if (next[i] < 0.002) next[i] = 0;
      sum += next[i];
    }
    const ratios = sum > 0 ? next.map((v) => v / sum) : [1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const targetFloor = voice > 0.06 ? clamp01(0.28 + voice * 0.55 + strain * 0.25) : 0.16;
    const intensity = Math.max(targetFloor, prevIntensity * Math.exp(-dt * (voice > 0.08 ? 0.08 : 0.18)));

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
