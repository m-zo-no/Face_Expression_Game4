"use strict";

/* =========================================
   基本設定
========================================= */

const $ = id => document.getElementById(id);

const video = $("video");
const word = $("word");
const meter = $("meter");
const statusEl = $("status");
const hintEl = $("hint");

const FACE_ASSETS =
  "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619/";

/* =========================================
   修正：赤色の制限時間メーターを非表示
   緑色の達成度メーターはそのまま
========================================= */

const timeTrack =
  document.querySelector(".timeTrack");

if (timeTrack) {

  timeTrack.hidden = true;

}

/* 普通の顔を測定する時間 */

const BASELINE_MS = 5000;

/* 1問の制限時間 */

const QUESTION_MS = 10000;

/* 通常の表情のキープ時間 */

const HOLD_MS = 2000;

/* =========================================
   修正：ウインク専用設定
========================================= */

/* ウインクのキープ時間：0.2秒 */

const WINK_MS = 200;

/* 一時的な判定の揺れを0.25秒まで許容 */

const WINK_GAP_MS = 250;

/* 閉じる目の判定：普段の85%以下 */

const WINK_CLOSED = 0.85;

/* 開いている目の判定：普段の50%以上 */

const WINK_OPEN = 0.50;

/* 左右の目の開きの差：10%以上 */

const WINK_DIFF = 0.10;

/* =========================================
   修正：びっくり専用設定
========================================= */

/* びっくりのキープ時間：0.5秒 */

const SURPRISE_HOLD_MS = 500;

/* 一時的な判定の揺れを0.25秒まで許容 */

const SURPRISE_GAP_MS = 250;

/* 両目の平均が普段の105%以上 */

const SURPRISE_AVERAGE = 1.05;

/* 開きが小さい方の目が普段の98%以上 */

const SURPRISE_MIN = 0.98;

/* 正解表示時間 */

const RESULT_MS = 1500;

/* 顔認識が途切れたと判断する時間 */

const MAX_GAP_MS = 350;

/* カウントダウン音を開始する秒数 */

const COUNTDOWN_SOUND_FROM = 3;

/* =========================================
   9種類のお題
   ヒントはすべて横一列
========================================= */

const TASKS = {

  smile: {

    title: "えがお",

    hint:
      "<ruby>口<rt>くち</rt></ruby>の はしを " +
      "<ruby>上<rt>あ</rt></ruby>げてね！"

  },

  sad: {

    title: "かなしい",

    hint:
      "<ruby>目<rt>め</rt></ruby>を " +
      "<ruby>細<rt>ほそ</rt></ruby>くしてね！"

  },

  surprise: {

    title: "びっくり",

    hint:
      "<ruby>目<rt>め</rt></ruby>を " +
      "<ruby>大<rt>おお</rt></ruby>きくしてね！"

  },

  open: {

    title:
      "<ruby>口<rt>くち</rt></ruby>を<br>" +
      "<ruby>大<rt>おお</rt></ruby>きく<br>" +
      "<ruby>開<rt>あ</rt></ruby>ける",

    hint:
      "あーん！と " +
      "<ruby>口<rt>くち</rt></ruby>を " +
      "<ruby>開<rt>あ</rt></ruby>けてね！"

  },

  wink: {

    title: "ウインク",

    hint:
      "かたほうの " +
      "<ruby>目<rt>め</rt></ruby>を とじてね！"

  },

  blink: {

    title: "まばたき",

    hint:
      "<ruby>目<rt>め</rt></ruby>を " +
      "２かい パチパチしてね！"

  },

  tongue: {

    title: "ペロペロ",

    hint:
      "<ruby>口<rt>くち</rt></ruby>をあけて " +
      "したを よこに うごかしてね！"

  },

  nod: {

    title: "うなずく",

    hint:
      "うん！うん！と ゆっくり ２かい うなずいてね！"

  },

  shake: {

    title: "イヤイヤ",

    hint:
      "かおを ゆっくり みぎ・ひだりに むけてね！"

  }

};

/* =========================================
   ゲームの状態
========================================= */

let state = "title";

let session = 0;

let stream = null;
let faceMesh = null;
let detectionJob = null;

let frameId = 0;
let clockId = 0;
let resultTimer = 0;
let questionTimer = 0;

let audio = null;
let soundBus = null;

let order = [];
let currentTask = null;

let questionCount = 0;
let correctCount = 0;
let questionSerial = 0;

let baseline = null;
let samples = [];
let recent = [];

let neutralAt = null;
let previousAt = null;
let holdAt = null;

let questionStart = 0;

let lastVideoTime = -1;
let videoAdvancedAt = 0;

let motion = {};

let confettiId = 0;

/* カウントダウンの重複防止 */

let lastCountdown = -1;

/* =========================================
   画面切り替え
========================================= */

function show(screen) {

  for (const name of [
    "title",
    "game",
    "done",
    "error"
  ]) {

    $(name).hidden = name !== screen;

  }

}

/* =========================================
   判定メッセージ
========================================= */

function setStatus(text) {

  if (statusEl.textContent !== text) {

    statusEl.textContent = text;

  }

}

/* =========================================
   数字・OK表示
========================================= */

function setWord(text, className = "") {

  if (word.textContent !== text) {

    word.textContent = text;

  }

  const nextClass =
    className ? `word ${className}` : "word";

  if (word.className !== nextClass) {

    word.className = nextClass;

  }

}

/* =========================================
   達成度ゲージ
========================================= */

function setMeter(value) {

  meter.value = Math.max(
    0,
    Math.min(1, value)
  );

}

/* =========================================
   ヒントを横一列に自動調整
========================================= */

function fitHint() {

  if ($("game").hidden) return;

  const area = hintEl.parentElement;

  if (!area || area.clientWidth <= 0) {
    return;
  }

  /* いったんCSSの標準サイズに戻す */

  hintEl.style.fontSize = "";
  hintEl.style.transform = "";

  const available = area.clientWidth - 8;

  if (available <= 0) return;

  let size = parseFloat(
    getComputedStyle(hintEl).fontSize
  );

  /* 横幅に収まるまで少しずつ小さくする */

  while (
    hintEl.scrollWidth > available &&
    size > 12
  ) {

    size -= 0.5;

    hintEl.style.fontSize = `${size}px`;

  }

  /* とても小さい画面では横方向だけ縮小 */

  if (hintEl.scrollWidth > available) {

    const ratio =
      available / hintEl.scrollWidth;

    hintEl.style.transform =
      `scaleX(${ratio})`;

  }

}

function setHint(html) {

  hintEl.innerHTML = html;

  fitHint();

  requestAnimationFrame(fitHint);

}

/* 画面の向きが変わったときに再調整 */

window.addEventListener("resize", fitHint);

if (document.fonts) {

  document.fonts.ready.then(fitHint);

}

/* =========================================
   お手本イラスト
========================================= */

