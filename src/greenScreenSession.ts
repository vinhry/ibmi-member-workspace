/**
 * A 5250 session over a byte stream: the stream's bytes go through the Telnet layer, the records
 * it yields into the screen model, and every answer, edit record and AID record goes back framed.
 * The stream is usually an SSH channel to the IBM i's Telnet server; nothing here knows that.
 * Kept free of the `vscode` module so it can be unit tested.
 *
 * What is sent to the IBM i (keystrokes, passwords) never leaves this class except as bytes written
 * to the stream: it is not logged, captured or passed to any listener.
 */

import { createHash } from "node:crypto";
import { parseRecord } from "./tn5250/dataStream";
import type { DeviceCodePage } from "./tn5250/ebcdic";
import { type AidKey, type EditKey, type EditResult, Screen, type ScreenCodec } from "./tn5250/screen";
import { TelnetConnection } from "./tn5250/telnet";

/** How long the IBM i has to send its first screen. */
export const CONNECT_TIMEOUT_MS = 30_000;

/** Records held while Telnet negotiation is still going on; the IBM i normally sends none. */
const MAX_EARLY_RECORDS = 16;

/** Sessions one user can have open on one system from one window: device name slots 01 to 99. */
export const MAX_DEVICE_SLOTS = 99;

/** SSH channel open failure codes (RFC 4254 section 5.1), which ssh2 puts in the error's `reason`. */
const SSH_OPEN_ADMINISTRATIVELY_PROHIBITED = 1;
const SSH_OPEN_CONNECT_FAILED = 2;

/** A byte stream to the IBM i's Telnet server. */
export interface SessionStream {
  write(data: Buffer): void;
  /** Closes the stream; no more data or events are expected after it. */
  end(): void;
  onData(listener: (chunk: Buffer) => void): void;
  onClose(listener: () => void): void;
  onError(listener: (error: Error) => void): void;
}

export interface GreenScreenOptions {
  codec: ScreenCodec;
  terminalType: string;
  /** Whether the display can switch to 27 x 132; goes with the 27 x 132 terminal type. */
  wide: boolean;
  deviceName: string;
  /** Asks the IBM i to create the device with this keyboard type, code page and character set. */
  codePage?: DeviceCodePage;
  connectTimeoutMs?: number;
  /** Receives each record the IBM i sends, for debugging. Never given anything sent to the IBM i. */
  onHostRecord?: (record: Buffer) => void;
}

export interface ScreenChange {
  revision: number;
  /** The IBM i asked for the alarm to sound. */
  alarm: boolean;
  /** A problem in what the IBM i sent that the session survived (it got a negative response). */
  error?: string;
}

/** The screen's readers; input goes through the session so its records are sent. */
export type ScreenView = Pick<
  Screen,
  "rows" | "columns" | "revision" | "cursor" | "keyboardLocked" | "readPending" | "messageWaiting" | "message" | "errors" | "cell" | "fields" | "toText"
>;

export class GreenScreenSession {
  private readonly telnet: TelnetConnection;
  private readonly model: Screen;
  private readonly early: Buffer[] = [];
  private readonly changeListeners: Array<(change: ScreenChange) => void> = [];
  private readonly endListeners: Array<(reason: string) => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private endReason: string | undefined;

  constructor(private readonly stream: SessionStream, private readonly options: GreenScreenOptions) {
    this.telnet = new TelnetConnection({ terminalType: options.terminalType, deviceName: options.deviceName, codePage: options.codePage });
    this.model = new Screen(options.codec, { wide: options.wide });
    const timeout = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    this.timer = setTimeout(() => this.fail(`The IBM i did not send a screen within ${Math.round(timeout / 1000)} seconds.`), timeout);
    stream.onData((chunk) => this.receive(chunk));
    stream.onClose(() => this.fail(this.started ? "The IBM i closed the session." : "The IBM i closed the connection before sending a screen."));
    stream.onError((error) => this.fail(`The connection failed: ${error.message}`));
  }

  get screen(): ScreenView {
    return this.model;
  }

  get deviceName(): string {
    return this.options.deviceName;
  }

  /** Why the session ended, or undefined while it runs. */
  get ended(): string | undefined {
    return this.endReason;
  }

  onDidChange(listener: (change: ScreenChange) => void): void {
    this.changeListeners.push(listener);
  }

  /** Runs once, when the session ends for any reason. */
  onDidEnd(listener: (reason: string) => void): void {
    this.endListeners.push(listener);
  }

  type(text: string): EditResult {
    return this.input(() => this.model.type(text));
  }

  moveCursor(row: number, column: number): EditResult {
    return this.input(() => this.model.moveCursor(row, column));
  }

  key(edit: EditKey): EditResult {
    return this.input(() => this.model.key(edit));
  }

  aid(key: AidKey): EditResult {
    return this.input(() => this.model.aid(key));
  }

  /** Ends the session and closes the stream. Later calls do nothing. */
  end(reason: string): void {
    if (this.endReason !== undefined) {
      return;
    }
    this.endReason = reason;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    try {
      this.stream.end();
    } catch {
      // Already closed.
    }
    for (const listener of this.endListeners) {
      listener(reason);
    }
  }

