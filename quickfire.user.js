// ==UserScript==
// @name         快速发射 · 直播弹幕一键发射
// @namespace    https://github.com/Tsingyun/quickfire-danmaku
// @version      1.2.0
// @description  右侧快速发射面板：默认只展示少量常用词条，最多支持 100 个词条，其余折叠在「更多」中分页查看，点击空白自动收起，点击即刻发送。支持斗鱼 / 虎牙 / B站直播 / YouTube / Mildom。
// @author       Tsingyun
// @homepageURL  https://github.com/Tsingyun/quickfire-danmaku
// @supportURL   https://github.com/Tsingyun/quickfire-danmaku/issues
// @match        *://www.douyu.com/*
// @match        *://www.huya.com/*
// @match        *://live.bilibili.com/*
// @match        *://www.youtube.com/*
// @match        *://www.mildom.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// @license      GPL-2.0
// ==/UserScript==

/*
 * 快速发射（独立精简版）
 * 发送思路参考 Storyteller-AutoBarrageForDouyuTV（GPL-2.0）：
 * 向弹幕输入框写入内容 -> 派发 input 事件 -> 点击发送按钮（必要时回车兜底）。
 */
(function () {
    'use strict';

    const HOST_ID = 'qf-quickfire-host';
    if (document.getElementById(HOST_ID)) return;

    const WORDS_KEY = 'qf_words_v1';
    const UI_KEY = 'qf_ui_v1';
    const EXPAND_KEY = 'qf_expand_v1';
    const DEFAULT_WORDS = ['草', 'omg', 'oh no', '?', '哈哈', '我去'];
    const MAX_LEN = 30;
    const MAX_WORDS = 100;
    const MAX_EXPAND = 15;
    const DRAWER_PAGE_SIZE = 8;
    const DEFAULT_EXPAND = 5;
    const PANEL_W = 120;

    const hostname = location.hostname;
    let SITE = '';
    if (/(^|\.)douyu\.com$/.test(hostname)) SITE = 'douyu';
    else if (/(^|\.)huya\.com$/.test(hostname)) SITE = 'huya';
    else if (/(^|\.)bilibili\.com$/.test(hostname)) SITE = 'bilibili';
    else if (/(^|\.)youtube\.com$/.test(hostname)) SITE = 'youtube';
    else if (/(^|\.)mildom\.com$/.test(hostname)) SITE = 'mildom';
    if (!SITE) return;

    /* ------------------------- 页面元素定位 ------------------------- */

    function isVisible(el) {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

    function findByText(scope, re) {
        if (!scope) return null;
        const list = scope.querySelectorAll('button, [role="button"], .bl-button, div[class*="button"], div[class*="Button"], span[class*="button"]');
        for (const el of list) {
            if (isVisible(el) && re.test((el.textContent || '').trim())) return el;
        }
        return null;
    }

    function nearbyButton(input, re) {
        if (!input) return null;
        let node = input.parentElement;
        for (let i = 0; i < 5 && node; i++, node = node.parentElement) {
            const btn = findByText(node, re);
            if (btn && btn !== input) return btn;
        }
        return null;
    }

    function fallbackInput(doc) {
        doc = doc || document;
        const list = doc.querySelectorAll('textarea, [contenteditable="true"]');
        for (const el of list) {
            if (!isVisible(el)) continue;
            const hint = [
                el.getAttribute('placeholder'),
                el.getAttribute('data-placeholder'),
                el.getAttribute('aria-label'),
                String(el.className || '')
            ].join(' ');
            if (/弹幕|发送|说点|聊天|发言|发个|comment|message/i.test(hint)) return el;
        }
        return null;
    }

    function youtubeDoc() {
        const frame = document.getElementById('chatframe');
        try {
            if (frame && frame.contentWindow && frame.contentWindow.document) {
                return frame.contentWindow.document;
            }
        } catch (e) { /* 跨域时忽略 */ }
        return document;
    }

    function getTargets() {
        if (SITE === 'douyu') {
            const input = document.querySelector('textarea.ChatSend-txt') ||
                document.querySelector('.ChatSend-txt') ||
                fallbackInput();
            const button = document.querySelector('.ChatSend-button') || nearbyButton(input, /发送/);
            return { input, button };
        }
        if (SITE === 'huya') {
            const input = document.querySelector('#player-full-input-txt') || fallbackInput();
            const button = document.querySelector('#player-full-input-btn') || nearbyButton(input, /发送/);
            return { input, button };
        }
        if (SITE === 'bilibili') {
            const panel = document.getElementById('chat-control-panel-vm') || document;
            const input = panel.querySelector('textarea.chat-input') ||
                panel.querySelector('textarea') ||
                document.querySelector('.chat-input textarea') ||
                fallbackInput();
            // 新版 B 站发送键是无文字的 .send-btn-wrapper，旧版是 .bl-button--primary
            const button = panel.querySelector('.send-btn-wrapper') ||
                panel.querySelector('.bl-button--primary') ||
                nearbyButton(input, /发送/);
            return { input, button };
        }
        if (SITE === 'youtube') {
            const doc = youtubeDoc();
            const input = doc.querySelector('#input.yt-live-chat-text-input-field-renderer') ||
                doc.querySelector('yt-live-chat-text-input-field-renderer #input') ||
                fallbackInput(doc);
            const button = doc.querySelector('#send-button button');
            return { input, button };
        }
        if (SITE === 'mildom') {
            const input = document.querySelector('.chat-panel-input') || fallbackInput();
            const button = document.querySelector('.send-msg-btn') || nearbyButton(input, /发送/);
            return { input, button };
        }
        return { input: fallbackInput(), button: null };
    }

    /* ------------------------- 写入与发送 ------------------------- */

    function readValue(el) {
        if (!el) return '';
        return el.isContentEditable ? (el.textContent || '') : (el.value || '');
    }

    function emitInput(el, value) {
        el.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: value
        }));
    }

    function writeValue(el, value) {
        if (el.isContentEditable) {
            el.focus();
            el.textContent = value;
            emitInput(el, value);
            return;
        }

        // Mildom 是 React 受控输入框，直接走 onChange
        if (SITE === 'mildom') {
            const key = Object.keys(el).find(k =>
                k.indexOf('__reactInternalInstance$') === 0 || k.indexOf('__reactFiber$') === 0);
            const inst = key ? el[key] : null;
            const props = inst && (inst.memoizedProps || inst.pendingProps);
            if (props && typeof props.onChange === 'function') {
                props.onChange({ target: { value } });
                return;
            }
        }

        // 用原生 setter 写入，绕过 React 的 value 追踪
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, 'value');
        if (desc && desc.set) desc.set.call(el, value);
        else el.value = value;

        emitInput(el, value);
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function pressEnter(el) {
        if (!el) return;
        try {
            el.focus();
            for (const type of ['keydown', 'keypress', 'keyup']) {
                const ev = new KeyboardEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    key: 'Enter',
                    code: 'Enter',
                    keyCode: 13,
                    which: 13
                });
                try {
                    Object.defineProperty(ev, 'keyCode', { get: () => 13 });
                    Object.defineProperty(ev, 'which', { get: () => 13 });
                } catch (e) { /* 忽略 */ }
                el.dispatchEvent(ev);
            }
        } catch (e) { /* 忽略 */ }
    }

    function fire(word) {
        const target = getTargets();
        const input = target.input;
        if (!input) {
            setStatus('未找到弹幕输入框，请先打开聊天区', true);
            return;
        }

        const prev = readValue(input);
        try {
            writeValue(input, word);
        } catch (e) {
            setStatus('写入弹幕框失败', true);
            return;
        }

        setTimeout(() => {
            const btn = getTargets().button;
            if (btn && !btn.disabled) btn.click();
            else pressEnter(input);

            setStatus('已发送：' + word);

            // 发送后把用户原本的草稿放回去
            if (prev && prev !== word) {
                setTimeout(() => {
                    try {
                        const cur = readValue(input);
                        if (!cur || cur === word) writeValue(input, prev);
                    } catch (e) { /* 忽略 */ }
                }, 260);
            }
        }, 60);
    }

    /* ------------------------- 面板 UI ------------------------- */

    let words = loadWords();
    let expandCount = loadExpandCount();
    let open = false;
    let foldOpen = false;
    let drawerPage = 0;
    let statusTimer = null;

    function loadWords() {
        try {
            const arr = JSON.parse(localStorage.getItem(WORDS_KEY) || 'null');
            if (Array.isArray(arr)) {
                return arr.map(v => String(v).slice(0, MAX_LEN)).filter(Boolean).slice(0, MAX_WORDS);
            }
        } catch (e) { /* 忽略 */ }
        return DEFAULT_WORDS.slice();
    }

    function saveWords() {
        try {
            localStorage.setItem(WORDS_KEY, JSON.stringify(words));
        } catch (e) { /* 忽略 */ }
    }

    function loadExpandCount() {
        try {
            const n = parseInt(localStorage.getItem(EXPAND_KEY), 10);
            if (Number.isFinite(n)) return Math.min(MAX_EXPAND, Math.max(1, n));
        } catch (e) { /* 忽略 */ }
        return DEFAULT_EXPAND;
    }

    function saveExpandCount() {
        try {
            localStorage.setItem(EXPAND_KEY, String(expandCount));
        } catch (e) { /* 忽略 */ }
    }

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;z-index:2147483647;top:25%;right:0;';
    const root = host.attachShadow({ mode: 'open' });

    root.innerHTML = `
<style>
  :host {
    --qf-ink: #183246;
    --qf-ink-soft: #45657d;
    --qf-muted: #7f9aae;
    --qf-primary: #00aeea;
    --qf-primary-deep: #008fc9;
    --qf-primary-soft: #e8f8ff;
    --qf-line: rgba(0, 154, 214, .16);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  * { box-sizing: border-box; }
  button, input { font: inherit; margin: 0; padding: 0; outline: none; }
  button { -webkit-tap-highlight-color: transparent; }
  svg { display: block; }
  :focus-visible { outline: 2px solid rgba(0, 174, 236, .58); outline-offset: 2px; }

  /* 右侧悬浮标签 */
  .tab {
    width: 44px; padding: 12px 0 14px;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
    border: 0; border-radius: 16px 0 0 16px;
    background: linear-gradient(165deg, #3ad4ff 0%, #00a9e8 48%, #557dff 100%);
    color: #fff; cursor: pointer; user-select: none;
    box-shadow: -8px 10px 26px -8px rgba(0, 132, 210, .55), inset 0 1px 0 rgba(255,255,255,.35);
    transition: transform .2s cubic-bezier(.2,.8,.2,1), box-shadow .2s, filter .2s;
  }
  .tab:hover { transform: translateX(-4px); filter: brightness(1.04); box-shadow: -12px 14px 32px -8px rgba(0, 132, 210, .62), inset 0 1px 0 rgba(255,255,255,.4); }
  .tab:active { transform: translateX(-2px) scale(.98); }
  .tab .tab-icon {
    width: 24px; height: 24px; border-radius: 8px; display: grid; place-items: center;
    background: rgba(255,255,255,.2); box-shadow: inset 0 0 0 1px rgba(255,255,255,.28);
  }
  .tab .tab-icon svg { width: 14px; height: 14px; fill: #fff; }
  .tab .tabtext { writing-mode: vertical-rl; letter-spacing: 3px; padding-left: 3px; font-size: 12px; font-weight: 700; }

  /* 主面板 */
  .panel {
    width: 120px; overflow: hidden;
    background: linear-gradient(180deg, rgba(255,255,255,.97), rgba(246,252,255,.95));
    border: 1px solid rgba(255,255,255,.95); border-right: 0;
    border-radius: 18px 0 0 18px;
    box-shadow: 0 0 0 1px rgba(0, 148, 208, .12), 0 22px 48px -18px rgba(6, 78, 118, .42), 0 6px 16px rgba(0, 140, 200, .10);
    -webkit-backdrop-filter: blur(18px) saturate(1.35);
    backdrop-filter: blur(18px) saturate(1.35);
  }
  .panel.editing { width: 120px; }

  .head {
    display: flex; align-items: center; gap: 3px; height: 44px; padding: 0 4px 0 7px;
    background: linear-gradient(135deg, rgba(0,174,236,.10), rgba(96,124,255,.07) 58%, rgba(255,255,255,0) 100%);
    border-bottom: 1px solid var(--qf-line);
    cursor: move; user-select: none;
  }
  .grip { display: none; }
  .grip svg { width: 10px; height: 16px; fill: #a3c6db; }
  .brand {
    display: none;
    background: linear-gradient(150deg, #35d5ff, #00a6e5 55%, #5d7dff);
    box-shadow: 0 5px 12px -4px rgba(0, 156, 226, .65), inset 0 1px 0 rgba(255,255,255,.4);
  }
  .brand svg { width: 12px; height: 12px; fill: #fff; }
  .title {
    flex: 1; min-width: 0; font-size: 12px; font-weight: 700; letter-spacing: 0; color: var(--qf-ink);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .icon {
    flex: none; width: 22px; height: 22px; display: grid; place-items: center;
    border: 0; border-radius: 8px; background: transparent; color: #6f93aa; cursor: pointer;
    transition: background .16s, color .16s;
  }
  .icon svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .icon:hover { background: rgba(0, 174, 236, .1); color: var(--qf-primary-deep); }
  .icon.close:hover { background: rgba(240, 72, 88, .1); color: #e2495b; }

  .body {
    display: flex; flex-direction: column; gap: 6px;
    padding: 8px; max-height: 64vh; overflow-y: auto; overscroll-behavior: contain;
  }
  .body { scrollbar-width: thin; scrollbar-color: rgba(0, 174, 236, .3) transparent; }
  .body::-webkit-scrollbar { width: 5px; }
  .body::-webkit-scrollbar-thumb { background: rgba(0, 174, 236, .28); border-radius: 99px; }
  .body::-webkit-scrollbar-track { background: transparent; }

  .help {
    font-size: 11px; line-height: 1.7; color: var(--qf-ink-soft);
    padding: 9px 11px; border-radius: 11px;
    background: linear-gradient(135deg, #f0fbff, #f3f7ff);
    border: 1px solid #d8effa;
  }
  .help[hidden] { display: none; }

  #words { display: flex; flex-direction: column; gap: 6px; }

  /* 发射词条按钮 */
  .word {
    position: relative; flex: none; width: 100%; height: 36px;
    display: flex; align-items: center; gap: 5px;
    padding: 0 7px 0 9px; border: 1px solid rgba(0, 158, 218, .2); border-radius: 10px;
    background: linear-gradient(180deg, #ffffff, #f6fbff);
    color: var(--qf-ink); font-size: 12px; font-weight: 500; line-height: 1; text-align: left;
    cursor: pointer;
    box-shadow: 0 1px 2px rgba(20, 92, 128, .05), inset 0 1px 0 rgba(255,255,255,.85);
    transition: transform .16s cubic-bezier(.2,.8,.2,1), box-shadow .16s, border-color .16s, background .16s, color .16s;
  }
  .word-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .word-icon {
    flex: none; width: 13px; height: 13px; color: var(--qf-primary);
    fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round;
    opacity: .3; transform: translateX(-3px);
    transition: opacity .16s, transform .16s;
  }
  .word:hover {
    background: linear-gradient(180deg, #f1fcff, #e4f8ff);
    border-color: rgba(0, 174, 236, .52); color: var(--qf-primary-deep);
    transform: translateY(-1px);
    box-shadow: 0 8px 18px -8px rgba(0, 158, 224, .55), inset 0 1px 0 #fff;
  }
  .word:hover .word-icon { opacity: 1; transform: translateX(0); }
  .word:active { transform: translateY(0) scale(.985); box-shadow: 0 2px 6px -3px rgba(0, 158, 224, .45); }
  .word.is-empty {
    justify-content: center; padding: 0 6px; color: var(--qf-muted); font-size: 11px; font-weight: 500;
    border-style: dashed; background: rgba(245, 252, 255, .7); box-shadow: none;
  }

  /* 底部操作区 */
  .actions { display: flex; gap: 5px; }
  .more, .edit-btn {
    flex: 1; min-width: 0; height: 32px; padding: 0 6px;
    display: flex; align-items: center; justify-content: center; gap: 3px;
    border-radius: 9px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
    transition: background .16s, border-color .16s, color .16s, transform .16s, box-shadow .16s;
  }
  .more {
    border: 1px solid rgba(0, 174, 236, .24);
    background: rgba(0, 174, 236, .09); color: var(--qf-primary-deep);
  }
  .more[hidden] { display: none !important; }
  .more:hover { background: rgba(0, 174, 236, .15); border-color: rgba(0, 174, 236, .42); }
  .more:active { transform: scale(.98); }
  .more .chev { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; transition: transform .2s cubic-bezier(.2,.8,.2,1); }
  .more.is-open .chev { transform: rotate(180deg); }
  .edit-btn { border: 1px solid #d9edf8; background: #fff; color: #55788f; }
  .edit-btn svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .edit-btn:hover { color: var(--qf-primary-deep); border-color: #a9e3f8; background: #f3fcff; }
  .edit-btn:active { transform: scale(.98); }

  .status {
    min-height: 15px; font-size: 11px; color: var(--qf-muted); text-align: center;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .status.error { color: #e2495b; }

  /* 修改 / 排序编辑区 */
  .editor { display: flex; flex-direction: column; gap: 6px; }
  .erows {
    display: flex; flex-direction: column; gap: 6px;
    max-height: 38vh; overflow-y: auto; overscroll-behavior: contain;
    padding: 3px; margin: -3px;
    scrollbar-width: thin; scrollbar-color: rgba(0, 174, 236, .3) transparent;
  }
  .erows::-webkit-scrollbar { width: 5px; }
  .erows::-webkit-scrollbar-thumb { background: rgba(0, 174, 236, .3); border-radius: 99px; }
  .erows::-webkit-scrollbar-track { background: transparent; }
  .erow { display: flex; align-items: center; flex-wrap: wrap; gap: 3px; row-gap: 4px; margin: 0; }
  .erow input[type="text"] {
    flex: 1 0 100%; min-width: 0; height: 30px; padding: 0 8px;
    border: 1px solid #cfe9f6; border-radius: 8px; background: #fbfeff;
    color: var(--qf-ink); font-size: 12px;
    transition: border-color .16s, box-shadow .16s, background .16s;
  }
  .erow input[type="text"]:focus { border-color: var(--qf-primary); background: #fff; box-shadow: 0 0 0 3px rgba(0, 174, 236, .13); }
  .erow .move, .erow .del {
    flex: none; width: 24px; height: 24px; display: grid; place-items: center;
    border: 1px solid transparent; border-radius: 8px; background: #f2f9fd;
    color: #6c8ea5; font-size: 12px; font-weight: 700; line-height: 1; cursor: pointer;
    transition: background .16s, color .16s, border-color .16s, opacity .16s;
  }
  .erow input + .move { margin-left: auto; }
  .erow .move:hover:not(:disabled) { background: #e6f8ff; border-color: rgba(0, 174, 236, .35); color: var(--qf-primary-deep); }
  .erow .move:disabled { opacity: .32; cursor: default; }
  .erow .del { font-size: 14px; font-weight: 500; }
  .erow .del:hover { background: #fff0f2; color: #e2495b; border-color: #ffd3d9; }
  .add {
    display: flex; align-items: center; justify-content: center; gap: 4px;
    width: 100%; height: 30px; border: 1px dashed #9fdcf4; border-radius: 9px;
    background: rgba(239, 250, 255, .65); color: var(--qf-primary-deep);
    font-size: 11px; font-weight: 600; cursor: pointer; transition: background .16s, border-color .16s;
  }
  .add:hover { background: #e8f8ff; border-color: #6fd0f3; }
  .erow.foldrow {
    flex-direction: column; flex-wrap: nowrap; align-items: stretch; justify-content: flex-start;
    gap: 6px; margin-top: 1px; padding: 7px 8px;
    border: 1px solid #dbefF9; border-radius: 10px;
    background: linear-gradient(135deg, #f7fdff, #f2f9ff);
  }
  .foldlabel, .foldunit { flex: none; font-size: 11px; color: #6f8da3; white-space: nowrap; }
  .foldright { flex: none; width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .stepper { flex: 1; display: flex; align-items: center; justify-content: space-between; gap: 3px; }
  .stepper .step {
    width: 22px; height: 22px; display: grid; place-items: center;
    border: 1px solid #d5ecf8; border-radius: 7px; background: #fff;
    color: var(--qf-primary-deep); font-size: 14px; font-weight: 600; line-height: 1; cursor: pointer;
    transition: background .16s, border-color .16s, transform .16s;
  }
  .stepper .step:hover { background: #eafaff; border-color: #9fdcf4; }
  .stepper .step:active { transform: scale(.94); }
  .stepper input {
    width: 30px; height: 22px; text-align: center;
    border: 1px solid #d5ecf8; border-radius: 7px; background: #fff;
    color: var(--qf-ink); font-size: 12px; font-weight: 700;
    -moz-appearance: textfield; appearance: textfield;
  }
  .stepper input::-webkit-outer-spin-button, .stepper input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .editor .row { display: flex; gap: 5px; margin-top: 1px; }
  .editor .row button {
    flex: 1; height: 32px; border-radius: 9px; border: 1px solid transparent;
    font-size: 12px; font-weight: 600; cursor: pointer;
    transition: transform .16s, background .16s, border-color .16s, color .16s, box-shadow .16s, filter .16s;
  }
  .editor .row .save {
    background: linear-gradient(180deg, #22c6f7, #00a4e0); color: #fff;
    box-shadow: 0 8px 16px -8px rgba(0, 154, 224, .7), inset 0 1px 0 rgba(255,255,255,.3);
  }
  .editor .row .save:hover { filter: brightness(1.04); transform: translateY(-1px); }
  .editor .row .save:active { transform: translateY(0) scale(.985); }
  .editor .row .cancel { background: #fff; border-color: #d8ecf7; color: #56788f; }
  .editor .row .cancel:hover { background: #f4fcff; border-color: #a9e3f8; color: var(--qf-primary-deep); }

  /* 左侧展开的全部词条页 */
  .drawer {
    position: absolute; right: calc(100% + 8px); top: 0;
    width: 120px; max-height: min(64vh, 392px);
    display: flex; flex-direction: column; overflow: hidden;
    background: linear-gradient(180deg, rgba(255,255,255,.97), rgba(246,252,255,.95));
    border: 1px solid rgba(255,255,255,.95); border-radius: 14px;
    box-shadow: 0 0 0 1px rgba(0, 148, 208, .12), 0 22px 48px -18px rgba(6, 78, 118, .42), 0 6px 16px rgba(0, 140, 200, .10);
    -webkit-backdrop-filter: blur(18px) saturate(1.35);
    backdrop-filter: blur(18px) saturate(1.35);
    animation: qf-drawer-in .2s cubic-bezier(.2,.8,.2,1);
  }
  .drawer[hidden] { display: none !important; }
  @keyframes qf-drawer-in { from { opacity: 0; transform: translateX(10px) scale(.985); } to { opacity: 1; transform: none; } }
  .drawer-head {
    flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 9px 8px 7px; font-size: 11px; font-weight: 700; letter-spacing: .2px; color: #5c7d94;
  }
  .drawer-count {
    padding: 1px 6px; border-radius: 99px; font-size: 10px; font-weight: 700; letter-spacing: 0;
    color: var(--qf-primary-deep); background: #e6f8ff; border: 1px solid #c3ecfb;
  }
  .drawer-list {
    flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
    display: flex; flex-direction: column; gap: 5px; padding: 0 2px 8px 3px;
  }
  .drawer-list { scrollbar-width: thin; scrollbar-color: rgba(0, 174, 236, .34) transparent; }
  .drawer-list::-webkit-scrollbar { width: 4px; }
  .drawer-list::-webkit-scrollbar-thumb { background: rgba(0, 174, 236, .28); border-radius: 99px; }
  .drawer-list::-webkit-scrollbar-track { background: transparent; }
  .drawer .word {
    width: 100%; height: 34px; margin: 0; flex: none;
    padding: 0 5px; gap: 0; font-size: 11px;
  }
  .drawer .word-icon { display: none; }
  .drawer-pager {
    flex: none; display: flex; align-items: center; justify-content: space-between; gap: 4px;
    padding: 6px 6px 7px; border-top: 1px solid var(--qf-line);
  }
  .drawer-pager .pg {
    flex: none; width: 24px; height: 24px; display: grid; place-items: center;
    border: 1px solid #d5ecf8; border-radius: 7px; background: #fff;
    color: var(--qf-primary-deep); font-size: 15px; font-weight: 600; line-height: 1; cursor: pointer;
    transition: background .16s, border-color .16s, transform .16s;
  }
  .drawer-pager .pg:hover:not(:disabled) { background: #eafaff; border-color: #9fdcf4; }
  .drawer-pager .pg:active:not(:disabled) { transform: scale(.94); }
  .drawer-pager .pg:disabled { opacity: .3; cursor: default; }
  .drawer-pager .page-info {
    flex: 1; min-width: 0; text-align: center; font-size: 10px; font-weight: 600; color: #6f8da3; white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .tab, .word, .word-icon, .more, .edit-btn, .icon, .stepper .step, .editor .row button, .add { transition: none !important; }
    .drawer { animation: none !important; }
  }
</style>
<button class="tab" id="tab" type="button" title="展开快速发射" aria-label="展开快速发射">
  <span class="tab-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.2 2.2 4.4 13.6c-.3.4 0 .9.5.9h5.5l-1 7c-.1.6.7.9 1 .4l8.8-11.4c.3-.4 0-.9-.5-.9h-5.5l1-7c.1-.6-.7-.9-1-.4Z"/></svg></span>
  <span class="tabtext">快速发射</span>
</button>
<div class="panel" id="panel" style="display:none">
  <div class="head" id="head" title="按住拖动">
    <span class="grip" aria-hidden="true"><svg viewBox="0 0 10 16"><circle cx="2" cy="2" r="1.2"/><circle cx="8" cy="2" r="1.2"/><circle cx="2" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="2" cy="14" r="1.2"/><circle cx="8" cy="14" r="1.2"/></svg></span>
    <span class="brand" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M13.2 2.2 4.4 13.6c-.3.4 0 .9.5.9h5.5l-1 7c-.1.6.7.9 1 .4l8.8-11.4c.3-.4 0-.9-.5-.9h-5.5l1-7c.1-.6-.7-.9-1-.4Z"/></svg></span>
    <span class="title">快速发射</span>
    <button class="icon" id="helpBtn" type="button" title="使用说明" aria-label="使用说明">
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M6.2 6.3a1.9 1.9 0 1 1 3 .1c-.8.6-1.2 1-1.2 1.9"/><circle cx="8" cy="11.4" r=".65" fill="currentColor" stroke="none"/></svg>
    </button>
    <button class="icon close" id="closeBtn" type="button" title="收起" aria-label="收起">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2 4.2 11.8"/></svg>
    </button>
  </div>
  <div class="body">
    <div class="help" id="helpBox" hidden>点击词条即刻发送<br>「修改」可增删词条（最多 100 个）并调顺序<br>其余词条折叠在「更多」里翻页查看</div>
    <div id="words"></div>
    <div class="actions">
      <button class="more" id="moreBtn" type="button" hidden aria-expanded="false">
        <span id="moreLabel">更多</span>
        <svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6.2 8 10l4-3.8"/></svg>
      </button>
      <button class="edit-btn" id="editBtn" type="button">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.1 2.8a1.3 1.3 0 0 1 1.8 1.8L5.5 12 3 12.6l.6-2.5 7.5-7.3Z"/><path d="M9.8 4.1l1.8 1.8"/></svg>
        <span>修改</span>
      </button>
    </div>
    <div class="status" id="status"></div>
  </div>
</div>
<div class="drawer" id="drawer" hidden></div>`;

    const $ = id => root.getElementById(id);
    const tab = $('tab');
    const panel = $('panel');
    const head = $('head');
    const editBtn = $('editBtn');
    const wordsBox = $('words');
    const moreBtn = $('moreBtn');
    const moreLabel = $('moreLabel');
    const drawer = $('drawer');
    const statusEl = $('status');

    function setStatus(text, isError) {
        statusEl.textContent = text || '';
        statusEl.classList.toggle('error', !!isError);
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
            statusEl.textContent = '';
            statusEl.classList.remove('error');
        }, 2200);
    }

    function createWordButton(w) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'word';
        btn.title = w;

        const label = document.createElement('span');
        label.className = 'word-label';
        label.textContent = w;

        const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        icon.setAttribute('viewBox', '0 0 16 16');
        icon.setAttribute('aria-hidden', 'true');
        icon.classList.add('word-icon');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M3 8h9M8.5 4l4 4-4 4');
        icon.appendChild(path);

        btn.appendChild(label);
        btn.appendChild(icon);
        btn.addEventListener('click', () => fire(w));
        return btn;
    }

    function renderDrawer() {
        const rest = words.slice(expandCount);
        const totalPages = Math.max(1, Math.ceil(rest.length / DRAWER_PAGE_SIZE));
        if (!foldOpen || !rest.length) {
            drawer.hidden = true;
            drawer.innerHTML = '';
            drawerPage = 0;
            return;
        }
        drawerPage = Math.min(totalPages - 1, Math.max(0, drawerPage));
        drawer.hidden = false;
        drawer.innerHTML = '';

        const headEl = document.createElement('div');
        headEl.className = 'drawer-head';
        const titleEl = document.createElement('span');
        titleEl.textContent = '更多词条';
        const countEl = document.createElement('span');
        countEl.className = 'drawer-count';
        countEl.textContent = String(rest.length);
        headEl.appendChild(titleEl);
        headEl.appendChild(countEl);

        const listEl = document.createElement('div');
        listEl.className = 'drawer-list';
        rest.slice(drawerPage * DRAWER_PAGE_SIZE, (drawerPage + 1) * DRAWER_PAGE_SIZE)
            .forEach(w => listEl.appendChild(createWordButton(w)));

        const pager = document.createElement('div');
        pager.className = 'drawer-pager';
        const prev = document.createElement('button');
        prev.type = 'button';
        prev.className = 'pg';
        prev.title = '上一页';
        prev.setAttribute('aria-label', '上一页');
        prev.textContent = '‹';
        prev.disabled = drawerPage <= 0;
        prev.addEventListener('click', () => { drawerPage--; renderDrawer(); });
        const info = document.createElement('span');
        info.className = 'page-info';
        info.textContent = (drawerPage + 1) + ' / ' + totalPages;
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'pg';
        next.title = '下一页';
        next.setAttribute('aria-label', '下一页');
        next.textContent = '›';
        next.disabled = drawerPage >= totalPages - 1;
        next.addEventListener('click', () => { drawerPage++; renderDrawer(); });
        pager.appendChild(prev);
        pager.appendChild(info);
        pager.appendChild(next);

        drawer.appendChild(headEl);
        drawer.appendChild(listEl);
        drawer.appendChild(pager);
    }

    function syncMore() {
        const restCount = words.length - expandCount;
        if (restCount <= 0) foldOpen = false;
        moreBtn.hidden = restCount <= 0;
        moreBtn.classList.toggle('is-open', foldOpen);
        moreBtn.setAttribute('aria-expanded', foldOpen ? 'true' : 'false');
        moreLabel.textContent = foldOpen ? '收起' : '更多';
        renderDrawer();
    }

    function renderWords() {
        wordsBox.className = '';
        wordsBox.innerHTML = '';

        if (!words.length) {
            const hint = document.createElement('button');
            hint.type = 'button';
            hint.className = 'word is-empty';
            hint.textContent = '点「修改」添加词条';
            hint.addEventListener('click', () => {
                editBtn.style.display = 'none';
                moreBtn.hidden = true;
                foldOpen = false;
                renderDrawer();
                renderEditor();
            });
            wordsBox.appendChild(hint);
            syncMore();
            return;
        }

        words.slice(0, expandCount).forEach(w => {
            wordsBox.appendChild(createWordButton(w));
        });
        syncMore();
    }

    function renderEditor() {
        panel.classList.add('editing');
        wordsBox.className = 'editor';
        wordsBox.innerHTML = '';
        moreBtn.hidden = true;
        foldOpen = false;
        renderDrawer();

        const list = document.createElement('div');
        list.className = 'erows';
        wordsBox.appendChild(list);

        const rows = [];
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'add';
        addBtn.textContent = '+ 添加词条';

        const syncAddBtn = () => {
            addBtn.style.display = rows.length >= MAX_WORDS ? 'none' : 'flex';
        };

        const relabel = () => {
            rows.forEach((r, i) => { r.input.placeholder = '词条 ' + (i + 1); });
        };

        const syncMoves = () => {
            rows.forEach((r, i) => {
                r.up.disabled = i === 0;
                r.down.disabled = i === rows.length - 1;
            });
        };

        const moveRow = (entry, delta) => {
            const i = rows.indexOf(entry);
            const j = i + delta;
            if (i < 0 || j < 0 || j >= rows.length) return;
            rows.splice(i, 1);
            rows.splice(j, 0, entry);
            rows.forEach(r => list.appendChild(r.row));
            relabel();
            syncMoves();
            const focusBtn = delta < 0 ? entry.up : entry.down;
            if (!focusBtn.disabled) focusBtn.focus();
        };

        const addRow = value => {
            if (rows.length >= MAX_WORDS) {
                setStatus('最多 ' + MAX_WORDS + ' 个词条', true);
                return null;
            }
            const row = document.createElement('div');
            row.className = 'erow';
            const input = document.createElement('input');
            input.type = 'text';
            input.maxLength = MAX_LEN;
            input.value = value || '';
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'del';
            del.title = '删除该词条';
            del.textContent = '×';
            const up = document.createElement('button');
            up.type = 'button';
            up.className = 'move';
            up.title = '上移';
            up.textContent = '↑';
            const down = document.createElement('button');
            down.type = 'button';
            down.className = 'move';
            down.title = '下移';
            down.textContent = '↓';

            const entry = { row, input, up, down };
            up.addEventListener('click', () => moveRow(entry, -1));
            down.addEventListener('click', () => moveRow(entry, 1));
            del.addEventListener('click', () => {
                const i = rows.indexOf(entry);
                if (i >= 0) rows.splice(i, 1);
                row.remove();
                relabel();
                syncMoves();
                syncAddBtn();
            });

            row.appendChild(input);
            row.appendChild(up);
            row.appendChild(down);
            row.appendChild(del);
            list.appendChild(row);
            rows.push(entry);
            relabel();
            syncMoves();
            syncAddBtn();
            return input;
        };

        (words.length ? words : ['']).forEach(w => addRow(w));

        addBtn.addEventListener('click', () => {
            const input = addRow('');
            if (input) input.focus();
        });
        wordsBox.appendChild(addBtn);

        const foldRow = document.createElement('div');
        foldRow.className = 'erow foldrow';
        const foldLabel = document.createElement('span');
        foldLabel.className = 'foldlabel';
        foldLabel.textContent = '默认展开';

        const foldRight = document.createElement('div');
        foldRight.className = 'foldright';
        const stepper = document.createElement('div');
        stepper.className = 'stepper';
        const minusBtn = document.createElement('button');
        minusBtn.type = 'button';
        minusBtn.className = 'step';
        minusBtn.title = '减少';
        minusBtn.setAttribute('aria-label', '减少默认展开数量');
        minusBtn.textContent = '−';
        const foldInput = document.createElement('input');
        foldInput.type = 'number';
        foldInput.min = '1';
        foldInput.max = String(MAX_EXPAND);
        foldInput.step = '1';
        foldInput.value = String(expandCount);
        foldInput.title = '默认展开按钮数量（1-' + MAX_EXPAND + '）';
        const plusBtn = document.createElement('button');
        plusBtn.type = 'button';
        plusBtn.className = 'step';
        plusBtn.title = '增加';
        plusBtn.setAttribute('aria-label', '增加默认展开数量');
        plusBtn.textContent = '+';
        const readFold = () => {
            let n = parseInt(foldInput.value, 10);
            if (!Number.isFinite(n)) n = expandCount;
            return Math.min(MAX_EXPAND, Math.max(1, n));
        };
        minusBtn.addEventListener('click', () => {
            foldInput.value = String(Math.max(1, readFold() - 1));
        });
        plusBtn.addEventListener('click', () => {
            foldInput.value = String(Math.min(MAX_EXPAND, readFold() + 1));
        });
        foldInput.addEventListener('blur', () => {
            foldInput.value = String(readFold());
        });
        stepper.appendChild(minusBtn);
        stepper.appendChild(foldInput);
        stepper.appendChild(plusBtn);

        const foldUnit = document.createElement('span');
        foldUnit.className = 'foldunit';
        foldUnit.textContent = '个';
        foldRight.appendChild(stepper);
        foldRight.appendChild(foldUnit);
        foldRow.appendChild(foldLabel);
        foldRow.appendChild(foldRight);
        wordsBox.appendChild(foldRow);

        const row = document.createElement('div');
        row.className = 'row';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'save';
        saveBtn.textContent = '保存';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'cancel';
        cancelBtn.textContent = '取消';
        row.appendChild(saveBtn);
        row.appendChild(cancelBtn);
        wordsBox.appendChild(row);

        const finish = save => {
            if (save) {
                words = rows
                    .map(r => r.input.value.trim().slice(0, MAX_LEN))
                    .filter(Boolean)
                    .slice(0, MAX_WORDS);
                saveWords();
                const rawFold = parseInt(foldInput.value, 10);
                if (Number.isFinite(rawFold)) {
                    expandCount = Math.min(MAX_EXPAND, Math.max(1, rawFold));
                    saveExpandCount();
                }
                setStatus(words.length ? '已保存' : '词条已清空');
            }
            panel.classList.remove('editing');
            editBtn.style.display = '';
            renderWords();
        };

        saveBtn.addEventListener('click', () => finish(true));
        cancelBtn.addEventListener('click', () => finish(false));
        wordsBox.addEventListener('keydown', e => {
            if (e.key === 'Enter') {
                e.preventDefault();
                finish(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                finish(false);
            }
        });

        if (rows.length) rows[0].input.focus();
        else addBtn.focus();
    }

    function saveUI() {
        try {
            const rect = host.getBoundingClientRect();
            localStorage.setItem(UI_KEY, JSON.stringify({
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                open
            }));
        } catch (e) { /* 忽略 */ }
    }

    function setOpen(value, persist) {
        open = value;
        panel.style.display = value ? 'block' : 'none';
        tab.style.display = value ? 'none' : 'flex';
        if (!value) {
            foldOpen = false;
            if (wordsBox.classList.contains('editor')) renderDrawer();
            else syncMore();
            // 收起后贴住浏览器右边缘，不再悬浮在空中
            host.style.left = 'auto';
            host.style.right = '0px';
        }
        if (persist !== false) saveUI();
    }

    tab.addEventListener('click', () => setOpen(true));
    $('closeBtn').addEventListener('click', () => setOpen(false));
    moreBtn.addEventListener('click', () => {
        foldOpen = !foldOpen;
        syncMore();
    });

    // 点击页面其他空白区域时，自动收起展开页
    document.addEventListener('pointerdown', e => {
        if (!foldOpen) return;
        if (e.composedPath && e.composedPath().indexOf(host) !== -1) return;
        if (!e.composedPath && host.contains(e.target)) return;
        foldOpen = false;
        if (wordsBox.classList.contains('editor')) renderDrawer();
        else syncMore();
    }, true);
    $('helpBtn').addEventListener('click', () => {
        const box = $('helpBox');
        box.hidden = !box.hidden;
    });
    editBtn.addEventListener('click', () => {
        editBtn.style.display = 'none';
        renderEditor();
    });

    // 拖动面板
    head.addEventListener('mousedown', e => {
        if (e.target.closest('button')) return;
        e.preventDefault();

        const rect = host.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        const startLeft = rect.left;
        const startTop = rect.top;
        let moved = false;

        host.style.right = 'auto';
        host.style.left = startLeft + 'px';
        host.style.top = startTop + 'px';

        const onMove = ev => {
            moved = true;
            const left = Math.min(Math.max(0, startLeft + ev.clientX - startX), window.innerWidth - host.offsetWidth);
            const top = Math.min(Math.max(0, startTop + ev.clientY - startY), window.innerHeight - 40);
            host.style.left = left + 'px';
            host.style.top = top + 'px';
        };
        const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            if (moved) saveUI();
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    });

    // 避免面板内的按键/滚轮干扰直播页快捷键
    host.addEventListener('keydown', e => e.stopPropagation());
    host.addEventListener('wheel', e => e.stopPropagation(), { passive: true });
    host.addEventListener('mousedown', e => e.stopPropagation());
    host.addEventListener('click', e => e.stopPropagation());

    document.body.appendChild(host);
    renderWords();

    // 恢复上次位置与展开状态
    (function restoreUI() {
        let wantOpen = false;
        try {
            const state = JSON.parse(localStorage.getItem(UI_KEY) || 'null');
            if (state) {
                wantOpen = !!state.open;
                if (Number.isFinite(state.top)) {
                    host.style.top = Math.min(Math.max(0, state.top), Math.max(0, window.innerHeight - 40)) + 'px';
                }
                if (wantOpen && Number.isFinite(state.left)) {
                    host.style.right = 'auto';
                    host.style.left = Math.min(Math.max(0, state.left), Math.max(0, window.innerWidth - PANEL_W)) + 'px';
                }
            }
        } catch (e) { /* 忽略 */ }
        setOpen(wantOpen, false);
    })();
})();