function makeIllustration(task) {

  let eyes = `

    <ellipse
      cx="67" cy="83"
      rx="7" ry="11"
      fill="#58372c"/>

    <ellipse
      cx="133" cy="83"
      rx="7" ry="11"
      fill="#58372c"/>

    <circle
      cx="65" cy="79"
      r="2.5"
      fill="white"/>

    <circle
      cx="131" cy="79"
      r="2.5"
      fill="white"/>

  `;

  let brows = `

    <path d="M51 62 Q67 54 80 62"/>

    <path d="M120 62 Q133 54 149 62"/>

  `;

  let mouth = `

    <path
      d="M76 120 Q100 143 124 120"
      fill="none"
      stroke="#763c34"
      stroke-width="6"
      stroke-linecap="round"/>

  `;

  let extra = "";

  let headClass = "";
  let featureClass = "";

  /* =====================================
     えがお
  ===================================== */

  if (task === "smile") {

    eyes = `

      <g
        stroke="#58372c"
        stroke-width="6"
        fill="none"
        stroke-linecap="round">

        <path d="M52 87 Q67 66 82 87"/>

        <path d="M118 87 Q133 66 148 87"/>

      </g>

    `;

    mouth = `

      <g class="smileMotion">

        <path
          d="M59 109
             Q100 130 141 109
             Q134 151 100 153
             Q66 151 59 109Z"
          fill="#8e373a"/>

        <path
          d="M69 115
             Q100 127 131 115
             Q123 130 100 130
             Q77 130 69 115Z"
          fill="white"/>

        <path
          d="M78 143
             Q100 129 122 143
             Q100 159 78 143Z"
          fill="#ff8290"/>

      </g>

    `;

  }

  /* =====================================
     かなしい
  ===================================== */

  if (task === "sad") {

    brows = `

      <path d="M48 69 Q68 65 81 49"/>

      <path d="M119 49 Q132 65 152 69"/>

    `;

    eyes = `

      <g class="sadEyes">

        <ellipse
          cx="67" cy="86"
          rx="11" ry="9"
          fill="#58372c"/>

        <ellipse
          cx="133" cy="86"
          rx="11" ry="9"
          fill="#58372c"/>

      </g>

    `;

    mouth = `

      <path
        d="M73 142 Q100 115 127 142"
        fill="none"
        stroke="#763c34"
        stroke-width="6"
        stroke-linecap="round"/>

    `;

    extra = `

      <path
        d="M143 94
           Q126 117 143 119
           Q160 117 143 94Z"
        fill="#65c7ee"/>

    `;

  }

  /* =====================================
     びっくり
  ===================================== */

  if (task === "surprise") {

    brows = `

      <path d="M48 48 Q67 33 84 48"/>

      <path d="M116 48 Q133 33 152 48"/>

    `;

    eyes = `

      <g class="bigEyes">

        <ellipse
          cx="66" cy="80"
          rx="18" ry="22"
          fill="white"
          stroke="#9e6c45"
          stroke-width="2"/>

        <ellipse
          cx="134" cy="80"
          rx="18" ry="22"
          fill="white"
          stroke="#9e6c45"
          stroke-width="2"/>

        <circle
          cx="66" cy="80"
          r="9"
          fill="#58372c"/>

        <circle
          cx="134" cy="80"
          r="9"
          fill="#58372c"/>

        <circle
          cx="63" cy="76"
          r="3"
          fill="white"/>

        <circle
          cx="131" cy="76"
          r="3"
          fill="white"/>

      </g>

    `;

    mouth = `

      <ellipse
        cx="100" cy="136"
        rx="13" ry="17"
        fill="#813938"/>

    `;

    extra = `

      <g
        stroke="#f49b23"
        stroke-width="6"
        stroke-linecap="round">

        <path d="M29 33 L18 18"/>

        <path d="M171 33 L182 18"/>

      </g>

    `;

  }

  /* =====================================
     口を大きく開ける
  ===================================== */

  if (task === "open") {

    mouth = `

      <g class="openMouth">

        <ellipse
          cx="100" cy="133"
          rx="30" ry="32"
          fill="#833735"/>

        <path
          d="M76 113
             Q100 101 124 113
             Q100 129 76 113Z"
          fill="white"/>

        <ellipse
          cx="100" cy="151"
          rx="19" ry="10"
          fill="#fb7c8a"/>

      </g>

    `;

  }

  /* =====================================
     ウインク
  ===================================== */

  if (task === "wink") {

    eyes = `

      <ellipse
        cx="67" cy="83"
        rx="8" ry="12"
        fill="#58372c"/>

      <circle
        cx="64" cy="79"
        r="3"
        fill="white"/>

      <g class="winkOpen">

        <ellipse
          cx="133" cy="83"
          rx="8" ry="12"
          fill="#58372c"/>

        <circle
          cx="130" cy="79"
          r="3"
          fill="white"/>

      </g>

      <g class="winkClosed">

        <path
          d="M119 85 Q134 68 148 85"
          stroke="#58372c"
          stroke-width="6"
          stroke-linecap="round"
          fill="none"/>

      </g>

    `;

    extra = `

      <path
        d="M172 43
           L176 55
           L188 59
           L176 63
           L172 75
           L168 63
           L156 59
           L168 55Z"
        fill="#ff8a9e"/>

    `;

  }

  /* =====================================
     まばたき
  ===================================== */

  if (task === "blink") {

    eyes = `

      <g class="blinkEyes">

        <ellipse
          cx="67" cy="83"
          rx="10" ry="15"
          fill="#58372c"/>

        <ellipse
          cx="133" cy="83"
          rx="10" ry="15"
          fill="#58372c"/>

        <circle
          cx="64" cy="78"
          r="3"
          fill="white"/>

        <circle
          cx="130" cy="78"
          r="3"
          fill="white"/>

      </g>

    `;

  }

  /* =====================================
     ペロペロ
  ===================================== */

  if (task === "tongue") {

    mouth = `

      <ellipse
        cx="100" cy="127"
        rx="33" ry="25"
        fill="#873737"/>

      <path
        d="M76 112
           Q100 101 124 112
           Q100 122 76 112Z"
        fill="white"/>

      <g class="tongueMotion">

        <path
          d="M83 129
             Q100 121 117 129
             L117 148
             Q117 169 100 169
             Q83 169 83 148Z"
          fill="#ff788e"
          stroke="#ea536e"
          stroke-width="2"/>

        <path
          d="M100 131 L100 151"
          stroke="#e65873"
          stroke-width="3"
          stroke-linecap="round"/>

      </g>

    `;

  }

  /* =====================================
     うなずく
  ===================================== */

  if (task === "nod") {

    headClass = "nodHead";
    featureClass = "nodFeatures";

    extra = `

      <g
        stroke="#38a4d5"
        stroke-width="6"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill="none">

        <path d="M13 67 L13 132"/>

        <path d="M3 78 L13 65 L23 78"/>

        <path d="M3 121 L13 134 L23 121"/>

        <path d="M187 67 L187 132"/>

        <path d="M177 78 L187 65 L197 78"/>

        <path d="M177 121 L187 134 L197 121"/>

      </g>

    `;

  }

  /* =====================================
     イヤイヤ
  ===================================== */

  if (task === "shake") {

    headClass = "shakeHead";
    featureClass = "shakeFeatures";

    extra = `

      <g
        stroke="#38a4d5"
        stroke-width="6"
        stroke-linecap="round"
        stroke-linejoin="round"
        fill="none">

        <path d="M45 13 L155 13"/>

        <path d="M57 3 L43 13 L57 23"/>

        <path d="M143 3 L157 13 L143 23"/>

      </g>

    `;

  }

  /* 顔全体 */

  return `

    <svg
      viewBox="0 0 200 200"
      xmlns="http://www.w3.org/2000/svg">

      <ellipse
        cx="100" cy="184"
        rx="60" ry="8"
        fill="#e5b8c8"
        opacity=".3"/>

      <g class="${headClass}">

        <circle
          cx="100" cy="100"
          r="81"
          fill="#ffda70"
          stroke="#efac39"
          stroke-width="4"/>

        <path
          d="M41 62 Q65 25 103 29"
          fill="none"
          stroke="#ffedab"
          stroke-width="8"
          stroke-linecap="round"
          opacity=".9"/>

        <g class="${featureClass}">

          <ellipse
            cx="49" cy="108"
            rx="15" ry="9"
            fill="#ff9e8a"
            opacity=".75"/>

          <ellipse
            cx="151" cy="108"
            rx="15" ry="9"
            fill="#ff9e8a"
            opacity=".75"/>

          <g
            stroke="#805033"
            stroke-width="5"
            stroke-linecap="round"
            fill="none">

            ${brows}

          </g>

          ${eyes}

          <path
            d="M97 96 Q92 105 103 105"
            fill="none"
            stroke="#dc9339"
            stroke-width="3"
            stroke-linecap="round"/>

          ${mouth}

        </g>

      </g>

      ${extra}

    </svg>

  `;

}

