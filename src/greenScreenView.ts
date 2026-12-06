import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { GreenScreenSession, ScreenChange } from "./greenScreenSession";
import type { AidKey, EditKey, EditResult, ScreenColor } from "./tn5250/screen";

/** Longest text accepted from the webview in one message: one key, or a pasted line. */
const MAX_TEXT = 256;
/** Longest script error message accepted from the webview. */
const MAX_ERROR_TEXT = 500;
/** The largest 5250 screen, 27 x 132. */
const MAX_ROWS = 27;
const MAX_COLUMNS = 132;

const COLORS: ScreenColor[] = ["green", "white", "red", "turquoise", "yellow", "pink", "blue"];
const STYLE_REVERSE = 8;
const STYLE_UNDERLINE = 16;
const STYLE_HIGH_INTENSITY = 32;
const STYLE_COLUMN_SEPARATOR = 64;

const EDIT_KEYS = new Set<string>(["fieldExit", "fieldPlus", "fieldMinus", "eraseEof", "reset", "tab", "backtab", "home"]);
const AID_KEYS = new Set<string>([
  "ENTER", "HELP", "PRINT", "CLEAR", "ROLL_UP", "ROLL_DOWN", "SYSREQ", "ATTN",
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
]);
const DIRECTIONS = new Set<string>(["left", "right", "up", "down"]);

type Direction = "left" | "right" | "up" | "down";

/** A message from the webview, after checking. */
type Input =
  | { type: "ready" }
  | { type: "type"; text: string }
  | { type: "key"; key: EditKey }
  | { type: "aid"; key: AidKey }
  | { type: "move"; row: number; column: number }
  | { type: "arrow"; direction: Direction }
  | { type: "error"; message: string };

/**
 * Shows a green screen session in an editor tab. The webview only draws the screen and reports
 * keys; every key goes to the session, and closing the tab ends it. Errors in its script go to
 * `onViewError`.
 *
 * With `watchOnly` (an AI agent's session), the tab opens without taking the focus, everything the
 * webview sends except `ready` and script errors is dropped here, whatever the page does, and
 * closing the tab leaves the session running.
 */
export function openGreenScreenView(
  session: GreenScreenSession,
  title: string,
  onViewError: (message: string) => void,
  options: { watchOnly?: boolean } = {}
): vscode.WebviewPanel {
  const watchOnly = options.watchOnly === true;
  const panel = vscode.window.createWebviewPanel(
    "ibmi-member-workspace.greenScreen",
    title,
    { viewColumn: watchOnly ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, preserveFocus: watchOnly },
    { enableScripts: true, localResourceRoots: [] }
  );
  panel.webview.html = html(randomBytes(16).toString("base64"), watchOnly);

  let pending = false;
  let alarm = false;
  let disposed = false;
  const post = (message: object) => {
    if (!disposed) {
      void panel.webview.postMessage(message);
    }
  };
  const render = () => {
    pending = false;
    post({ type: "screen", ...snapshot(session), alarm, watching: watchOnly });
    alarm = false;
  };
  const schedule = (change?: ScreenChange) => {
    alarm ||= change?.alarm === true;
    if (!pending) {
      pending = true;
      setImmediate(render);
    }
  };
  const offChange = session.onDidChange(schedule);
  const offEnd = session.onDidEnd(() => schedule());

  panel.webview.onDidReceiveMessage((raw: unknown) => {
    const input = parseInput(raw, session);
    if (!input) {
      return;
    }
    if (input.type === "ready") {
      render();
      return;
    }
    if (input.type === "error") {
      onViewError(input.message);
      return;
    }
    if (watchOnly) {
      return;
    }
    const result = run(session, input);
    if (!result.ok) {
      post({ type: "refused", reason: result.reason });
    }
  });
  panel.onDidDispose(() => {
    disposed = true;
    offChange();
    offEnd();
    if (!watchOnly) {
      session.end("The tab was closed.");
    }
  });
  return panel;
}

function run(session: GreenScreenSession, input: Exclude<Input, { type: "ready" | "error" }>): EditResult {
  switch (input.type) {
    case "type":
      return session.type(input.text);
    case "key":
      return session.key(input.key);
    case "aid":
      return session.aid(input.key);
    case "move":
      return session.moveCursor(input.row, input.column);
    case "arrow": {
      const { rows, columns, cursor } = session.screen;
      let { row, column } = cursor;
      switch (input.direction) {
        case "left":
          column--;
          if (column < 1) {
            column = columns;
            row = row > 1 ? row - 1 : rows;
          }
          break;
        case "right":
          column++;
          if (column > columns) {
            column = 1;
            row = row < rows ? row + 1 : 1;
          }
          break;
        case "up":
          row = row > 1 ? row - 1 : rows;
          break;
        case "down":
          row = row < rows ? row + 1 : 1;
          break;
      }
      return session.moveCursor(row, column);
    }
  }
}

