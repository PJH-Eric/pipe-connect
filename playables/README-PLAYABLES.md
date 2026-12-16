# 水管接通 — YouTube Playables 版

這是從原遊戲 `public/` 額外整理出的獨立 Playables 版；原網站版未被修改。

## 主要修改

- `index.html` 位於 ZIP 根目錄，YouTube Playables SDK script 放在 `<head>` 最前面、任何遊戲程式之前。
- 新增 `js/playables.js` bridge，集中處理：
  - `firstFrameReady()`：載入畫面可見後呼叫。
  - `gameReady()`：主選單 render 完成且可互動後呼叫。
  - `loadData()` / `saveData()`：啟動時先 await 載入，之後才允許儲存；連續儲存會節流、只保留最新資料，`onPause` 時立即 flush。
  - `onPause` / `onResume`：暫停時保存進度、停止音樂、計時、倒數與 3D render；恢復後才繼續。
  - `isAudioEnabled()` / `onAudioEnabledChange`：YouTube 靜音或系統暫停時，遊戲音效與音樂都不能輸出。
  - `getLanguage()`：Playables 語言映射到繁體中文、简体中文或 English；語言不寫入雲端存檔。
- 存檔改為版本化 JSON：`{ "version": 1, "data": { settings, last, saves, progress } }`。解析失敗或格式異常時回到預設值，也相容舊版未包裝的物件格式。
- 移除 Google Analytics、回遊戲大廳、Portaly 贊助、結果分享、`navigator.share`、html2canvas、SEO/canonical/OG/JSON-LD、robots/sitemap 與未引用的 cover/seo 圖片。
- 移除 Page Visibility API；遊戲與音訊暫停只由 Playables SDK callback 控制。
- 不使用 `localStorage`、`sessionStorage` 或 IndexedDB。本機直接開啟且不在 Playables 環境時，存檔只保留在記憶體，重新整理後不會保留；這是為了讓 Playables 審查的靜態掃描不混淆。
- 所有遊戲資源皆為相對路徑；唯一外部 script 是官方 Playables SDK。

## 本機測試

在這個目錄啟動任一靜態伺服器，例如：

```sh
python3 -m http.server 8000
```

再開啟 `http://127.0.0.1:8000/`。本機模式可遊玩，但進度只存在記憶體。

注意：正式 ZIP 會載入官方 SDK script；若本機沒有網路，SDK 載入失敗時遊戲仍會以 fallback 啟動。

## ZIP 內容

ZIP 根目錄直接包含 `index.html`，以及 `css/`、`js/`、`icons/` 與 favicon 檔案；不包含原 repo 的 server、scripts、tests 或 SEO 檔案。

## 已做驗證

- 靜態掃描外部 URL、fetch、WebSocket、瀏覽器持久化儲存、Page Visibility、分享 API 與外部連結：只剩官方 SDK URL 與 SVG namespace。
- 非 vendor JavaScript 全數通過 `node --check`。
- 以自寫 ytgame stub 驗證 callback 註冊、`firstFrameReady`、`loadData`、`gameReady`、節流 `saveData`、`onPause` flush、`onResume`、音訊開關、語言讀取與存檔不含語言。
- 以核心模組驗證建立關卡、開始對局與旋轉水管後步數增加。
- 以本機靜態伺服器確認入口、CSS、主要 JS、three.js 與 favicon 均可取得。

## 尚未驗證／後續事項

- 尚未在 YouTube Playables Developer Portal 或官方 Test Suite 驗證。
- 尚未完成 early access / interest form、IARC 年齡分級、Portal metadata 與不同比例縮圖。
- 尚未在 YouTube Android、iOS、行動版網站與電腦版網站實機測試。
- 本環境的 headless Chrome 因 WebGL domain policy 無法啟動，因此未完成瀏覽器視覺截圖驗證；送審前仍需在官方 Test Suite 與實機確認畫面、效能與音訊。
- 本包不代表已通過 YouTube 審查。
