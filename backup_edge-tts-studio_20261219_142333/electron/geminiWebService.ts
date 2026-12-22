import { BrowserWindow, clipboard } from 'electron';

let geminiWindow: BrowserWindow | null = null;
let initialResponseCount = 0;
let lastSeenText = '';
let stablePollTicks = 0;
let sendCount = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForGeminiEditor(win: BrowserWindow, maxTries = 24): Promise<void> {
  for (let i = 0; i < maxTries; i++) {
    if (win.isDestroyed()) break;
    const ready = await win.webContents
      .executeJavaScript(
        `Boolean(document.querySelector('rich-textarea div.ql-editor, div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea') || /accounts\\.google\\.com|signin/i.test(location.href))`
      )
      .catch(() => false);
    if (ready) break;
    await sleep(150);
  }
}

async function ensureGeminiWindow(): Promise<BrowserWindow> {
  if (geminiWindow && !geminiWindow.isDestroyed()) {
    if (geminiWindow.isMinimized()) geminiWindow.restore();
    geminiWindow.show();
    geminiWindow.focus();
    return geminiWindow;
  }

  sendCount = 0;
  geminiWindow = new BrowserWindow({
    width: 980,
    height: 780,
    minWidth: 720,
    minHeight: 560,
    title: 'Gemini AI Translator — BUNYIM STUDIO PRO',
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      partition: 'persist:gemini-web',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  geminiWindow.on('closed', () => {
    geminiWindow = null;
    sendCount = 0;
  });

  await geminiWindow.loadURL('https://gemini.google.com/app');
  await waitForGeminiEditor(geminiWindow, 24);
  return geminiWindow;
}

function isLoginUrl(url: string): boolean {
  return /accounts\.google\.com|ServiceLogin|signin/i.test(url);
}

export async function geminiWebSendPrompt(
  promptText: string,
  autoSend = true
): Promise<{ autoPasted: boolean; autoSent: boolean; needsLogin: boolean }> {
  clipboard.writeText(promptText);
  const win = await ensureGeminiWindow();
  const curUrl = win.webContents.getURL();
  if (isLoginUrl(curUrl)) {
    return { autoPasted: false, autoSent: false, needsLogin: true };
  }

  lastSeenText = '';
  stablePollTicks = 0;

  // Start a clean Gemini thread every 8 batches so thousands of lines never slow down the browser DOM
  if (sendCount > 0 && sendCount % 8 === 0) {
    await win.loadURL('https://gemini.google.com/app');
    await waitForGeminiEditor(win, 24);
    if (isLoginUrl(win.webContents.getURL())) {
      return { autoPasted: false, autoSent: false, needsLogin: true };
    }
  }
  sendCount += 1;

  // Record top-level response count cleanly before sending new prompt
  try {
    initialResponseCount = (await win.webContents.executeJavaScript(`
      (() => {
        const mr = document.querySelectorAll('model-response');
        if (mr.length > 0) return mr.length;
        const roleNodes = document.querySelectorAll('[data-message-author-role="model"]');
        if (roleNodes.length > 0) return roleNodes.length;
        return document.querySelectorAll('message-content.model-response-text').length;
      })()
    `)) as number;
  } catch {
    initialResponseCount = 0;
  }

  // Focus & clear Gemini editor safely without breaking Quill selection
  let focused = false;
  for (let attempt = 0; attempt < 10; attempt++) {
    focused = Boolean(
      await win.webContents
        .executeJavaScript(
          `(() => {
            const sels = [
              'rich-textarea div.ql-editor[contenteditable="true"]',
              'div.ql-editor[contenteditable="true"]',
              'div[contenteditable="true"][role="textbox"]',
              'div[contenteditable="true"]',
              'textarea'
            ];
            for (const sel of sels) {
              const el = document.querySelector(sel);
              if (el) {
                el.focus();
                if ('value' in el) {
                  el.value = '';
                } else {
                  document.execCommand('selectAll', false);
                  document.execCommand('delete', false);
                }
                return true;
              }
            }
            return false;
          })()`
        )
        .catch(() => false)
    );
    if (focused) break;
    await sleep(180);
  }

  if (!focused) {
    return { autoPasted: false, autoSent: false, needsLogin: false };
  }

  // Native Electron paste preserves full multi-line Unicode & Khmer cleanly (even 3000+ words)
  win.webContents.paste();
  await sleep(promptText.length > 4000 ? 280 : 160);

  // Verify text landed cleanly; fallback to insertText if needed
  const lenAfterPaste = (await win.webContents
    .executeJavaScript(
      `(() => {
        const el = document.querySelector('rich-textarea div.ql-editor, div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
        if (!el) return 0;
        return ('value' in el ? el.value : el.innerText || '').trim().length;
      })()`
    )
    .catch(() => 0)) as number;

  if (lenAfterPaste < 5) {
    const escaped = JSON.stringify(promptText);
    await win.webContents
      .executeJavaScript(
        `(() => {
          const el = document.querySelector('rich-textarea div.ql-editor, div[contenteditable="true"][role="textbox"], div[contenteditable="true"]');
          if (!el) return false;
          el.focus();
          document.execCommand('insertText', false, ${escaped});
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`
      )
      .catch(() => false);
    await sleep(300);
  }

  let autoSent = false;
  if (autoSend) {
    for (let sendTry = 0; sendTry < 6 && !autoSent; sendTry++) {
      await sleep(140);
      autoSent = Boolean(
        await win.webContents
          .executeJavaScript(
            `(() => {
              const btnSels = [
                'button.send-button',
                'div.send-button-container button',
                'button[aria-label*="Send"]',
                'button[aria-label*="Submit"]',
                'button[aria-label*="ផ្ញើ"]',
                'button[aria-label*="ដាក់ស្នើ"]',
                'button[mattooltip*="Send"]',
                'button:has(mat-icon[data-mat-icon-name="send"])',
                'button:has(mat-icon[fonticon="send"])'
              ];
              for (const sel of btnSels) {
                const buttons = Array.from(document.querySelectorAll(sel));
                for (const b of buttons) {
                  const disabledAttr = b.hasAttribute('disabled');
                  const ariaDisabled = b.getAttribute('aria-disabled');
                  if (!disabledAttr && ariaDisabled !== 'true') {
                    b.click();
                    return true;
                  }
                }
              }
              return false;
            })()`
          )
          .catch(() => false)
      );
    }

    // Fallback: press Enter inside Gemini's focused editor if button click missed
    if (!autoSent) {
      await win.webContents
        .executeJavaScript(
          `(() => {
            const el = document.querySelector('rich-textarea div.ql-editor, div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
            if (el) el.focus();
          })()`
        )
        .catch(() => undefined);
      await sleep(120);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await sleep(350);
      const remainingLen = (await win.webContents
        .executeJavaScript(
          `(() => {
            const el = document.querySelector('rich-textarea div.ql-editor, div[contenteditable="true"][role="textbox"], div[contenteditable="true"], textarea');
            if (!el) return 0;
            return ('value' in el ? el.value : el.innerText || '').trim().length;
          })()`
        )
        .catch(() => 0)) as number;
      autoSent = remainingLen < 10;
    }
  }

  return { autoPasted: true, autoSent, needsLogin: false };
}

export async function geminiWebPollReply(): Promise<{
  ready: boolean;
  streaming: boolean;
  text: string;
  needsLogin: boolean;
}> {
  if (!geminiWindow || geminiWindow.isDestroyed()) {
    return { ready: false, streaming: false, text: '', needsLogin: false };
  }

  const curUrl = geminiWindow.webContents.getURL();
  if (isLoginUrl(curUrl)) {
    return { ready: false, streaming: false, text: '', needsLogin: true };
  }

  const snap = (await geminiWindow.webContents
    .executeJavaScript(
      `(() => {
        let nodes = Array.from(document.querySelectorAll('model-response'));
        if (nodes.length === 0) {
          nodes = Array.from(document.querySelectorAll('[data-message-author-role="model"]'));
        }
        if (nodes.length === 0) {
          nodes = Array.from(document.querySelectorAll('message-content.model-response-text, .model-response-text'));
        }
        const count = nodes.length;
        const target = count > 0 ? nodes[count - 1] : null;
        const msgBody = target ? (target.querySelector('message-content, .model-response-text') || target) : null;
        const latest = msgBody ? (msgBody.innerText || '').trim() : '';
        const iconStop = Array.from(document.querySelectorAll('mat-icon')).some((ic) => /^stop/i.test((ic.textContent || '').trim()));
        const stopVisible = Boolean(
          iconStop ||
          document.querySelector('button[aria-label*="Stop"], button[aria-label*="Cancel"], button[aria-label*="បញ្ឈប់"], button[aria-label*="ផ្អាក"], button.stop-button, mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop"], .response-streaming')
        );
        return { count, latest, stopVisible };
      })()`
    )
    .catch(() => ({ count: 0, latest: '', stopVisible: false }))) as {
    count: number;
    latest: string;
    stopVisible: boolean;
  };

  if (snap.count <= initialResponseCount || !snap.latest) {
    return {
      ready: false,
      streaming: snap.stopVisible,
      text: '',
      needsLogin: false,
    };
  }

  if (snap.stopVisible) {
    lastSeenText = snap.latest;
    stablePollTicks = 0;
    return {
      ready: false,
      streaming: true,
      text: snap.latest.length > 700 ? snap.latest.slice(-700) : snap.latest,
      needsLogin: false,
    };
  }

  if (snap.latest === lastSeenText && snap.latest.length > 0) {
    stablePollTicks += 1;
  } else {
    lastSeenText = snap.latest;
    stablePollTicks = 0;
  }

  const hasBracketLines = /\[\d+\]/.test(snap.latest);
  const reqTicks = snap.latest.length > 3500 ? 3 : 2;
  const ready = stablePollTicks >= reqTicks && hasBracketLines;
  return {
    ready,
    streaming: !ready,
    text: ready ? snap.latest : snap.latest.length > 700 ? snap.latest.slice(-700) : snap.latest,
    needsLogin: false,
  };
}

export async function geminiWebClose(): Promise<void> {
  if (geminiWindow && !geminiWindow.isDestroyed()) {
    geminiWindow.close();
  }
  geminiWindow = null;
}