/** Checks a message from the webview; anything unexpected is dropped. */
function parseInput(raw: unknown, session: GreenScreenSession): Input | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const message = raw as Record<string, unknown>;
  switch (message.type) {
    case "ready":
      return { type: "ready" };
    case "type":
      return typeof message.text === "string" && message.text.length > 0 && message.text.length <= MAX_TEXT
        ? { type: "type", text: message.text }
        : undefined;
    case "key":
      return typeof message.key === "string" && EDIT_KEYS.has(message.key) ? { type: "key", key: message.key as EditKey } : undefined;
    case "aid":
      return typeof message.key === "string" && AID_KEYS.has(message.key) ? { type: "aid", key: message.key as AidKey } : undefined;
    case "move": {
      const { row, column } = message;
      const { rows, columns } = session.screen;
      return inRange(row, Math.min(rows, MAX_ROWS)) && inRange(column, Math.min(columns, MAX_COLUMNS))
        ? { type: "move", row, column }
        : undefined;
    }
    case "arrow":
      return typeof message.direction === "string" && DIRECTIONS.has(message.direction)
        ? { type: "arrow", direction: message.direction as Direction }
        : undefined;
    case "error":
      return typeof message.message === "string"
        ? { type: "error", message: message.message.slice(0, MAX_ERROR_TEXT).replace(/\p{Cc}/gu, " ") }
        : undefined;
    default:
      return undefined;
  }
}

function inRange(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max;
}

/** What the webview draws: each row's text and a style number per position. */
function snapshot(session: GreenScreenSession): object {
  const screen = session.screen;
  const rows: string[] = [];
  const styles: number[][] = [];
  for (let row = 1; row <= screen.rows; row++) {
    let text = "";
    const rowStyles: number[] = [];
    for (let column = 1; column <= screen.columns; column++) {
      const cell = screen.cell(row, column);
      if (!cell) {
        text += " ";
        rowStyles.push(0);
        continue;
      }
      const { attribute } = cell;
      text += cell.char;
      rowStyles.push(
        Math.max(0, COLORS.indexOf(attribute.color)) |
        (attribute.reverse ? STYLE_REVERSE : 0) |
        (attribute.underline ? STYLE_UNDERLINE : 0) |
        (attribute.highIntensity ? STYLE_HIGH_INTENSITY : 0) |
        (attribute.columnSeparator ? STYLE_COLUMN_SEPARATOR : 0)
      );
    }
    rows.push(text);
    styles.push(rowStyles);
  }
  return {
    rows,
    styles,
    columns: screen.columns,
    cursor: screen.cursor,
    started: screen.revision > 0,
    locked: screen.keyboardLocked,
    messageWaiting: screen.messageWaiting,
    message: screen.message ?? "",
    ended: session.ended ?? "",
  };
}

