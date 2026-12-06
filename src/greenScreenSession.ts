/**
 * A 5250 session over a byte stream: the stream's bytes go through the Telnet layer, the records
 * it yields into the screen model, and every answer, edit record and AID record goes back framed.
 * The stream is usually an SSH channel to the IBM i's Telnet server; nothing here knows that.
 * Kept free of the `vscode` module so it can be unit tested.
 *
 * What is sent to the IBM i (keystrokes, passwords) never leaves this class except as bytes written
 * to the stream: it is not logged, captured or passed to any listener. The trace and record summary
 * listeners learn only which AID key was pressed and how many fields were modified, never what the
 * fields hold or how long a record carrying them is.
 */

import { createHash } from "node:crypto";
import { AID, AID_NONE, buildQueryReply, type Command, COMMAND, HEADER_FLAG, hex, OPCODE, parseRecord, parseStream } from "./tn5250/dataStream";
import type { DeviceCodePage } from "./tn5250/ebcdic";
import { type AidKey, type EditKey, type EditResult, Screen, type ScreenCodec } from "./tn5250/screen";
import { TelnetConnection, TERMINAL_TYPE_24X80, TERMINAL_TYPE_27X132 } from "./tn5250/telnet";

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
  /** Receives a line for each Telnet negotiation step, the first screen, a screen size change and each problem in the data stream. */
  trace?: (line: string) => void;
  /** Receives one line per record received or sent: its opcode and commands, or which key and how many fields; never their contents. */
  onRecordSummary?: (line: string) => void;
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
  "rows" | "columns" | "revision" | "format" | "cursor" | "keyboardLocked" | "readPending" | "messageWaiting" | "message" | "errors" | "cell" | "fields" | "toText"
>;

export class GreenScreenSession {
  private readonly telnet: TelnetConnection;
  private readonly model: Screen;
  private readonly early: Buffer[] = [];
  private readonly changeListeners: Array<(change: ScreenChange) => void> = [];
  private readonly endListeners: Array<(reason: string) => void> = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private readonly startedAt = Date.now();
  /** The screen size once the first screen arrived, for noting a change. */
  private size: string | undefined;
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

  /** Returns a function that removes the listener. */
  onDidChange(listener: (change: ScreenChange) => void): () => void {
    return subscribe(this.changeListeners, listener);
  }

