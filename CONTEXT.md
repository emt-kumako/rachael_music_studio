# Domain glossary

## ScaleNotes / BandInstruments.scaleNotes

樂器「音階練習音池」：以該樂器音域起始記譜音為大調主音，過濾 `instrument.notes` 得到大調音級音列。音階練習與指法挑戰共用此 seam（`BandInstruments.scaleNotes`）。

## PracticeTiming

練習「怎麼排、打多久」的純計算 module：依音數、方向（上行／下行／上行後下行）、音階或半音階、每音拍數與 BPM，產出音列索引序列、4/4 拍值計畫，以及各步的發音時長／小節起始拍。不含 DOM、不含音訊。

## FingeringChallenge

「指法挑戰」純計算 module：從樂器大調音階音抽出一局題目（預設 5 題），每題 1 個譜面提示音與 3 個指法選項（優先選指法指紋不同者），並可判定對錯。音池委派 `BandInstruments.scaleNotes`。不含 DOM、不含音訊。

## ChallengeShell

指法挑戰 UI 流程殼：`ChallengeShell.create(adapters)` 提供 `open / start / answer / advance / replay / reset`。畫面經單一 `render(viewModel)`（譜面提示為結構化 `prompt` 欄位，HTML 組裝在 adapter）；進場停音／換層、題音、UI cue 走 adapters。題庫仍委派 `FingeringChallenge`。不含 DOM。換層經 `Flow.go`（`goChallenge` adapter）。

## Flow

導覽 module：`Flow.create(adapters)` 提供唯一入口 `go(name)`。負責層轉場（active／leaving／hidden）、`body[data-flow]`、ScrollPolicy（經 `setScrollMode` 寫入 `html[data-scroll]`）、離開或進入 practice／challenge 時 halt 練習音、離開 home 淡出 BGM、進入 home 的空白淡入、離開 basics 暫停影片。轉場一開始就套用 ScrollPolicy：寫入捲動模式，進 document 層時 `scrollDocumentTop`（不等轉場結束，避免新層先停在舊位置再跳）。不含音訊實作本身（經 adapters）。

## ScrollPolicy

每一層的捲動模式，`Flow.scrollModeOf(name)`：`home` 為 `locked`（單視窗、不捲動）；其餘所有層為 `document`（整頁文件流，內容超出就自然捲動）。`document` 模式只讓 viewport（html）捲，body 不可成為捲動容器，也不做層內 nested scroll。面板不以 `100vh` 設上限或裁切。防雙擊放大只靠 CSS `touch-action: manipulation`，不在 JS 攔截觸控。

## FingeringCharts

指法／把位圖 module：`chartHtml(instrument, note)` 回傳 HTML 字串（活塞、長號把位、木管 SVG、鋼琴等）。練習頁與指法挑戰共用此 seam；不掛載 DOM、不讀取全域練習狀態。

## UiSounds

UI 按鈕回饋音的對照 module：將音效種類（choose／back／startGame／correct／wrong／finish）對應到站內資產路徑。不含 DOM、不負責實際播放（播放由 AudioEngine 的 `playCue`）。

## AudioEngine

聲音解鎖與輸出的單一入口：`AudioEngine.create(adapters)`（注入 AudioContext 建構、事件目標、音量、UI 音效 URL／抓取、navigator、首頁 BGM 元素）。不含 DOM 查詢。

- 解鎖：每次使用者手勢（pointerdown／pointerup／touchend／click／keydown）只要 AudioContext 不是 `running` 就 `resume()`＋播靜音 buffer；首次失敗或切背景被暫停，都由下一次手勢補回。`unlock()` 回傳 Promise<boolean>（是否 running）。app 不直接呼叫 `resume()`；回前景只在已有 context 時嘗試，不在手勢前建立 context。
- 輸出：練習音、節拍器、調音音、指法挑戰題音共用 `output()`（master gain），`setVolume` 對應音量滑桿。
- UI 音效：`preloadCues` 預抓並以離線 decoder（`createDecoder`，OfflineAudioContext）在第一次點擊前解碼；`playCue(kind)` 直接接到輸出端（不經 master gain，音量滑桿不影響 UI 音效，沿用舊行為），未就緒則略過。
- 重試：`retryOnNextGesture(key, attempt)` 把被擋的播放（首頁 BGM）排到下一次 user activation 手勢同步執行（觸控 pointerdown 不算 activation，改在 touchend／pointerup／click）；`cancelRetry` 於離開首頁時取消。不在手勢外用計時器重試。
- iOS：`navigator.audioSession.type = "playback"`，靜音開關不影響 Web Audio。
- 診斷：`diagnostics()` 回傳瀏覽器／平台（LINE／Chrome／Safari）、context 狀態、解鎖、audioSession、UI 音效就緒數、BGM 狀態、最近錯誤；網址帶 `?debug=1` 時於角落顯示。

首頁 BGM 仍以 `<audio>` 播放（較長、起訖時間控制），不改 Web Audio。