function html(nonce: string, watchOnly: boolean): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">
  html, body { margin: 0; padding: 0; height: 100%; background: #000; overflow: hidden; }
  body { display: flex; flex-direction: column; font-family: var(--vscode-font-family, sans-serif); color: #ccc; }
  #keys { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px; background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border, #444); }
  #keys button { font: inherit; font-size: 12px; padding: 2px 8px; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); border: 1px solid transparent; border-radius: 2px; cursor: pointer; }
  #keys button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  #area { flex: 1; display: flex; align-items: flex-start; justify-content: center; padding: 8px; overflow: hidden; }
  #screen { font-family: var(--vscode-editor-font-family, monospace), monospace; font-size: 16px; white-space: pre; line-height: 1.25; cursor: text; user-select: none; }
  #screen.ended { opacity: 0.45; }
  #screen.alarm { outline: 2px solid #f44; }
  .row { display: block; height: 1.25em; }
  .row span { color: var(--fg); }
  .row .c0 { --fg: #3c3; }
  .row .c1 { --fg: #fff; }
  .row .c2 { --fg: #f44; }
  .row .c3 { --fg: #3cc; }
  .row .c4 { --fg: #ee4; }
  .row .c5 { --fg: #f6c; }
  .row .c6 { --fg: #79f; }
  .row .r { color: #000; background: var(--fg); }
  .row .u { text-decoration: underline; }
  .row .h { font-weight: bold; }
  .row .s { box-shadow: inset 1px 0 0 0 #555; }
  .row span.cursor { color: #000; background: #ddd; }
  #status { display: flex; gap: 16px; padding: 4px 8px; font-size: 12px; background: var(--vscode-statusBar-background, #222); color: var(--vscode-statusBar-foreground, #ddd); min-height: 18px; }
  #status .flag { font-weight: bold; }
  #status #note { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #status #position { font-family: var(--vscode-editor-font-family, monospace), monospace; }
  .hidden, #keys.hidden, #watching.hidden { display: none; }
  #watching { padding: 4px 8px; font-size: 12px; color: var(--vscode-editorWarning-foreground, #fc0); background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border, #444); }
</style>
</head>
<body>
<div id="watching" class="${watchOnly ? "" : "hidden"}" role="note">Watching an AI agent's green screen. Read-only: what you type here isn't sent. Close it from the status bar's AI green screen item.</div>
<div id="keys" role="toolbar" aria-label="5250 keys" class="${watchOnly ? "hidden" : ""}">
  <button data-key="fieldExit" title="Field Exit">Field Exit</button>
  <button data-key="fieldPlus" title="Field+">Field+</button>
  <button data-key="fieldMinus" title="Field-">Field-</button>
  <button data-key="eraseEof" title="Erase to the end of the field">Erase EOF</button>
  <button data-key="reset" title="Reset the keyboard after an error">Reset</button>
  <button data-aid="HELP">Help</button>
  <button data-aid="PRINT">Print</button>
  <button data-aid="CLEAR">Clear</button>
  <button data-aid="ATTN">Attn</button>
  <button data-aid="SYSREQ">SysReq</button>
</div>
<div id="area"><div id="screen" role="img" aria-label="5250 screen"></div></div>
<div id="status" role="status">
  <span id="locked" class="flag hidden">X Keyboard locked</span>
  <span id="waiting" class="flag hidden">Message waiting</span>
  <span id="note"></span>
  <span id="position"></span>
</div>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const screenEl = document.getElementById("screen");
  const lockedEl = document.getElementById("locked");
  const waitingEl = document.getElementById("waiting");
  const noteEl = document.getElementById("note");
  const positionEl = document.getElementById("position");
  const area = document.getElementById("area");
  const mac = navigator.platform.toUpperCase().startsWith("MAC");
  // Watching an agent's session: no keys are taken, so VS Code's own shortcuts keep working.
  const watching = ${watchOnly ? "true" : "false"};
  let state;
  let refusal = "";
  let refusalTimer;
  let fontSize = 16;

  function send(message) {
    vscode.postMessage(message);
  }

  function reportError(message) {
    send({ type: "error", message: String(message).slice(0, ${MAX_ERROR_TEXT}) });
  }

  window.addEventListener("error", function (e) {
    reportError(e.message || "script error");
  });

  window.addEventListener("unhandledrejection", function (e) {
    reportError(e.reason instanceof Error ? e.reason.message : String(e.reason));
  });

  function span(row, text, style, extra) {
    const el = document.createElement("span");
    const classes = ["c" + (style & 7)];
    if (style & 8) classes.push("r");
    if (style & 16) classes.push("u");
    if (style & 32) classes.push("h");
    if (style & 64) classes.push("s");
    if (extra) classes.push(extra);
    el.className = classes.join(" ");
    el.textContent = text;
    row.appendChild(el);
  }

  function draw() {
    const rows = [];
    state.rows.forEach(function (text, index) {
      const row = document.createElement("div");
      row.className = "row";
      const chars = Array.from(text);
      const styles = state.styles[index];
      const cursorColumn = state.cursor.row === index + 1 ? state.cursor.column - 1 : -1;
      let start = 0;
      for (let i = 1; i <= chars.length; i++) {
        const split = i === chars.length || styles[i] !== styles[start] || i === cursorColumn || start === cursorColumn || (styles[start] & 64) !== 0;
        if (split) {
          span(row, chars.slice(start, i).join(""), styles[start], start === cursorColumn ? "cursor" : "");
          start = i;
        }
      }
      rows.push(row);
    });
    screenEl.replaceChildren(...rows);
    screenEl.classList.toggle("ended", state.ended !== "");
    if (state.alarm) {
      screenEl.classList.add("alarm");
      setTimeout(function () { screenEl.classList.remove("alarm"); }, 300);
    }
    lockedEl.classList.toggle("hidden", !state.locked || state.ended !== "");
    waitingEl.classList.toggle("hidden", !state.messageWaiting);
    positionEl.textContent = String(state.cursor.row).padStart(2, "0") + "/" + String(state.cursor.column).padStart(3, "0");
    showNote();
    fit();
  }

  function showNote() {
    if (!state) {
      noteEl.textContent = "Connecting to the IBM i…";
    } else if (state.ended) {
      noteEl.textContent = "Session ended: " + state.ended + (watching ? "" : " Run Open Green Screen to start a new one.");
    } else if (refusal) {
      noteEl.textContent = refusal;
    } else if (state.message) {
      noteEl.textContent = state.message;
    } else {
      noteEl.textContent = state.started ? "" : "Connecting to the IBM i…";
    }
  }

  function fit() {
    const first = screenEl.firstElementChild;
    if (!first || !state) {
      return;
    }
    const width = first.getBoundingClientRect().width;
    const height = screenEl.getBoundingClientRect().height;
    if (width === 0 || height === 0) {
      return;
    }
    const availableWidth = area.clientWidth - 16;
    const availableHeight = area.clientHeight - 16;
    const next = Math.max(8, Math.min(32, fontSize * Math.min(availableWidth / width, availableHeight / height)));
    if (Math.abs(next - fontSize) >= 0.25) {
      fontSize = next;
      screenEl.style.fontSize = fontSize.toFixed(2) + "px";
    }
  }

  function keyAction(e) {
    if (e.isComposing || e.metaKey) {
      return undefined;
    }
    if (Array.from(e.key).length === 1) {
      // Ctrl+key and, outside macOS, Alt+key are shortcuts; Ctrl+Alt is AltGr on Windows.
      if ((e.ctrlKey && !e.altKey) || (e.altKey && !e.ctrlKey && !mac)) {
        return undefined;
      }
      return { type: "type", text: e.key };
    }
    if (e.ctrlKey || e.altKey) {
      return undefined;
    }
    switch (e.key) {
      case "Enter": return { type: "aid", key: "ENTER" };
      case "Tab": return { type: "key", key: e.shiftKey ? "backtab" : "tab" };
      case "ArrowLeft": case "Backspace": return { type: "arrow", direction: "left" };
      case "ArrowRight": return { type: "arrow", direction: "right" };
      case "ArrowUp": return { type: "arrow", direction: "up" };
      case "ArrowDown": return { type: "arrow", direction: "down" };
      case "Home": return { type: "key", key: "home" };
      case "PageUp": return { type: "aid", key: "ROLL_DOWN" };
      case "PageDown": return { type: "aid", key: "ROLL_UP" };
    }
    const f = /^F(\\d{1,2})$/.exec(e.key);
    if (f) {
      const n = Number(f[1]);
      if (n >= 1 && n <= 12) {
        return { type: "aid", key: "F" + (n + (e.shiftKey ? 12 : 0)) };
      }
      if (n <= 24) {
        return { type: "aid", key: "F" + n };
      }
    }
    return undefined;
  }

  // Keys handled here stop at the document, so VS Code never sees them (F1 would open the Command Palette).
  document.addEventListener("keydown", function (e) {
    if (watching) {
      return;
    }
    const action = keyAction(e);
    if (!action) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    send(action);
  });

  document.addEventListener("paste", function (e) {
    if (watching) {
      return;
    }
    const text = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
    const line = text.split(/\\r?\\n/)[0].slice(0, ${MAX_TEXT});
    e.preventDefault();
    if (line) {
      send({ type: "type", text: line });
    }
  });

  screenEl.addEventListener("mousedown", function (e) {
    if (watching) {
      return;
    }
    const row = e.target instanceof Element ? e.target.closest(".row") : null;
    if (!row || !state) {
      return;
    }
    const rect = row.getBoundingClientRect();
    const column = Math.floor((e.clientX - rect.left) / (rect.width / state.columns)) + 1;
    const index = Array.prototype.indexOf.call(screenEl.children, row) + 1;
    if (index >= 1 && column >= 1 && column <= state.columns) {
      send({ type: "move", row: index, column: column });
    }
  });

  document.querySelectorAll("#keys button").forEach(function (button) {
    button.tabIndex = -1;
    button.addEventListener("mousedown", function (e) { e.preventDefault(); });
    button.addEventListener("click", function () {
      if (button.dataset.key) {
        send({ type: "key", key: button.dataset.key });
      } else if (button.dataset.aid) {
        send({ type: "aid", key: button.dataset.aid });
      }
    });
  });

  window.addEventListener("resize", fit);

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (message.type === "screen") {
      state = message;
      draw();
    } else if (message.type === "refused") {
      refusal = String(message.reason);
      clearTimeout(refusalTimer);
      refusalTimer = setTimeout(function () { refusal = ""; showNote(); }, 4000);
      showNote();
    }
  });

  showNote();
  send({ type: "ready" });
})();
</script>
</body>
</html>`;
}