  /** Runs once, when the session ends for any reason. Returns a function that removes the listener. */
  onDidEnd(listener: (reason: string) => void): () => void {
    return subscribe(this.endListeners, listener);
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

  /** Replaces the whole value of input field `id`, as typing it and pressing Field Exit would. */
  setField(id: number, value: string): EditResult {
    return this.input(() => this.model.setField(id, value));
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
    for (const listener of [...this.endListeners]) {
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
    for (const note of out.notes) {
      this.options.trace?.(note);
    }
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
    const summary = this.options.onRecordSummary;
    const commands = summary || this.size === undefined ? parseStream(parsed.data).commands : [];
    summary?.(`host: ${nameOf(OPCODE, parsed.header.opcode) ?? `opcode 0x${hex(parsed.header.opcode)}`}: ${commands.map(commandName).join(", ") || "no commands"}`);
    const notesBefore = this.model.errorCount;
    const result = this.model.apply(record);
    this.traceScreen(commands);
    this.traceNotes(this.model.errorCount - notesBefore, result.error !== undefined);
    for (const response of result.responses) {
      const sent = parseRecord(response);
      if (!("error" in sent) && (sent.header.flags & HEADER_FLAG.ERR) !== 0) {
        this.options.trace?.(`sent negative response ${hex(sent.data.readUInt32BE(0), 8)}: ${result.error}`);
      }
      this.send(response);
    }
    return { alarm: result.alarm === true, ...(result.error ? { error: result.error } : {}) };
  }

  /** The first screen and its size, then any change of size. */
  private traceScreen(commands: Command[]): void {
    const size = `${this.model.rows} x ${this.model.columns}`;
    if (this.size === undefined) {
      if (commands.some((command) => command.kind === "writeToDisplay")) {
        this.size = size;
        this.options.trace?.(`first screen after ${Date.now() - this.startedAt} ms, ${size}`);
      }
    } else if (size !== this.size) {
      this.size = size;
      this.options.trace?.(`screen size changed to ${size}`);
    }
  }

  /** The screen's new notes, without the one for a rejected data stream, which is reported as a change error. */
  private traceNotes(added: number, rejected: boolean): void {
    const notes = this.model.errors;
    const fresh = notes.slice(Math.max(0, notes.length - added), rejected ? -1 : undefined);
    for (const note of fresh) {
      this.options.trace?.(`note: ${note}`);
    }
  }

  private send(record: Buffer): void {
    if (this.options.onRecordSummary && this.endReason === undefined) {
      this.options.onRecordSummary(`sent: ${this.describeSent(record)}`);
    }
    this.write(this.telnet.frame(record));
  }

  /** What a record built by the screen is, from its header and AID: never its field data or length. */
  private describeSent(record: Buffer): string {
    const parsed = parseRecord(record);
    if ("error" in parsed) {
      return "record";
    }
    const { header, data } = parsed;
    if ((header.flags & HEADER_FLAG.ERR) !== 0) {
      return `negative response ${hex(data.readUInt32BE(0), 8)}`;
    }
    if ((header.flags & HEADER_FLAG.SRQ) !== 0) {
      return "SYSREQ";
    }
    if ((header.flags & HEADER_FLAG.ATN) !== 0) {
      return "ATTN";
    }
    switch (header.opcode) {
      case OPCODE.CANCEL_INVITE:
        return "Cancel Invite";
      case OPCODE.SAVE_SCREEN:
        return "SAVE SCREEN reply";
      case OPCODE.PUT_GET: {
        const aid = data[2];
        if (aid === AID_NONE) {
          return "Read Immediate reply";
        }
        const fields = this.model.modifiedFieldsSent;
        return `AID ${nameOf(AID, aid) ?? `0x${hex(aid)}`}, ${fields} modified field${fields === 1 ? "" : "s"}`;
      }
      case OPCODE.NO_OP:
        return record.equals(buildQueryReply({ wide: this.options.wide }))
          ? `Query reply (${this.options.wide ? TERMINAL_TYPE_27X132 : TERMINAL_TYPE_24X80})`
          : "READ SCREEN reply";
      default:
        return `opcode 0x${hex(header.opcode)}`;
    }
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
    for (const listener of [...this.changeListeners]) {
      listener(change);
    }
  }
}

/** The name of `code` in a table such as OPCODE or AID. */
function nameOf(table: Record<string, number>, code: number): string | undefined {
  return Object.entries(table).find(([, value]) => value === code)?.[0];
}

/** A command's name as the manual gives it, such as "WRITE TO DISPLAY". */
function commandName(command: Command): string {
  let code: number;
  switch (command.kind) {
    case "clearUnit":
      code = COMMAND.CLEAR_UNIT;
      break;
    case "clearUnitAlternate":
      code = COMMAND.CLEAR_UNIT_ALTERNATE;
      break;
    case "clearFormatTable":
      code = COMMAND.CLEAR_FORMAT_TABLE;
      break;
    case "writeToDisplay":
      code = COMMAND.WRITE_TO_DISPLAY;
      break;
    case "writeErrorCode":
      code = command.window ? COMMAND.WRITE_ERROR_CODE_TO_WINDOW : COMMAND.WRITE_ERROR_CODE;
      break;
    case "read":
    case "readImmediate":
      code = command.command;
      break;
    case "readScreen":
      code = COMMAND.READ_SCREEN;
      break;
    case "saveScreen":
      code = COMMAND.SAVE_SCREEN;
      break;
    case "restoreScreen":
      code = COMMAND.RESTORE_SCREEN;
      break;
    case "roll":
      code = COMMAND.ROLL;
      break;
    case "query":
      return "WRITE STRUCTURED FIELD (QUERY)";
    case "unsupported":
      return `unsupported ${command.what}`;
  }
  return (nameOf(COMMAND, code) ?? `command 0x${hex(code)}`).replaceAll("_", " ");
}

/** Adds `listener` to `listeners`; the function returned removes it. */
function subscribe<T>(listeners: T[], listener: T): () => void {
  listeners.push(listener);
  return () => {
    const index = listeners.indexOf(listener);
    if (index >= 0) {
      listeners.splice(index, 1);
    }
  };
}

/** The SSH error behind a failure to open the connection, with ssh2's `reason` and `level` when it sets them. */
export function tunnelErrorDetail(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const { reason, level } = typeof error === "object" && error !== null ? (error as { reason?: unknown; level?: unknown }) : {};
  const parts = [text];
  if (reason !== undefined && reason !== "") {
    parts.push(`reason ${String(reason)}`);
  }
  if (level !== undefined && level !== "") {
    parts.push(`level ${String(level)}`);
  }
  return parts.join(", ");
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
