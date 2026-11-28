/**
 * AudioEngine — 聲音解鎖與輸出的單一入口（不含 DOM 查詢）
 *
 * - 每次使用者手勢（pointerdown／pointerup／touchend／click／keydown）只要 AudioContext 不是 running 就嘗試解鎖；
 *   第一次失敗、切到背景被暫停，都由下一次手勢補回。
 * - 練習音、節拍器、調音音共用 output()（master gain）。
 * - 播放失敗（例如首頁 BGM 被擋）以 retryOnNextGesture 排到下一次手勢重試，不在手勢外用計時器重試。
 * - iOS：navigator.audioSession 設為 playback，靜音開關開著仍有 Web Audio 聲音。
 * - diagnostics() 供 ?debug=1 面板讀取。
 * - UI 音效（UiSounds kind）預先抓取並在 context 建立後解碼成 buffer；解鎖一次全部可用。
 */
window.AudioEngine = (function () {
  /**
   * 解鎖在所有手勢事件都試；但觸控的 pointerdown 不算 user activation（Chromium／WebView），
   * 被擋的 <audio> 重試只在 activation 事件（touchend／pointerup／click／keydown、滑鼠 pointerdown）執行。
   */
  const GESTURES = Object.freeze(["pointerdown", "pointerup", "touchend", "click", "keydown"]);

  function isActivation(ev) {
    if (!ev || ev.type !== "pointerdown") return true;
    return ev.pointerType === "mouse";
  }

  /** 由 UA 判斷瀏覽器（LINE 內建／Chrome／Safari／其他）與平台 */
  function detectBrowser(ua) {
    const s = String(ua || "");
    const platform = /Android/i.test(s) ? "Android" : /iPhone|iPad|iPod/i.test(s) ? "iOS" : "Other";
    let browser = "Other";
    if (/\bLine\//i.test(s)) browser = "LINE";
    else if (/CriOS\/|Chrome\//.test(s) && !/Edg(A|iOS)?\//.test(s)) browser = "Chrome";
    else if (/Safari\//.test(s) && /Version\//.test(s)) browser = "Safari";
    return { browser, platform };
  }

  /**
   * @param {{
   *   createContext: () => (AudioContext | null),
   *   createDecoder?: () => ({ decodeAudioData: Function } | null),
   *   target: { addEventListener: Function },
   *   getVolume?: () => number,
   *   cueUrl?: (kind: string) => (string | null),
   *   fetchBytes?: (url: string) => Promise<ArrayBuffer>,
   *   navigator?: { userAgent?: string, audioSession?: { type: string } },
   *   bgm?: () => ({ paused: boolean, currentTime: number, readyState: number, error: any } | null),
   * }} adapters
   */
  function create(adapters) {
    const getVolume = adapters.getVolume || (() => 1);
    let ctx = null;
    let master = null;
    let unlocked = false;
    let lastError = null;
    let contextUnavailable = false;
    /** kind → { bytes: Promise<ArrayBuffer>, buffer: AudioBuffer | null, decoding: boolean } */
    const cues = new Map();
    /** key → attempt()；只在下一次手勢同步執行一次 */
    const retries = new Map();
    const nav = adapters.navigator || {};
    const env = detectBrowser(nav.userAgent);

    // iOS 16.4+：預設 ambient 類別會被靜音開關靜音；playback 不受影響
    try {
      if (nav.audioSession && "type" in nav.audioSession) nav.audioSession.type = "playback";
    } catch (e) {
      recordError("audioSession", e);
    }

    function recordError(where, e) {
      lastError = { where, message: (e && (e.name || e.message)) || String(e), at: Date.now() };
    }

    function ensureContext() {
      if (ctx || contextUnavailable) return ctx;
      try {
        ctx = adapters.createContext() || null;
      } catch (e) {
        recordError("createContext", e);
        ctx = null;
      }
      if (!ctx) {
        contextUnavailable = true;
        return null;
      }
      master = ctx.createGain();
      master.gain.value = clampVolume(getVolume());
      master.connect(ctx.destination);
      cues.forEach((_, kind) => decodeCue(kind));
      return ctx;
    }

    /** 離線 decoder（OfflineAudioContext）：解碼不需 user activation，可在第一次點擊前備好 buffer */
    let decoder;
    function offlineDecoder() {
      if (decoder !== undefined) return decoder;
      try {
        decoder = (adapters.createDecoder && adapters.createDecoder()) || null;
      } catch (e) {
        recordError("createDecoder", e);
        decoder = null;
      }
      return decoder;
    }

    function decodeWith(target, bytes) {
      // Safari 舊版只有 callback 形式
      return new Promise((resolve, reject) => {
        const p = target.decodeAudioData(bytes, resolve, reject);
        if (p && typeof p.then === "function") p.then(resolve, reject);
      });
    }

    function decodeCue(kind) {
      const cue = cues.get(kind);
      const target = offlineDecoder() || ctx;
      if (!cue || cue.buffer || cue.decoding || !target) return;
      cue.decoding = true;
      cue.bytes
        .then((bytes) => decodeWith(target, bytes))
        .then((buffer) => {
          cue.buffer = buffer;
        })
        .catch((e) => {
          cue.decoding = false;
          recordError("cue:" + kind, e);
        });
    }

    function preloadCues(kinds) {
      if (!adapters.cueUrl || !adapters.fetchBytes) return;
      (kinds || []).forEach((kind) => {
        if (cues.has(kind)) return;
        const url = adapters.cueUrl(kind);
        if (!url) return;
        let bytes;
        try {
          bytes = Promise.resolve(adapters.fetchBytes(url));
        } catch (e) {
          bytes = Promise.reject(e);
        }
        cues.set(kind, { bytes, buffer: null, decoding: false });
        decodeCue(kind);
      });
    }

    /** UI 音效；buffer 未就緒或未解鎖時略過，不阻擋操作 */
    function playCue(kind) {
      const cue = cues.get(kind);
      if (!cue || !cue.buffer || !ctx) return false;
      if (ctx.state !== "running") unlock();
      try {
        const src = ctx.createBufferSource();
        src.buffer = cue.buffer;
        src.connect(ctx.destination);
        src.start(0);
        return true;
      } catch (e) {
        recordError("cue:" + kind, e);
        return false;
      }
    }

    function playSilentBuffer() {
      try {
        const src = ctx.createBufferSource();
        src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        src.connect(master);
        src.start(0);
      } catch (e) {
        recordError("silentBuffer", e);
      }
    }

    /**
     * 必須在使用者手勢的同步階段呼叫。
     * @returns {Promise<boolean>} 這次嘗試後 context 是否為 running
     */
    function unlock() {
      if (!ensureContext()) return Promise.resolve(false);
      if (ctx.state === "running") {
        unlocked = true;
        return Promise.resolve(true);
      }
      unlocked = false;
      let p;
      try {
        p = ctx.resume();
      } catch (e) {
        recordError("resume", e);
      }
      // 靜音 buffer 也要在手勢同步階段送出（iOS 舊版靠它解鎖）
      playSilentBuffer();
      return Promise.resolve(p).then(
        () => {
          unlocked = ctx.state === "running";
          return unlocked;
        },
        (e) => {
          recordError("resume", e);
          return false;
        }
      );
    }

    function retryOnNextGesture(key, attempt) {
      retries.set(key, attempt);
    }

    function cancelRetry(key) {
      retries.delete(key);
    }

    function onGesture(ev) {
      if (!ctx || ctx.state !== "running") unlock();
      if (!retries.size || !isActivation(ev)) return;
      const due = Array.from(retries.entries());
      retries.clear();
      due.forEach(([key, attempt]) => {
        try {
          attempt();
        } catch (e) {
          recordError("retry:" + key, e);
        }
      });
    }

    GESTURES.forEach((type) => {
      adapters.target.addEventListener(type, onGesture, { capture: true, passive: true });
    });

    function clampVolume(v) {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
    }

    function setVolume(v) {
      if (master) master.gain.value = clampVolume(v);
    }

    function bgmState() {
      const el = adapters.bgm ? adapters.bgm() : null;
      if (!el) return "none";
      if (el.error) return `error(${el.error.code || "?"})`;
      const t = Number(el.currentTime || 0).toFixed(1);
      return `${el.paused ? "paused" : "playing"} @${t}s ready=${el.readyState}`;
    }

    function diagnostics() {
      return {
        browser: env.browser,
        platform: env.platform,
        contextState: ctx ? ctx.state : contextUnavailable ? "unavailable" : "none",
        unlocked: unlocked && !!ctx && ctx.state === "running",
        audioSession: nav.audioSession ? nav.audioSession.type : "n/a",
        cuesReady: Array.from(cues.values()).filter((c) => c.buffer).length + "/" + cues.size,
        lastError,
        bgmState: bgmState(),
      };
    }

    return {
      diagnostics,
      unlock,
      isUnlocked: () => unlocked && !!ctx && ctx.state === "running",
      context: () => ensureContext(),
      output: () => (ensureContext() ? master : null),
      setVolume,
      preloadCues,
      playCue,
      retryOnNextGesture,
      cancelRetry,
      lastError: () => lastError,
      recordError,
    };
  }

  return { create, detectBrowser, GESTURES };
})();