function showIllustration(task) {

  $("illustration").innerHTML =
    makeIllustration(task);

}

/* =========================================
   ランダム出題
========================================= */

function shuffledTasks() {

  const values = Object.keys(TASKS);

  for (let i = values.length - 1; i > 0; i--) {

    const j = Math.floor(
      Math.random() * (i + 1)
    );

    [values[i], values[j]] =
      [values[j], values[i]];

  }

  /* 同じ問題が連続しないようにする */

  if (
    currentTask &&
    values[0] === currentTask
  ) {

    [values[0], values[1]] =
      [values[1], values[0]];

  }

  return values;

}

/* =========================================
   カメラ・タイマー停止
========================================= */

function closeMesh(mesh) {

  if (!mesh) return;

  Promise.resolve()
    .then(() => mesh.close())
    .catch(console.warn);

}

function cleanup() {

  session++;
  questionSerial++;

  cancelAnimationFrame(frameId);
  cancelAnimationFrame(clockId);

  clearTimeout(resultTimer);
  clearTimeout(questionTimer);

  const oldMesh = faceMesh;
  const pending = detectionJob;

  faceMesh = null;
  detectionJob = null;

  if (pending) {

    pending.then(
      () => closeMesh(oldMesh),
      () => closeMesh(oldMesh)
    );

  } else {

    closeMesh(oldMesh);

  }

  if (stream) {

    stream.getTracks().forEach(track => {

      track.stop();

    });

  }

  stream = null;

  video.pause();
  video.srcObject = null;

  stopConfetti();
  stopSounds();

  lastCountdown = -1;

}

function fail(message) {

  cleanup();

  state = "error";

  $("errorText").textContent = message;

  show("error");

}

function goTitle() {

  cleanup();

  state = "title";

  show("title");

}

/* =========================================
   顔の特徴量
========================================= */

function faceMetrics(points, w, h) {

  if (!points || points.length < 468) {

    return null;

  }

  const ax = points[33].x * w;
  const ay = points[33].y * h;

  const dx = points[263].x * w - ax;
  const dy = points[263].y * h - ay;

  const scale = Math.hypot(dx, dy);

  if (scale < 25) {

    return null;

  }

  const ux = dx / scale;
  const uy = dy / scale;

  function xy(i) {

    const x = points[i].x * w - ax;
    const y = points[i].y * h - ay;

    return [

      (x * ux + y * uy) / scale,

      (-x * uy + y * ux) / scale

    ];

  }

  const x = i => xy(i)[0];
  const y = i => xy(i)[1];

  const z = i =>
    points[i].z * w / scale;

  /* 目の開き具合 */

  function eye(a, b, c, d, e, f) {

    const span = Math.max(
      Math.abs(x(a) - x(b)),
      0.01
    );

    return (

      Math.abs(y(c) - y(d)) +

      Math.abs(y(e) - y(f))

    ) / (2 * span);

  }

  const leftEye =
    eye(33, 133, 160, 144, 158, 153);

  const rightEye =
    eye(362, 263, 385, 380, 387, 373);

  const nose = y(2);

  const mouthWidth =
    Math.abs(x(291) - x(61));

  const mouthOpen =
    Math.max(0, y(14) - y(13));

  /* 顔の左右方向 */

  const yaw = z(263) - z(33);

  /* 顔の上下方向 */

  const pitch = z(152) - z(10);

  const metrics = {

    leftCorner: nose - y(61),

    rightCorner: nose - y(291),

    mouthWidth,

    mouthOpen,

    leftEye,

    rightEye,

    yaw,

    pitch

  };

  if (
    !Object.values(metrics).every(Number.isFinite)
  ) {

    return null;

  }

  return metrics;

}

/* =========================================
   中央値によるノイズ軽減
========================================= */

function medianMetrics(rows) {

  const result = {};

  for (const key of Object.keys(rows[0])) {

    const values = rows
      .map(row => row[key])
      .sort((a, b) => a - b);

    const mid =
      Math.floor(values.length / 2);

    result[key] = values.length % 2
      ? values[mid]
      : (values[mid - 1] + values[mid]) / 2;

  }

  return result;

}

/* =========================================
   通常の表情判定
========================================= */

function faceMatches(task, current, base) {

  const lr =
    current.leftEye /
    Math.max(base.leftEye, 0.01);

  const rr =
    current.rightEye /
    Math.max(base.rightEye, 0.01);

  const average = (lr + rr) / 2;

  /* えがお */

  if (task === "smile") {

    const lift = (

      current.leftCorner - base.leftCorner +

      current.rightCorner - base.rightCorner

    ) / 2;

    const wider =
      current.mouthWidth /
      Math.max(base.mouthWidth, 0.01);

    return (

      lift >= 0.020 ||

      (lift >= 0.010 && wider >= 1.04)

    );

  }

  /* かなしい */

  if (task === "sad") {

    return (

      Math.min(lr, rr) >= 0.22 &&

      average <= 0.82 &&

      Math.max(lr, rr) <= 0.93

    );

  }

  /* =====================================
     修正：びっくり
     少し目を大きくするだけでも認識
  ===================================== */

  if (task === "surprise") {

    return (

      average >= SURPRISE_AVERAGE &&

      Math.min(lr, rr) >= SURPRISE_MIN

    );

  }

  /* 口を大きく開ける */

  if (task === "open") {

    return (

      current.mouthOpen >=

      Math.max(
        0.14,
        base.mouthOpen + 0.12
      )

    );

  }

  return false;

}

