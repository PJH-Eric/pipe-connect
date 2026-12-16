/* ===== game.js — 遊戲畫面：3D 盤面＋資訊欄＋操作列＋暫停／結算彈窗 ===== */
import { h, icon, Button, IconButton, openModal, hasModal, toast, Stars, fmtTime } from './kit.js';
import { DIFFS, rateStars, starTimeLimit } from '../core/levels.js';
import { t } from '../i18n.js';
import { store, save, loadGame, saveGame, clearGame } from '../storage.js';
import { sfx, vibrate } from '../audio.js';
import { PipeScene } from '../scene.js';
import { Session } from '../core/session.js';
import { kind } from '../core/rules.js';
import { campaignBoard, randomBoard, dailyBoard, LEVELS_PER_DIFF, taipeiDateKey } from '../core/levels.js';
import { recordResult } from '../core/progress.js';
import { isPaused } from '../playables.js';

function makeBoard(p) {
  if (p.mode === 'campaign') return campaignBoard(p.diff, p.index);
  if (p.mode === 'daily') return dailyBoard(p.diff, p.dateKey);
  return randomBoard(p.diff, p.seed);
}

export function newRandomSeed() {
  return Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

export function gameScreen(params, ctx) {
  let session = null;
  let scene = null;
  let resultModal = null;
  let pauseModal = null;
  let cursor = -1;
  let lastWet = 0;
  let winTimer = 0;
  let pendingResult = null;
  let pendingRestart = false;
  let left = false;
  // 開局 3、2、1 倒數：倒數期間盤面蓋著遮罩不能操作，喊「開始！」才開始計時
  const COUNTDOWN_MS = 3000;
  const cd = { tick: 0, goT: 0, active: false, resumeAfterPause: false };
  // 闖關與每日挑戰會記住玩到一半的進度；隨機模式每次都是新題，不存
  const saveKey = params.mode === 'campaign' ? `c:${params.diff}:${params.index}` : params.mode === 'daily' ? `d:${params.dateKey}:${params.diff}` : '';
  const persist = () => {
    if (saveKey && session && session.started && !session.done && (session.moves > 0 || session.hintsUsed > 0)) saveGame(saveKey, session.snapshot());
  };

  /* ---------- 版面 ---------- */
  const elLabel = h('div', { class: 'hud-label' });
  const elTags = h('div', { class: 'hud-tags' });
  // 目前這樣玩下去可以拿幾顆星（步數、時間或提示超過門檻就會少一顆）
  const elStars = h('div', { class: 'hud-stars' });
  let shownStars = -1;
  const chip = (ico, cls) => {
    const value = h('b', { class: 'chip-value' });
    const name = h('span', { class: 'chip-name' });
    return { root: h('div', { class: 'chip ' + cls }, icon(ico), h('span', { class: 'chip-text' }, name, value)), value, name };
  };
  const chipMoves = chip('moves', 'chip-moves');
  const chipTime = chip('clock', 'chip-time');
  const chipWet = chip('drop', 'chip-wet chip-primary');
  // 已接通數是這一局最主要的進度：數字加一條進度條，一眼看出離完成多遠
  const wetBar = h('i', { class: 'chip-bar-fill' });
  chipWet.root.append(h('span', { class: 'chip-bar', 'aria-hidden': 'true' }, wetBar));
  const elWarn = h('div', { class: 'hud-warn', role: 'status', hidden: true });
  const hud = h('div', { class: 'hud' }, h('div', { class: 'hud-head' }, elLabel, elTags, elStars), h('div', { class: 'hud-chips' }, chipWet.root, chipMoves.root, chipTime.root), elWarn);

  const btnUndo = Button({ ico: 'undo', label: '', onClick: () => doUndo() });
  const btnHint = Button({ ico: 'hint', label: '', badge: '', onClick: () => doHint() });
  // 「重來」移到暫停選單，不再和復原、提示並排，避免連點時誤觸
  const bar = h('div', { class: 'bar' }, btnUndo, btnHint);

  const stageHost = h('div', { class: 'stage-host' });
  const tip = h('div', { class: 'cd-tip' });
  const live = h('div', { class: 'sr-only', 'aria-live': 'polite' });
  const cdNum = h('b', { class: 'cd-num' });
  // 操作提示放在倒數遮罩裡：等倒數時順便看，倒數完就不會蓋到盤面
  const cdEl = h('div', { class: 'countdown', role: 'status', 'aria-live': 'assertive', hidden: true }, cdNum, tip);
  const btnZoomIn = IconButton({ ico: 'plus', label: '', onClick: () => scene.zoomBy(1.3) });
  const btnZoomOut = IconButton({ ico: 'minus', label: '', onClick: () => scene.zoomBy(1 / 1.3) });
  const btnView = IconButton({ ico: 'view', label: '', onClick: () => scene.resetView() });
  const zoom = h('div', { class: 'zoom' }, btnZoomIn, btnZoomOut, btnView);
  const stage = h('div', { class: 'stage', tabindex: '0', role: 'application' }, stageHost, zoom, cdEl, live);
  const el = h('div', { class: 'game' }, h('div', { class: 'game-side' }, hud, bar), stage);

  /* ---------- 文字（切換語言時重刷） ---------- */
  function title() {
    if (params.mode === 'campaign') return t('game.titleCampaign', { diff: t('diff.' + params.diff), n: params.index + 1 });
    if (params.mode === 'daily') return t('game.titleDaily', { diff: t('diff.' + params.diff) });
    return t('game.titleRandom', { diff: t('diff.' + params.diff) });
  }

  function refreshTexts() {
    ctx.setTitle(title());
    elLabel.textContent = title();
    const b = session.board;
    elTags.replaceChildren(...[
      h('span', { class: 'tag' }, `${b.w}×${b.h}`),
      b.colors > 1 && h('span', { class: 'tag tag-colors' }, icon('colors'), t('game.tagColors', { n: b.colors })),
      b.wrap && h('span', { class: 'tag tag-wrap' }, icon('wrap'), t('game.tagWrap')),
    ].filter(Boolean));
    chipMoves.name.textContent = t('game.moves');
    chipTime.name.textContent = t('game.time');
    chipWet.name.textContent = t('game.wet');
    btnUndo.querySelector('.btn-label').textContent = t('game.undo');
    btnHint.querySelector('.btn-label').textContent = t('game.hint');
    for (const [btn, key] of [[btnZoomIn, 'game.zoomIn'], [btnZoomOut, 'game.zoomOut'], [btnView, 'game.resetView']]) {
      btn.setAttribute('aria-label', t(key));
      btn.title = t(key);
    }
    stage.setAttribute('aria-label', t('game.boardAria'));
    const tips = [t('game.tipTap')];
    if (b.colors > 1) tips.push(t('game.tipColors'));
    if (b.wrap) tips.push(t('game.tipWrap'));
    tip.replaceChildren(...tips.map((x) => h('p', null, x)));
    shownStars = -1;
    refreshHud();
  }

  function refreshHud() {
    const f = session.flow;
    chipMoves.value.textContent = params.diff === 'tot' ? String(session.moves) : `${session.moves} / ${session.par}`;
    chipTime.value.textContent = fmtTime(session.seconds());
    chipWet.value.textContent = `${f.wet} / ${session.board.cells.length}`;
    btnUndo.disabled = cd.active || !session.canUndo;
    btnHint.disabled = cd.active || !session.canHint;
    wetBar.style.width = `${Math.round((f.wet / session.board.cells.length) * 100)}%`;
    btnHint.querySelector('.btn-badge').textContent = session.hintsLeft === Infinity ? '∞' : String(session.hintsLeft);
    refreshStars();
    elWarn.hidden = !f.mixed;
    elWarn.textContent = f.mixed ? t('game.mixed') : '';
  }

  function refreshStars() {
    if (params.diff === 'tot') {
      elStars.hidden = true;
      return;
    }
    const n = rateStars({ diff: params.diff, par: session.par, moves: session.moves, seconds: session.seconds(), hints: session.hintsUsed, timeLimit: starTimeLimit(session.board) });
    if (n === shownStars) return;
    shownStars = n;
    const row = Stars(n, { size: 'stars-sm' });
    row.setAttribute('aria-label', t('game.starsNow', { n }));
    row.title = t('game.starsNow', { n });
    elStars.replaceChildren(row);
  }

  /* ---------- 開局倒數 ---------- */
  function popNum(text) {
    cdNum.textContent = text;
    cdNum.classList.remove('pop');
    void cdNum.offsetWidth;
    cdNum.classList.add('pop');
  }

  function stopCountdown() {
    clearInterval(cd.tick);
    clearTimeout(cd.goT);
    cd.tick = cd.goT = 0;
    cd.active = false;
    cdEl.hidden = true;
    cdEl.classList.remove('go');
  }

  function startCountdown() {
    stopCountdown();
    if (window.__PIPE_SKIP_COUNTDOWN__) {
      if (session.started) session.resume();
      else session.start();
      refreshHud();
      return;
    }
    // 用累計的方式倒數，而且每次最多只算 120ms：畫面卡住的那段時間不算，
    // 慢的裝置才不會一卡就把 3、2、1 吃掉
    let remain = COUNTDOWN_MS;
    let prev = Date.now();
    let last = 0;
    cd.active = true;
    cdEl.hidden = false;
    const step = () => {
      const now = Date.now();
      remain -= Math.min(120, Math.max(0, now - prev));
      prev = now;
      if (remain <= 0) {
        clearInterval(cd.tick);
        cd.tick = 0;
        cd.active = false;
        cdEl.classList.add('go');
        cdEl.setAttribute('aria-label', t('cd.go'));
        popNum(t('cd.go'));
        sfx('go');
        // 接回來的對局從暫停狀態繼續計時；新局從這一刻開始計時
        if (session.started) session.resume();
        else session.start();
        refreshHud();
        cd.goT = setTimeout(() => {
          cd.goT = 0;
          cdEl.hidden = true;
          cdEl.classList.remove('go');
        }, 650);
        return;
      }
      const n = Math.ceil(remain / 1000);
      if (n !== last) {
        last = n;
        cdEl.setAttribute('aria-label', t('cd.aria', { n }));
        popNum(String(n));
        sfx('count');
      }
    };
    step();
    cd.tick = setInterval(step, 40);
    refreshHud();
  }

  /* ---------- 開局／重來 ---------- */
  function begin({ fresh = false } = {}) {
    clearTimeout(winTimer);
    session = new Session(makeBoard(params), params);
    let resumed = false;
    if (fresh) clearGame(saveKey);
    else if (saveKey && session.restore(loadGame(saveKey))) resumed = true;
    lastWet = session.flow.wet;
    cursor = -1;
    shownStars = -1;
    scene.setBoard(session.board);
    scene.applyFlow(session.flow, { instant: true });
    refreshTexts();
    // 格子在螢幕上太小時（大盤面＋小手機），第一次提醒可以放大
    requestAnimationFrame(() => {
      if (left || store().last.zoomTipSeen || scene.measure().cellPx >= 34) return;
      store().last.zoomTipSeen = true;
      save();
      toast(t('game.zoomTip'), 'plus');
    });
    // 等盤面真的畫出來再開始倒數，慢的裝置才不會倒數到一半畫面才出現
    const mine = session;
    cdEl.hidden = false;
    cd.active = true;
    cdNum.textContent = '3';
    refreshHud();
    scene.onFirstFrame(() => {
      if (left || session !== mine) return;
      if (resumed) toast(t('game.resumed'), 'play');
      if (cd.active && !cd.tick && !hasModal()) startCountdown();
    });
  }

  function restart() {
    sfx('click');
    begin({ fresh: true });
  }

  /** 已經玩了一陣子才按「重來」：先確認，免得誤觸把進度清掉 */
  function askRestart() {
    if (cd.active || hasModal()) return;
    if (session.done || session.moves < 5) return restart();
    session.pause();
    sfx('click');
    let confirmed = false;
    const modal = openModal({
      title: t('confirm.restart'),
      cls: 'modal-confirm',
      closeLabel: t('confirm.keep'),
      body: h('p', { class: 'confirm-text' }, t('confirm.body', { n: session.moves })),
      actions: [
        Button({ ico: 'play', label: t('confirm.keep'), variant: 'primary', onClick: () => modal.close() }),
        Button({ ico: 'restart', label: t('pause.restart'), attrs: { 'data-act': 'confirm-restart' }, onClick: () => { confirmed = true; modal.close(); } }),
      ],
      onClose: () => {
        if (left) return;
        if (isPaused()) {
          pendingRestart = confirmed;
          return;
        }
        if (confirmed) restart();
        else session.resume();
      },
    });
  }

  /* ---------- 操作 ---------- */
  function afterChange() {
    scene.applyFlow(session.flow);
    if (session.flow.wet > lastWet) sfx('water');
    lastWet = session.flow.wet;
    refreshHud();
    if (session.done) win();
    else persist();
  }

  function doTap(i) {
    if (!session || session.done || cd.active || hasModal()) return;
    const r = session.tap(i);
    if (!r.ok) {
      if (r.reason === 'locked') {
        sfx('locked');
        vibrate(30);
        scene.shake(i);
        if (!store().last.lockedTipSeen) {
          store().last.lockedTipSeen = true;
          save();
          toast(t('game.lockedTip'), 'lock');
        }
      }
      return;
    }
    scene.turn(i, 1);
    sfx('turn');
    vibrate(8);
    afterChange();
  }

  function doUndo() {
    if (cd.active) return;
    const i = session.undo();
    if (i < 0) return;
    scene.turn(i, -1);
    sfx('undo');
    afterChange();
  }

  function doHint() {
    if (cd.active) return;
    const r = session.hint();
    if (r === -1) return;
    scene.setRot(r.i, 0);
    scene.pulse(r.i);
    sfx('hint');
    setCursor(r.i);
    afterChange();
  }

  function setCursor(i) {
    cursor = i;
    scene.setCursor(i);
  }

  function describe(i) {
    const b = session.board;
    const c = b.cells[i];
    const color = session.flow.color[i];
    return [
      t('game.cellPos', { r: Math.floor(i / b.w) + 1, c: (i % b.w) + 1 }),
      c.src ? t('game.cellSource') : t('kind.' + kind(c.mask)),
      color < 0 ? t('game.cellMixed') : color > 0 ? t('game.cellWet') : t('game.cellDry'),
      c.locked ? t('game.cellLocked') : '',
    ].filter(Boolean).join(t('game.sep'));
  }

  function onKey(ev) {
    if (!session || hasModal() || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (cd.active && ev.key !== 'Escape') return;
    const tag = ev.target?.closest?.('button,a,[role="slider"],[role="switch"]');
    const b = session.board;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (move) {
      if (tag && tag !== stage) return;
      let x = cursor < 0 ? 0 : cursor % b.w, y = cursor < 0 ? 0 : Math.floor(cursor / b.w);
      if (cursor >= 0) {
        x = b.wrap ? (x + move[0] + b.w) % b.w : Math.min(b.w - 1, Math.max(0, x + move[0]));
        y = b.wrap ? (y + move[1] + b.h) % b.h : Math.min(b.h - 1, Math.max(0, y + move[1]));
      }
      setCursor(y * b.w + x);
      live.textContent = describe(cursor);
    } else if ((ev.key === ' ' || ev.key === 'Enter') && cursor >= 0 && (!tag || tag === stage)) {
      doTap(cursor);
      live.textContent = describe(cursor);
    } else if (ev.key === 'z' || ev.key === 'Z' || ev.key === 'Backspace') doUndo();
    else if (ev.key === 'h' || ev.key === 'H') doHint();
    else if (ev.key === '+' || ev.key === '=') scene.zoomBy(1.3);
    else if (ev.key === '-' || ev.key === '_') scene.zoomBy(1 / 1.3);
    else if (ev.key === '0') scene.resetView();
    else if (ev.key === 'Escape') openPause();
    else return;
    ev.preventDefault();
  }

  /* ---------- 暫停 ---------- */
  function openPause() {
    if (hasModal() || session.done) return;
    // 倒數中暫停：先停掉倒數，繼續時從 3 重新數
    cd.resumeAfterPause = cd.active;
    stopCountdown();
    session.pause();
    sfx('click');
    const close = (fn) => () => {
      pauseModal.close('action');
      fn?.();
    };
    pauseModal = openModal({
      title: t('pause.title'),
      cls: 'modal-menu',
      closeLabel: t('pause.resume'),
      body: h('div', { class: 'menu-col' },
        Button({ ico: 'play', label: t('pause.resume'), variant: 'primary', size: 'lg', onClick: close() }),
        Button({ ico: 'restart', label: t('pause.restart'), size: 'lg', onClick: close(askRestart) }),
        Button({ ico: 'list', label: t('result.back.' + params.mode), size: 'lg', onClick: close(() => ctx.back()) }),
        Button({ ico: 'home', label: t('result.home'), size: 'lg', onClick: close(() => ctx.home()) }),
      ),
      onClose: () => {
        pauseModal = null;
        if (left || isPaused()) return;
        if (cd.resumeAfterPause) startCountdown();
        else session.resume();
        cd.resumeAfterPause = false;
      },
    });
  }

  function systemPause() {
    if (!session || left) return;
    persist();
    if (cd.active) cd.resumeAfterPause = true;
    stopCountdown();
    clearTimeout(winTimer);
    winTimer = 0;
    session.pause();
    scene?.stop();
  }

  function systemResume() {
    if (!session || left) return;
    scene?.start();
    if (pendingRestart) {
      pendingRestart = false;
      restart();
      return;
    }
    if (pendingResult && !resultModal) {
      const pending = pendingResult;
      winTimer = setTimeout(() => {
        winTimer = 0;
        pendingResult = null;
        if (!left) showResult(pending.r, pending.out, pending.prevBest);
      }, 250);
      return;
    }
    if (hasModal()) return;
    cdEl.hidden = true;
    cdEl.classList.remove('go');
    if (cd.resumeAfterPause) {
      cd.resumeAfterPause = false;
      startCountdown();
    } else if (session.started && !session.done) {
      session.resume();
    }
  }

  /* ---------- 過關與結算 ---------- */
  function win() {
    const r = session.result();
    const today = taipeiDateKey();
    const prevBest = params.mode === 'campaign' ? store().progress.camp[params.diff].best[params.index] : null;
    const out = recordResult(store().progress, r, today);
    delete store().saves[saveKey];
    save();
    scene.celebrate(session.flow.dist);
    scene.setCursor(-1);
    sfx('win');
    vibrate([20, 60, 40]);
    pendingResult = { r, out, prevBest };
    winTimer = setTimeout(() => {
      winTimer = 0;
      pendingResult = null;
      if (!left) showResult(r, out, prevBest);
    }, store().settings.reduceMotion ? 250 : 1100);
  }

  function showResult(r, out) {
    const go = (fn) => () => {
      resultModal?.close('action');
      fn();
    };
    const hasNext = params.mode === 'campaign' && params.index < LEVELS_PER_DIFF - 1;
    const actions = [];
    if (params.mode === 'campaign') {
      if (hasNext) actions.push(Button({ ico: 'next', label: t('result.next'), variant: 'primary', size: 'lg', onClick: go(() => ctx.go('game', { ...params, index: params.index + 1 }, { replace: true })) }));
      actions.push(Button({ ico: 'restart', label: t('result.again'), variant: hasNext ? 'soft' : 'primary', size: 'lg', onClick: go(restart) }));
    } else if (params.mode === 'random') {
      actions.push(Button({ ico: 'dice', label: t('result.newGame'), variant: 'primary', size: 'lg', onClick: go(() => ctx.go('game', { ...params, seed: newRandomSeed() }, { replace: true })) }));
    } else {
      // 每日挑戰：今天還有沒完成的難度就直接帶去下一題
      const day = store().progress.daily[params.dateKey] || {};
      const at = DIFFS.indexOf(params.diff);
      const nextDiff = [...DIFFS.slice(at + 1), ...DIFFS.slice(0, at)].find((d) => !day[d]);
      if (nextDiff && params.dateKey === taipeiDateKey()) {
        actions.push(Button({ ico: 'next', label: t('result.nextDaily', { diff: t('diff.' + nextDiff) }), variant: 'primary', size: 'lg', attrs: { 'data-act': 'next-daily' }, onClick: go(() => ctx.go('game', { ...params, diff: nextDiff }, { replace: true })) }));
      }
      actions.push(Button({ ico: 'restart', label: t('result.again'), variant: nextDiff ? 'soft' : 'primary', size: 'lg', onClick: go(restart) }));
    }
    actions.push(Button({ ico: 'list', label: t('result.back.' + params.mode), size: 'lg', onClick: go(() => ctx.back()) }));
    actions.push(Button({ ico: 'home', label: t('result.home'), size: 'lg', onClick: go(() => ctx.home()) }));

    const stat = (ico, name, value, note) => h('div', { class: 'res-stat' }, icon(ico), h('span', { class: 'res-name' }, name), h('b', null, value), note && h('span', { class: 'res-note' }, note));
    const body = h('div', { class: 'res' },
      h('h2', { class: 'res-headline', id: 'res-headline' }, t(params.diff === 'tot' ? 'result.titleTot' : 'result.title')),
      Stars(r.stars, { size: 'stars-xl' }),
      h('p', { class: 'res-level' }, title()),
      h('div', { class: 'res-stats' },
        stat('moves', t('game.moves'), String(r.moves), params.diff === 'tot' ? null : t('result.par', { n: r.par })),
        stat('clock', t('game.time'), fmtTime(r.seconds), params.diff === 'tot' ? null : t('result.target', { t: fmtTime(r.timeLimit) })),
        stat('hint', t('result.hints'), String(r.hints)),
      ),
      out.newBest && h('p', { class: 'res-best' }, icon('trophy'), t('result.newBest')),
      params.diff !== 'tot' && r.stars < 3 && h('p', { class: 'res-tip' }, t(r.hints > 0 ? 'result.tipHint' : r.stars === 2 && r.moves <= Math.ceil(r.par * 1.2) ? 'result.tipTime' : 'result.tipMoves')),
      out.newAchievements.length > 0 && h('div', { class: 'res-ach' },
        h('p', { class: 'res-ach-title' }, t('result.newAch')),
        out.newAchievements.map((id) => h('div', { class: 'res-ach-item' }, icon('trophy'), h('span', null, t('ach.' + id)))),
      ),
    );
    if (out.newAchievements.length) setTimeout(() => sfx('achievement'), 500);
    else setTimeout(() => sfx('star'), 300);
    resultModal = openModal({
      title: t(params.diff === 'tot' ? 'result.titleTot' : 'result.title'),
      cls: 'modal-result',
      labelledBy: 'res-headline',
      closable: false,
      body,
      actions,
      onClose: () => (resultModal = null),
    });
  }

  function makeScene() {
    return new PipeScene(stageHost, {
      // 設定裡關掉高畫質，或這台裝置之前量過跑不動，就直接用低畫質
      lowQuality: !store().settings.hiQuality || !!store().last.autoLow,
      onQuality: (q) => {
        if (q === 'low' && store().settings.hiQuality) {
          store().last.autoLow = true;
          save();
        }
      },
      onTap: doTap,
      onHover: (i) => {
        if (!hasModal() && session && !session.done) setCursor(i);
      },
      // WebGL 被系統收走又拿回來：照目前的對局狀態整個重畫
      onRestored: () => {
        if (left || !session) return;
        scene.setBoard(session.board);
        scene.applyFlow(session.flow, { instant: true });
      },
    });
  }

  /* ---------- 啟動 ---------- */
  const tick = setInterval(() => {
    if (!isPaused() && session && !session.done) {
      chipTime.value.textContent = fmtTime(session.seconds());
      refreshStars();
    }
  }, 250);
  document.addEventListener('keydown', onKey);

  return {
    el,
    title,
    pause: () => session && openPause(),
    systemPause,
    systemResume,
    mounted() {
      try {
        scene = makeScene();
      } catch (err) {
        // 這台裝置或瀏覽器開不了 WebGL：給一個看得懂的說明和回去的路，不要留一片空白
        console.warn('無法建立 3D 畫面', err);
        scene = null;
        el.replaceChildren(h('div', { class: 'stage-error', role: 'alert' },
          icon('view'),
          h('h2', null, t('game.noWebgl')),
          h('p', null, t('game.noWebgl.body')),
          Button({ ico: 'back', label: t('top.back'), variant: 'primary', size: 'lg', onClick: () => ctx.back() }),
        ));
        return;
      }
      scene.setReducedMotion(store().settings.reduceMotion);
      begin();
      scene.start();
      if (window.__PIPE_TEST__) window.__game = { get session() { return session; }, get counting() { return cd.active; }, scene, doTap, doHint, doUndo };
    },
    onLang: () => session && refreshTexts(),
    onSettings() {
      scene?.setReducedMotion(store().settings.reduceMotion);
      scene?.setQuality(!store().settings.hiQuality || store().last.autoLow ? 'low' : 'high');
    },
    leave() {
      left = true;
      clearInterval(tick);
      clearTimeout(winTimer);
      session?.pause();
      persist();
      stopCountdown();
      document.removeEventListener('keydown', onKey);
      scene?.dispose();
      delete window.__game;
    },
  };
}
