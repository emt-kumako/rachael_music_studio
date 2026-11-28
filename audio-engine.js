/**
 * AudioEngine — 聲音解鎖與輸出的單一入口（不含 DOM 查詢）
 *
 * - 每次使用者手勢（pointerdown／touchend／keydown）只要 AudioContext 不是 running 就嘗試解鎖；
 *   第一次失敗、切到背景被暫停，都由下一次手勢補回。
 * - 練習音、節拍器、調音音共用 output()（master gain）。
 */
window.AudioEngine = (function () {
  const GESTURES = Object.freeze(["pointerdown", "touchend", "keydown"]);

  /**
   * @param {{
   *   createContext: () => (AudioContext | null),
   *   target: { addEventListener: Function },
   *   getVolume?: () => number,
   * }} adapters
   */
  function create(adapters) {
    const getVolume = adapters.getVolume || (() => 1);
    let ctx = null;
    let master = null;
    let unlocked = false;
    let lastError = null;
    let contextUnavailable = false;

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
      return ctx;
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

    /** 必須在使用者手勢的同步階段呼叫 */
    function unlock() {
      if (!ensureContext()) return;
      if (ctx.state === "running") {
        unlocked = true;
        return;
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
      if (p && typeof p.then === "function") {
        p.then(
          () => {
            unlocked = ctx.state === "running";
          },
          (e) => recordError("resume", e)
        );
      }
    }

    function onGesture() {
      if (!ctx || ctx.state !== "running") unlock();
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

    return {
      unlock,
      isUnlocked: () => unlocked && !!ctx && ctx.state === "running",
      context: () => ensureContext(),
      output: () => (ensureContext() ? master : null),
      setVolume,
      lastError: () => lastError,
      recordError,
    };
  }

  return { create, GESTURES };
})();