/* =========================================
   動作判定の初期化
========================================= */

function resetMotion() {

  motion = {

    /* ウインク */

    winkSide: 0,

    winkAt: null,

    winkLastAt: null,

    winkFrames: 0,

    winkMissing: false,

    /* びっくり */

    surpriseAt: null,

    surpriseLastAt: null,

    surpriseMissing: false,

    /* まばたき */

    blinkClosed: false,

    blinkReady: false,

    blinkAt: 0,

    blinkCount: 0,

    /* うなずく */

    nodAway: false,

    nodReady: false,

    nodAt: 0,

    nodCount: 0,

    /* イヤイヤ */

    shakeSide: 0,

    shakeAt: 0,

    /* ペロペロ */

    tongueMin: null,

    tongueMax: null,

    tongueAt: 0,

    tongueSamples: 0,

    tongueRecent: []

  };

}

/* =========================================
   ウインク判定のリセット
========================================= */

function resetWink() {

  motion.winkSide = 0;

  motion.winkAt = null;

  motion.winkLastAt = null;

  motion.winkFrames = 0;

  motion.winkMissing = false;

}

/* =========================================
   修正：ウインク専用判定

   左右どちらでもOK
   完全に目を閉じなくてもOK
   片目を少し細くするだけでも認識
   0.2秒で正解
========================================= */

function checkWink(current, now) {

  if (!baseline) return false;

  /* 普通の顔と比較した目の開き具合 */

  const left =
    current.leftEye /
    Math.max(baseline.leftEye, 0.01);

  const right =
    current.rightEye /
    Math.max(baseline.rightEye, 0.01);

  const closedEye =
    Math.min(left, right);

  const openedEye =
    Math.max(left, right);

  const difference =
    Math.abs(left - right);

  const side =
    left < right ? -1 : 1;

  /* 緩くしたウインク判定 */

  const isWink = (

    closedEye <= WINK_CLOSED &&

    openedEye >= WINK_OPEN &&

    difference >= WINK_DIFF

  );

  /* 両目をしっかり閉じた場合は除外 */

  if (
    left < WINK_OPEN &&
    right < WINK_OPEN
  ) {

    resetWink();

    setMeter(0);

    setStatus(
      "かたほうの めを あけてね！"
    );

    return false;

  }

  /* ウインクを認識した場合 */

  if (isWink) {

    const expired = (

      motion.winkMissing &&

      motion.winkLastAt !== null &&

      now - motion.winkLastAt > WINK_GAP_MS

    );

    if (

      motion.winkAt === null ||

      motion.winkSide !== side ||

      expired

    ) {

      motion.winkAt = now;

      motion.winkSide = side;

      motion.winkFrames = 0;

    }

    motion.winkMissing = false;

    motion.winkLastAt = now;

    motion.winkFrames++;

    const duration =
      now - motion.winkAt;

    setMeter(

      0.2 +

      0.8 * Math.min(
        1,
        duration / WINK_MS
      )

    );

    setStatus("いいね！ そのまま！");

    /* 0.2秒以上・2フレーム以上で正解 */

    if (

      duration >= WINK_MS &&

      motion.winkFrames >= 2

    ) {

      setMeter(1);

      return true;

    }

    return false;

  }

  /* 短時間の認識の揺れを許容 */

  if (

    motion.winkLastAt !== null &&

    now - motion.winkLastAt <= WINK_GAP_MS

  ) {

    motion.winkMissing = true;

    setStatus("いいね！ そのまま！");

    return false;

  }

  resetWink();

  /* ウインクに近い場合 */

  if (

    difference >= 0.06 &&

    closedEye <= 0.90

  ) {

    setMeter(0.15);

    setStatus(
      "おしい！ もうすこし！"
    );

    return false;

  }

  setMeter(0);

  setStatus(
    "かたほうの めを とじてね！"
  );

  return false;

}

/* =========================================
   修正：びっくり専用判定

   普通の目より少し大きくすればOK

   0.5秒で正解

   一時的な判定の揺れを
   0.25秒まで許容
========================================= */

function checkSurprise(current, now) {

  if (!baseline) return false;

  const match = faceMatches(

    "surprise",

    current,

    baseline

  );

  /* 目を大きくしたことを認識 */

  if (match) {

    const expired = (

      motion.surpriseMissing &&

      motion.surpriseLastAt !== null &&

      now - motion.surpriseLastAt >
        SURPRISE_GAP_MS

    );

    if (

      motion.surpriseAt === null ||

      expired

    ) {

      motion.surpriseAt = now;

    }

    motion.surpriseMissing = false;

    motion.surpriseLastAt = now;

    const duration =
      now - motion.surpriseAt;

    setMeter(

      duration / SURPRISE_HOLD_MS

    );

    setStatus(
      "そのかおを キープ！"
    );

    if (duration >= SURPRISE_HOLD_MS) {

      setMeter(1);

      return true;

    }

    return false;

  }

  /* 短時間の判定の揺れを許容 */

  if (

    motion.surpriseLastAt !== null &&

    now - motion.surpriseLastAt <=
      SURPRISE_GAP_MS

  ) {

    motion.surpriseMissing = true;

    setStatus(
      "そのかおを キープ！"
    );

    return false;

  }

  /* 判定をリセット */

  motion.surpriseAt = null;

  motion.surpriseLastAt = null;

  motion.surpriseMissing = false;

  setMeter(0);

  setStatus(
    "おてほんを まねしてね！"
  );

  return false;

}

/* =========================================
   まばたき判定
========================================= */

function checkBlink(current, now) {

  const left =
    current.leftEye /
    Math.max(baseline.leftEye, 0.01);

  const right =
    current.rightEye /
    Math.max(baseline.rightEye, 0.01);

  const closed = (

    left < 0.56 &&

    right < 0.56

  );

  const opened = (

    left > 0.75 &&

    right > 0.75

  );

  if (opened && !motion.blinkClosed) {

    motion.blinkReady = true;

  }

  if (

    closed &&

    motion.blinkReady &&

    !motion.blinkClosed

  ) {

    motion.blinkClosed = true;

    motion.blinkAt = now;

  }

  if (opened && motion.blinkClosed) {

    const duration =
      now - motion.blinkAt;

    motion.blinkClosed = false;

    if (

      duration >= 25 &&

      duration <= 1200

    ) {

      motion.blinkCount++;

    }

  }

  setMeter(motion.blinkCount / 2);

  setStatus(

    `パチパチ！ ${motion.blinkCount} / 2 かい`

  );

  return motion.blinkCount >= 2;

}

/* =========================================
   うなずき判定
========================================= */