  /** Ends the session for a problem on the IBM i's side; before the first screen, the device name may be the cause. */
  private fail(reason: string): void {
    this.end(this.started
      ? reason
      : `${reason} The device name ${this.options.deviceName} may be in use from another VS Code window; if so, closing the green screen there frees it.`);
  }

  private input(edit: () => EditResult): EditResult {
    if (this.endReason !== undefined) {
      return { ok: false, reason: "The session has ended." };
    }
    const before = this.model.revision;
    const result = edit();
    if (result.ok && result.record) {
      this.send(result.record);
    }
    if (this.model.revision !== before) {
      this.changed({ revision: this.model.revision, alarm: false });
    }
    return result;
  }

  private receive(chunk: Buffer): void {
    if (this.endReason !== undefined) {
      return;
    }
    const out = this.telnet.receive(chunk);
    for (const reply of out.replies) {
      this.write(reply);
    }
    const before = this.model.revision;
    const results: Array<{ alarm: boolean; error?: string }> = [];
    for (const record of out.records) {
      if (this.telnet.ready) {
        results.push(...this.applyHeld(), this.apply(record));
      } else if (this.early.length < MAX_EARLY_RECORDS) {
        this.early.push(record);
      } else {
        this.fail("The IBM i sent screen data before the Telnet negotiation finished.");
      }
    }
    if (this.telnet.ready) {
      results.push(...this.applyHeld());
    }
    if (this.endReason !== undefined) {
      return;
    }
    const alarm = results.some((result) => result.alarm);
    const error = results.map((result) => result.error).filter((text) => text !== undefined).pop();
    if (this.model.revision !== before || alarm) {
      this.changed({ revision: this.model.revision, alarm, ...(error ? { error } : {}) });
    }
    if (out.error) {
      this.fail(`The Telnet stream from the IBM i can't be read: ${out.error}`);
    }
  }

  private applyHeld(): Array<{ alarm: boolean; error?: string }> {
    const held = this.early.splice(0);
    return held.map((record) => this.apply(record));
  }

  private apply(record: Buffer): { alarm: boolean; error?: string } {
    if (this.endReason !== undefined) {
      return { alarm: false };
    }
    this.options.onHostRecord?.(Buffer.from(record));
    const parsed = parseRecord(record);
    if ("error" in parsed) {
      this.fail(`The IBM i sent a record that can't be read: ${parsed.error}.`);
      return { alarm: false };
    }
    if (!this.started) {
      this.started = true;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
    }
    const result = this.model.apply(record);
    for (const response of result.responses) {
      this.send(response);
    }
    return { alarm: result.alarm === true, ...(result.error ? { error: result.error } : {}) };
  }

  private send(record: Buffer): void {
    this.write(this.telnet.frame(record));
  }

  private write(data: Buffer): void {
    if (this.endReason !== undefined) {
      return;
    }
    try {
      this.stream.write(data);
    } catch (err) {
      this.fail(`The connection failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private changed(change: ScreenChange): void {
    for (const listener of this.changeListeners) {
      listener(change);
    }
  }
}

/** The plain message for a failure to open the connection to the IBM i's Telnet server through SSH. */
export function tunnelFailureMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const reason = typeof error === "object" && error !== null ? (error as { reason?: unknown }).reason : undefined;
  if (reason === SSH_OPEN_ADMINISTRATIVELY_PROHIBITED || /administratively prohibited/i.test(text)) {
    return "SSH port forwarding is turned off on the IBM i (AllowTcpForwarding in its SSH server configuration), so the green screen can't reach its Telnet server. Ask your administrator to allow it.";
  }
  if (reason === SSH_OPEN_CONNECT_FAILED || /connection refused/i.test(text)) {
    return "The IBM i's Telnet server isn't running. Start it with STRTCPSVR SERVER(*TELNET), or ask your administrator.";
  }
  return `Could not open the green screen: ${text}`;
}

/**
 * The start of this user's device names on this system from this machine: IMW and 5 base-36
 * characters from a SHA-256 of the three, so the IBM i can reuse the virtual devices it created
 * for earlier sessions instead of creating new ones.
 */
export function deviceNamePrefix(machineId: string, user: string, system: string): string {
  const digest = createHash("sha256").update(JSON.stringify([machineId, user.toUpperCase(), system.toLowerCase()])).digest();
  return `IMW${(digest.readUIntBE(0, 6) % 36 ** 5).toString(36).toUpperCase().padStart(5, "0")}`;
}

/** The device name with the lowest slot (01-99) not in `inUse`, or undefined when every slot is taken. */
export function freeDeviceName(prefix: string, inUse: ReadonlySet<string>): string | undefined {
  for (let slot = 1; slot <= MAX_DEVICE_SLOTS; slot++) {
    const name = `${prefix}${String(slot).padStart(2, "0")}`;
    if (!inUse.has(name)) {
      return name;
    }
  }
  return undefined;
}
