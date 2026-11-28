/**
 * Flow — 導覽轉場＋離場／進場政策（含 ScrollPolicy）
 * 唯一入口 go(name)；停練習音、首頁 BGM／入場、basics 暫停、
 * document 層捲頂，均經 adapters。
 */
window.Flow = (function () {
  /** practice／challenge：離場或進場時 halt 練習音 */
  const APP_DOC_LAYERS = Object.freeze(["practice", "challenge"]);

  /**
   * ScrollPolicy：只有首頁鎖定單視窗；其餘層一律文件流，內容超出即整頁捲動。
   * @param {string} name
   * @returns {"locked" | "document"}
   */
  function scrollModeOf(name) {
    return name === "home" ? "locked" : "document";
  }

  /**
   * @param {{
   *   getLayer: (name: string) => { classList: DOMTokenList, hidden: boolean } | null,
   *   setFlowAttr: (name: string) => void,
   *   setScrollMode?: (mode: "locked" | "document") => void,
   *   syncState: (s: { layer: string, busy: boolean }) => void,
   *   haltPracticeAudio: () => void,
   *   fadeHomeBgm: () => void,
   *   pauseBasics: () => void,
   *   prepareHomeEnter: () => void,
   *   onEnterHome: () => void,
   *   scrollDocumentTop: () => void,
   *   initialLayer?: string,
   *   transitionMs?: number,
   *   raf?: (cb: () => void) => void,
   *   delay?: (cb: () => void, ms: number) => void,
   * }} adapters
   */
  function create(adapters) {
    let current = adapters.initialLayer || "home";
    let busy = false;
    const transitionMs = adapters.transitionMs != null ? adapters.transitionMs : 420;
    const raf = adapters.raf || ((cb) => requestAnimationFrame(cb));
    const delay = adapters.delay || ((cb, ms) => setTimeout(cb, ms));

    function needsPracticeAudioHalt(from, to) {
      return APP_DOC_LAYERS.includes(from) || APP_DOC_LAYERS.includes(to);
    }

    /** document 層進場一律捲回頂端（避免沿用前一層的捲動位置） */
    function needsDocScroll(to) {
      return scrollModeOf(to) === "document";
    }

    /**
     * @param {string} name
     * @returns {Promise<void>}
     */
    function go(name) {
      if (busy || current === name) return Promise.resolve();
      const next = adapters.getLayer(name);
      const prev = adapters.getLayer(current);
      if (!next) return Promise.resolve();

      const from = current;
      const leavingHome = from === "home" && name !== "home";
      const enteringHome = name === "home";
      const leavingBasics = from === "basics" && name !== "basics";

      busy = true;
      adapters.syncState({ layer: from, busy: true });

      if (leavingBasics) adapters.pauseBasics();
      if (leavingHome) adapters.fadeHomeBgm();
      if (needsPracticeAudioHalt(from, name)) adapters.haltPracticeAudio();
      if (enteringHome) adapters.prepareHomeEnter();
      // ScrollPolicy 在轉場一開始就套用：先捲頂、切模式，新層不會先停在舊位置再跳
      if (adapters.setScrollMode) adapters.setScrollMode(scrollModeOf(name));
      if (needsDocScroll(name)) adapters.scrollDocumentTop();

      if (prev && prev !== next) {
        prev.classList.add("is-leaving");
        prev.classList.remove("is-active");
      }
      next.hidden = false;
      raf(() => {
        next.classList.add("is-active");
        next.classList.remove("is-leaving");
      });

      return new Promise((resolve) => {
        delay(() => {
          if (prev && prev !== next) {
            prev.hidden = true;
            prev.classList.remove("is-leaving", "is-active");
          }
          current = name;
          busy = false;
          adapters.syncState({ layer: name, busy: false });
          adapters.setFlowAttr(name);
          if (enteringHome) adapters.onEnterHome();
          resolve();
        }, transitionMs);
      });
    }

    return { go };
  }

  return { create, scrollModeOf, APP_DOC_LAYERS };
})();