function checkNod(current, now) {

  const pitch =
    current.pitch - baseline.pitch;

  const yaw =
    current.yaw - baseline.yaw;

  if (Math.abs(yaw) > 0.28) {

    setStatus("しょうめんを むいてね");

    return false;

  }

  if (

    !motion.nodAway &&

    Math.abs(pitch) < 0.075

  ) {

    motion.nodReady = true;

  }

  if (

    motion.nodReady &&

    !motion.nodAway &&

    pitch > 0.14

  ) {

    motion.nodAway = true;

    motion.nodAt = now;

  }

  if (

    motion.nodAway &&

    Math.abs(pitch) < 0.075

  ) {

    const duration =
      now - motion.nodAt;

    if (

      duration >= 100 &&

      duration <= 3000

    ) {

      motion.nodCount++;

    }

    motion.nodAway = false;

  }

  setMeter(

    (

      motion.nodCount +

      (motion.nodAway ? 0.5 : 0)

    ) / 2

  );

  setStatus(

    `うん！うん！ ${motion.nodCount} / 2 かい`

  );

  return motion.nodCount >= 2;

}

/* =========================================
   イヤイヤ判定
========================================= */

function checkShake(current, now) {

  const yaw =
    current.yaw - baseline.yaw;

  let side = 0;

  if (yaw > 0.16) {

    side = 1;

  }

  if (yaw < -0.16) {

    side = -1;

  }

  if (

    side !== 0 &&

    motion.shakeSide === 0

  ) {

    motion.shakeSide = side;

    motion.shakeAt = now;

  }

  if (

    motion.shakeSide !== 0 &&

    now - motion.shakeAt > 4000

  ) {

    motion.shakeSide = 0;

  }

  if (

    motion.shakeSide !== 0 &&

    side !== 0 &&

    side !== motion.shakeSide &&

    now - motion.shakeAt >= 120

  ) {

    setMeter(1);

    return true;

  }

  if (motion.shakeSide !== 0) {

    setMeter(0.5);

    setStatus(
      "はんたいがわを むいてね！"
    );

  } else {

    setMeter(0);

    setStatus(
      "みぎ・ひだりに むいてね！"
    );

  }

  return false;

}

/* =========================================
   ペロペロ簡易判定
========================================= */

const mouthCanvas = $("mouthCanvas");

const mouthCtx = mouthCanvas.getContext(

  "2d",

  { willReadFrequently: true }

);

function tonguePosition(points) {

  if (

    !mouthCtx ||

    !points ||

    video.readyState < 2

  ) {

    return null;

  }

  const w = video.videoWidth;
  const h = video.videoHeight;

  const left = points[78];
  const right = points[308];

  const upper = points[13];
  const lower = points[14];

  const lx = left.x * w;
  const ly = left.y * h;

  const rx = right.x * w;
  const ry = right.y * h;

  const width = Math.hypot(

    rx - lx,

    ry - ly

  );

  const height = Math.hypot(

    (lower.x - upper.x) * w,

    (lower.y - upper.y) * h

  );

  if (width < 15 || height < 5) {

    return null;

  }

  const cx =
    (upper.x + lower.x) * w / 2;

  const cy =
    (upper.y + lower.y) * h / 2;

  const angle = Math.atan2(

    ry - ly,

    rx - lx

  );

  const cw = mouthCanvas.width;
  const ch = mouthCanvas.height;

  try {

    mouthCtx.setTransform(
      1, 0, 0, 1, 0, 0
    );

    mouthCtx.clearRect(0, 0, cw, ch);

    mouthCtx.translate(cw / 2, ch / 2);

    mouthCtx.scale(

      cw / width,

      ch / height

    );

    mouthCtx.rotate(-angle);

    mouthCtx.drawImage(

      video,

      -cx,

      -cy

    );

    mouthCtx.setTransform(
      1, 0, 0, 1, 0, 0
    );

    const data = mouthCtx.getImageData(

      0,

      0,

      cw,

      ch

    ).data;

    let weightedX = 0;
    let totalWeight = 0;
    let count = 0;

    for (let y = 4; y < ch - 4; y += 2) {

      for (let x = 5; x < cw - 5; x += 2) {

        const nx =
          (x - cw / 2) / (cw * 0.44);

        const ny =
          (y - ch / 2) / (ch * 0.44);

        if (nx * nx + ny * ny > 1) {

          continue;

        }

        const i = (y * cw + x) * 4;

        const r = data[i];

        const g = data[i + 1];

        const b = data[i + 2];

        const redness =
          r - (g + b) / 2;

        if (

          r > 75 &&

          r > g * 1.17 &&

          r > b * 1.05 &&

          b > 30 &&

          redness > 22

        ) {

          weightedX +=
            (x / cw) * redness;

          totalWeight += redness;

          count++;

        }

      }

    }

    if (count < 12 || totalWeight <= 0) {

      return null;

    }

    return weightedX / totalWeight;

  } catch (error) {

    mouthCtx.setTransform(
      1, 0, 0, 1, 0, 0
    );

    return null;

  }

}

function checkTongue(current, points, now) {

  const opened = (

    current.mouthOpen >=

    Math.max(

      0.06,

      baseline.mouthOpen + 0.045

    )

  );

  if (!opened) {

    motion.tongueMin = null;

    motion.tongueMax = null;

    motion.tongueSamples = 0;

    motion.tongueRecent = [];

    setMeter(0);

    setStatus(
      "まず くちを あけてね！"
    );

    return false;

  }

  const position =
    tonguePosition(points);

  if (position === null) {

    if (now - motion.tongueAt > 500) {

      motion.tongueMin = null;

      motion.tongueMax = null;

      motion.tongueSamples = 0;

      motion.tongueRecent = [];

    }

    setMeter(0.25);

    setStatus(
      "したを よこに うごかしてね！"
    );

    return false;

  }

  motion.tongueAt = now;

  motion.tongueRecent.push(position);

  if (motion.tongueRecent.length > 3) {

    motion.tongueRecent.shift();

  }

  const smoothPosition =
    motion.tongueRecent.reduce(

      (a, b) => a + b,

      0

    ) / motion.tongueRecent.length;

  if (motion.tongueMin === null) {

    motion.tongueMin = smoothPosition;

    motion.tongueMax = smoothPosition;

  }

  motion.tongueMin = Math.min(

    motion.tongueMin,

    smoothPosition

  );

  motion.tongueMax = Math.max(

    motion.tongueMax,

    smoothPosition

  );

  motion.tongueSamples++;

  const movement =
    motion.tongueMax - motion.tongueMin;

  setMeter(

    0.25 +

    Math.min(
      0.75,
      movement / 0.1 * 0.75
    )

  );

  setStatus(
    "ペロペロ！ したを うごかしてね！"
  );

  return (

    motion.tongueSamples >= 6 &&

    movement >= 0.10

  );

}

/* =========================================
   数字カウントダウン

   10 → 9 → 8 → 7 → 6
   → 5 → 4 → 3 → 2 → 1
========================================= */

function updateClock(serial) {

  if (

    state !== "play" ||

    serial !== questionSerial

  ) {

    return;

  }

  const elapsed =
    performance.now() - questionStart;

  const remaining = Math.max(

    0,

    QUESTION_MS - elapsed

  );

  /* 時間切れ */

  if (remaining <= 0) {

    timeUp(serial);

    return;

  }

  const seconds =
    Math.ceil(remaining / 1000);

  /* 赤メーターは非表示 */

  const danger =
    seconds <= COUNTDOWN_SOUND_FROM;

  /* 秒数が変わったときだけ更新 */

  if (seconds !== lastCountdown) {

    lastCountdown = seconds;

    if (danger) {

      /* 残り3秒、2秒、1秒 */

      setWord(
        String(seconds),
        "countdown red"
      );

      /* アニメーションを毎秒再生 */

      word.classList.remove("countPulse");

      void word.offsetWidth;

      word.classList.add("countPulse");

      /* カウントダウン音 */

      playCountdownSound(seconds);

    } else {

      /* 残り10秒～4秒 */

      setWord(
        String(seconds),
        "countdown"
      );

    }

  }

  clockId = requestAnimationFrame(() => {

    updateClock(serial);

  });

}

/* =========================================
   次のお題
========================================= */

function showQuestion() {

  clearTimeout(questionTimer);

  cancelAnimationFrame(clockId);

  if (order.length === 0) {

    order = shuffledTasks();

  }

  currentTask = order.shift();

  questionCount++;

  state = "play";

  const serial = ++questionSerial;

  recent = [];

  previousAt = null;

  holdAt = null;

  lastCountdown = -1;

  resetMotion();

  const task = TASKS[currentTask];

  $("round").textContent =
    `おだい ${questionCount}`;

  $("liveScore").textContent =
    String(correctCount);

  $("prompt").innerHTML = task.title;

  /* 横一列ヒント */

  setHint(task.hint);

  showIllustration(currentTask);

  $("cameraOK").hidden = true;

  setMeter(0);

  setStatus(
    "おてほんを まねしてね！"
  );

  questionStart = performance.now();

  updateClock(serial);

  questionTimer = setTimeout(() => {

    timeUp(serial);

  }, QUESTION_MS);

}

/* =========================================
   時間切れ
========================================= */

function timeUp(serial) {

  if (

    state !== "play" ||

    serial !== questionSerial

  ) {

    return;

  }

  clearTimeout(questionTimer);

  cancelAnimationFrame(clockId);

  /* 不正解音なしで次のお題へ */

  showQuestion();

}

/* =========================================
   顔認識結果の処理
========================================= */

function processFace(raw, now, points) {

  const fresh = (

    previousAt !== null &&

    now - previousAt <= MAX_GAP_MS

  );

  previousAt = raw ? now : null;

  /* =====================================
     普通の顔を測定
  ===================================== */

  if (state === "baseline") {

    if (!raw || !fresh) {

      neutralAt = null;

      samples = [];

    }

    if (!raw) {

      setWord("–");

      setMeter(0);

      setStatus(
        "かおを カメラに むけてね"
      );

      return;

    }

    if (neutralAt === null) {

      neutralAt = now;

    }

    samples.push(raw);

    const elapsed =
      now - neutralAt;

    if (

      elapsed >= BASELINE_MS &&

      samples.length >= 8

    ) {

      baseline = medianMetrics(samples);

      samples = [];

      showQuestion();

      return;

    }

    const seconds = Math.max(

      1,

      Math.ceil(

        (BASELINE_MS - elapsed) / 1000

      )

    );

    setWord(
      String(seconds),
      "countdown preparing"
    );

    setMeter(elapsed / BASELINE_MS);

    setStatus(
      "そのまま カメラを みてね"
    );

    return;

  }

  if (state !== "play") return;

  if (now - questionStart >= QUESTION_MS) {

    timeUp(questionSerial);

    return;

  }

  /* 顔の認識が途切れた場合 */

  if (!raw || !fresh) {

    recent = [];

    holdAt = null;

    setMeter(0);

    resetMotion();

  }

  if (!raw) {

    setStatus(
      "かおを カメラに むけてね"
    );

    return;

  }

  recent.push(raw);

  if (recent.length > 3) {

    recent.shift();

  }

  const current =
    medianMetrics(recent);

  /* =====================================
     ウインク専用判定
  ===================================== */

  if (currentTask === "wink") {

    /*
      短いウインクも認識しやすくするため
      平滑化前のデータを使用
    */

    if (checkWink(raw, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     修正：びっくり専用判定
  ===================================== */

  if (currentTask === "surprise") {

    if (checkSurprise(current, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     まばたき
  ===================================== */

  if (currentTask === "blink") {

    if (checkBlink(raw, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     うなずく
  ===================================== */

  if (currentTask === "nod") {

    if (checkNod(current, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     イヤイヤ
  ===================================== */

  if (currentTask === "shake") {

    if (checkShake(current, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     ペロペロ
  ===================================== */

  if (currentTask === "tongue") {

    if (checkTongue(current, points, now)) {

      correct();

    }

    return;

  }

  /* =====================================
     その他の表情
  ===================================== */

  const match = faceMatches(

    currentTask,

    current,

    baseline

  );

  if (!match) {

    holdAt = null;

    setMeter(0);

    setStatus(
      "おてほんを まねしてね！"
    );

    return;

  }

  if (holdAt === null) {

    holdAt = now;

  }

  const duration =
    now - holdAt;

  setMeter(duration / HOLD_MS);

  setStatus(
    "そのかおを キープ！"
  );

  if (duration >= HOLD_MS) {

    correct();

  }

}

/* =========================================
   音の準備
========================================= */

function unlockSound() {

  try {

    const AudioContext =
      window.AudioContext ||
      window.webkitAudioContext;

    if (!AudioContext) {

      return;

    }

    if (!audio) {

      audio = new AudioContext();

    }

    audio.resume().catch(() => {});

  } catch (error) {

    console.warn(error);

  }

}

function stopSounds() {

  if (soundBus) {

    try {

      soundBus.disconnect();

    } catch (_) {}

  }

  soundBus = null;

}

function prepareSoundBus() {

  if (!audio) return false;

  stopSounds();

  soundBus = audio.createGain();

  soundBus.gain.value = 0.45;

  soundBus.connect(audio.destination);

  return true;

}

function playTone(

  hz,

  offset,

  duration,

  volume = 0.17,

  type = "sine"

) {

  if (!audio || !soundBus) return;

  const when =
    audio.currentTime + 0.03 + offset;

  const tone = audio.createOscillator();

  const gain = audio.createGain();

  tone.type = type;

  tone.frequency.setValueAtTime(

    hz,

    when

  );

  gain.gain.setValueAtTime(

    0.0001,

    when

  );

  gain.gain.linearRampToValueAtTime(

    volume,

    when + 0.018

  );

  gain.gain.exponentialRampToValueAtTime(

    0.0001,

    when + duration

  );

  tone.connect(gain);

  gain.connect(soundBus);

  tone.start(when);

  tone.stop(when + duration + 0.03);

}

/* =========================================
   カウントダウン音

   残り3秒：ピッ
   残り2秒：ピッ
   残り1秒：ピッ
========================================= */

function playCountdownSound(seconds) {

  if (

    state !== "play" ||

    seconds < 1 ||

    seconds > COUNTDOWN_SOUND_FROM

  ) {

    return;

  }

  if (!prepareSoundBus()) return;

  /* 最後の1秒だけ少し高い音 */

  const frequency =
    seconds === 1 ? 1046.50 : 880;

  playTone(

    frequency,

    0,

    0.18,

    0.30,

    "sine"

  );

}

/* =========================================
   正解音
========================================= */

function playCorrectSound() {

  if (!prepareSoundBus()) return;

  playTone(659.25, 0, 0.23, 0.25);

  playTone(880, 0.13, 0.26, 0.25);

  playTone(1046.50, 0.27, 0.60, 0.30);

  playTone(1318.51, 0.31, 0.50, 0.10);

}

/* =========================================
   終了時のファンファーレ
========================================= */

function playFanfare() {

  if (!prepareSoundBus()) return;

  const melody = [

    [523.25, 0.00, 0.22],

    [523.25, 0.17, 0.22],

    [523.25, 0.34, 0.22],

    [659.25, 0.51, 0.35],

    [783.99, 0.80, 0.35],

    [1046.50, 1.09, 0.55],

    [783.99, 1.53, 0.22],

    [1046.50, 1.70, 0.25],

    [1318.51, 1.90, 0.45],

    [1567.98, 2.25, 0.45],

    [1318.51, 2.60, 0.25],

    [1567.98, 2.80, 0.25],

    [2093.00, 3.00, 1.30]

  ];

  for (const [hz, time, duration] of melody) {

    playTone(

      hz,

      time,

      duration,

      0.20,

      "triangle"

    );

    playTone(

      hz / 2,

      time,

      duration,

      0.10,

      "sine"

    );

  }

  const chords = [

    [0.00, [261.63, 329.63, 392.00]],

    [0.80, [392.00, 493.88, 587.33]],

    [1.53, [261.63, 329.63, 392.00]],

    [2.25, [349.23, 440.00, 523.25]],

    [3.00, [523.25, 659.25, 783.99, 1046.50]]

  ];

  for (const [time, notes] of chords) {

    for (const hz of notes) {

      playTone(

        hz,

        time,

        time === 3 ? 1.8 : 0.85,

        0.12,

        "triangle"

      );

    }

  }

  const sparkle = [

    1046.50,

    1318.51,

    1567.98,

    2093.00,

    2637.02

  ];

  sparkle.forEach((hz, i) => {

    playTone(

      hz,

      3.2 + i * 0.10,

      0.60,

      0.09

    );

  });

}

/* =========================================
   紙吹雪
========================================= */

function stopConfetti() {

  cancelAnimationFrame(confettiId);

  const canvas = $("confetti");

  const ctx = canvas.getContext("2d");

  if (ctx) {

    ctx.clearRect(

      0,

      0,

      canvas.width,

      canvas.height

    );

  }

}

function throwConfetti(big = false) {

  stopConfetti();

  const canvas = $("confetti");

  const ctx = canvas.getContext("2d");

  if (!ctx) return;

  const w =
    canvas.width = window.innerWidth;

  const h =
    canvas.height = window.innerHeight;

  const colors = [

    "#ff347f",

    "#ff718d",

    "#ffbb00",

    "#ffed52",

    "#30d98d",

    "#3bbcff",

    "#7168ff",

    "#bf52ff",

    "#ff863a",

    "#00d7d0",

    "#ff55d4"

  ];

  const count = big ? 680 : 120;

  const duration = big ? 6500 : 1450;

  const bits = [];

  for (let i = 0; i < count; i++) {

    const burst =
      big && i % 3 === 0;

    const left =
      Math.random() < 0.5;

    bits.push({

      x: burst
        ? (left ? -10 : w + 10)
        : Math.random() * w,

      y: burst
        ? h * 0.82
        : -Math.random() * h * 0.45,

      vx: burst
        ? (left ? 1 : -1) *
          (140 + Math.random() * 470)
        : Math.random() * 200 - 100,

      vy: burst
        ? -(440 + Math.random() * 550)
        : 120 + Math.random() * 240,

      gravity: burst ? 450 : 145,

      size: big
        ? 6 + Math.random() * 11
        : 5 + Math.random() * 7,

      color: colors[
        Math.floor(
          Math.random() * colors.length
        )
      ],

      rotation:
        Math.random() * Math.PI * 2,

      speed:
        Math.random() * 12 - 6,

      delay: burst
        ? Math.random() * 3.2
        : big
          ? Math.random() * 3.2
          : Math.random() * 0.15,

      shape:
        Math.floor(Math.random() * 4)

    });

  }

  const start = performance.now();

  function draw(now) {

    const elapsed = now - start;

    const t = elapsed / 1000;

    ctx.clearRect(0, 0, w, h);

    if (elapsed >= duration) {

      return;

    }

    for (const bit of bits) {

      const age = t - bit.delay;

      if (age < 0) continue;

      const x =

        bit.x +

        bit.vx * age +

        Math.sin(
          age * 5 + bit.rotation
        ) * 15;

      const y =

        bit.y +

        bit.vy * age +

        bit.gravity * age * age / 2;

      if (

        y > h + 40 ||

        x < -80 ||

        x > w + 80

      ) {

        continue;

      }

      ctx.save();

      ctx.translate(x, y);

      ctx.rotate(

        bit.rotation +

        bit.speed * age

      );

      ctx.fillStyle = bit.color;

      const s = bit.size;

      if (bit.shape === 0) {

        /* 四角 */

        ctx.fillRect(

          -s / 2,

          -s / 2,

          s,

          s * 1.5

        );

      } else if (bit.shape === 1) {

        /* 丸 */

        ctx.beginPath();

        ctx.arc(

          0,

          0,

          s * 0.55,

          0,

          Math.PI * 2

        );

        ctx.fill();

      } else if (bit.shape === 2) {

        /* 星 */

        ctx.beginPath();

        for (let k = 0; k < 10; k++) {

          const angle =

            -Math.PI / 2 +

            k * Math.PI / 5;

          const radius =

            k % 2 === 0

              ? s

              : s * 0.45;

          const px =
            Math.cos(angle) * radius;

          const py =
            Math.sin(angle) * radius;

          if (k === 0) {

            ctx.moveTo(px, py);

          } else {

            ctx.lineTo(px, py);

          }

        }

        ctx.closePath();

        ctx.fill();

      } else {

        /* リボン */

        ctx.fillRect(

          -s * 0.25,

          -s,

          s * 0.5,

          s * 2.2

        );

      }

      ctx.restore();

    }

    confettiId =
      requestAnimationFrame(draw);

  }

  confettiId =
    requestAnimationFrame(draw);

}

/* =========================================
   正解処理
========================================= */

function correct() {

  if (state !== "play") return;

  if (

    performance.now() - questionStart >=

    QUESTION_MS

  ) {

    timeUp(questionSerial);

    return;

  }

  state = "correct";

  clearTimeout(questionTimer);

  cancelAnimationFrame(clockId);

  correctCount++;

  $("liveScore").textContent =
    String(correctCount);

  setWord("OK！", "correct");

  setMeter(1);

  $("cameraOK").hidden = false;

  setHint(
    "かおを ゆるめて いいよ！"
  );

  setStatus(
    "ピンポン！ できたね！"
  );

  playCorrectSound();

  throwConfetti(false);

  const token = session;

  resultTimer = setTimeout(() => {

    if (

      token !== session ||

      state !== "correct"

    ) {

      return;

    }

    showQuestion();

  }, RESULT_MS);

}

/* =========================================
   ゲーム終了
========================================= */

function finishGame() {

  if (

    state === "title" ||

    state === "done" ||

    state === "error"

  ) {

    return;

  }

  unlockSound();

  cleanup();

  state = "done";

  $("score").textContent =
    `${correctCount}もんできたね！`;

  show("done");

  window.scrollTo(0, 0);

  playFanfare();

  throwConfetti(true);

}

/* =========================================
   カメラ映像の取得
========================================= */

function scheduleFrame(token) {

  if (session === token) {

    frameId =
      requestAnimationFrame(() => {

        trackFrame(token);

      });

  }

}

async function trackFrame(token) {

  if (session !== token) return;

  const now = performance.now();

  const changed = (

    video.readyState >= 2 &&

    video.currentTime !== lastVideoTime

  );

  if (changed) {

    lastVideoTime = video.currentTime;

    videoAdvancedAt = now;

  }

  if (

    state === "baseline" ||

    state === "play"

  ) {

    if (

      !changed &&

      now - videoAdvancedAt > MAX_GAP_MS

    ) {

      processFace(null, now, null);

      if (now - videoAdvancedAt >= 12000) {

        fail(

          "カメラ映像を取得できません。" +

          "Safariのカメラ設定を確認してください。"

        );

        return;

      }

    }

    if (changed) {

      const job =
        Promise.resolve().then(() => {

          if (

            session === token &&

            faceMesh

          ) {

            return faceMesh.send({

              image: video

            });

          }

        });

      detectionJob = job;

      try {

        await job;

      } catch (error) {

        console.warn(error);

        if (session === token) {

          fail(

            "顔の判定を続けられませんでした。" +

            "ページを開き直して、もういちど試してください。"

          );

        }

        return;

      } finally {

        if (detectionJob === job) {

          detectionJob = null;

        }

      }

    }

  }

  scheduleFrame(token);

}

/* =========================================
   ゲームスタート
========================================= */

async function startGame() {

  /* Safariで音を使えるようにする */

  unlockSound();

  cleanup();

  const token = session;

  /* ゲームデータ初期化 */

  questionCount = 0;

  correctCount = 0;

  currentTask = null;

  order = [];

  baseline = null;

  samples = [];

  recent = [];

  neutralAt = null;

  previousAt = null;

  holdAt = null;

  lastCountdown = -1;

  resetMotion();

  $("liveScore").textContent = "0";

  $("cameraOK").hidden = true;

  if (

    !window.isSecureContext ||

    !navigator.mediaDevices?.getUserMedia

  ) {

    fail(

      "カメラを使うには、" +

      "iPadのSafariからHTTPSのページを開いてください。"

    );

    return;

  }

  if (typeof window.FaceMesh !== "function") {

    fail(

      "顔を判定するライブラリを読み込めませんでした。" +

      "通信を確認してください。"

    );

    return;

  }

  state = "loading";

  show("game");

  window.scrollTo(0, 0);

  $("round").textContent =
    "じゅんび";

  $("prompt").textContent =
    "じゅんび中";

  setHint(
    "すこし まってね！"
  );

  showIllustration("neutral");

  setWord("–");

  setMeter(0);

  setStatus(
    "カメラを つないでいます"
  );

  try {

    const cameraStream =

      await navigator.mediaDevices.getUserMedia({

        video: {

          facingMode: "user",

          width: {

            ideal: 640

          },

          height: {

            ideal: 480

          }

        },

        audio: false

      });

    if (token !== session) {

      cameraStream.getTracks().forEach(track => {

        track.stop();

      });

      return;

    }

    stream = cameraStream;

    video.srcObject = stream;

    await video.play();

    if (token !== session) return;

    setStatus(
      "かおの はんていを じゅんびしています"
    );

    const mesh = new window.FaceMesh({

      locateFile: file =>
        FACE_ASSETS + file

    });

    faceMesh = mesh;

    mesh.setOptions({

      maxNumFaces: 1,

      refineLandmarks: false,

      minDetectionConfidence: 0.55,

      minTrackingConfidence: 0.55

    });

    mesh.onResults(result => {

      if (

        token !== session ||

        (

          state !== "baseline" &&

          state !== "play"

        )

      ) {

        return;

      }

      const points =
        result.multiFaceLandmarks?.[0];

      const raw = points

        ? faceMetrics(

            points,

            video.videoWidth,

            video.videoHeight

          )

        : null;

      processFace(

        raw,

        performance.now(),

        points

      );

    });

    const init =
      Promise.resolve().then(() => {

        return mesh.initialize();

      });

    detectionJob = init;

    try {

      await init;

    } finally {

      if (detectionJob === init) {

        detectionJob = null;

      }

    }

    if (token !== session) return;

    lastVideoTime = -1;

    videoAdvancedAt =
      performance.now();

    state = "baseline";

    $("prompt").innerHTML =
      "ふつうの<br>かおで";

    setHint(

      "くちを とじて カメラを みてね！"

    );

    showIllustration("neutral");

    setStatus(
      "かおを カメラに むけてね"
    );

    scheduleFrame(token);

  } catch (error) {

    if (token !== session) return;

    console.error(error);

    if (error.name === "NotAllowedError") {

      fail(

        "カメラを使えません。" +

        "Safariのこのサイトのカメラ設定を確認してください。"

      );

    } else if (error.name === "NotFoundError") {

      fail(

        "カメラが見つかりませんでした。"

      );

    } else {

      fail(

        "カメラまたは顔の判定を準備できませんでした。" +

        "通信とカメラの状態を確認してください。"

      );

    }

  }

}

/* =========================================
   ボタンの設定
========================================= */

$("start").addEventListener(

  "click",

  startGame

);

$("retry").addEventListener(

  "click",

  startGame

);

$("again").addEventListener(

  "click",

  startGame

);

$("finish").addEventListener(

  "click",

  finishGame

);

/* =========================================
   ページを離れたときにカメラを停止
========================================= */

window.addEventListener("pagehide", () => {

  if (state !== "title") {

    goTitle();

  }

});
