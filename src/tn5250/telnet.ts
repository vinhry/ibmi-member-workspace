/**
 * Telnet layer of a TN5250 client (RFC 854, 856, 885, 1091, 1572, 1205, 2877): bytes in, bytes out,
 * no sockets. It answers the IBM i's option negotiation, splits the stream into records ended by
 * IAC EOR and frames outgoing records. Each step of the negotiation is described in `notes`, for
 * the log. Kept free of the `vscode` module so it can be unit tested.
 */

import type { DeviceCodePage } from "./ebcdic";

/** 24 x 80 colour display (RFC 1205). */
export const TERMINAL_TYPE_24X80 = "IBM-3179-2";
/** 27 x 132 colour display (RFC 1205). */
export const TERMINAL_TYPE_27X132 = "IBM-3477-FC";

/** Largest record accepted from the host; a 5250 screen is a few KiB, so more means a broken stream. */
export const MAX_RECORD_BYTES = 64 * 1024;

/** Largest subnegotiation accepted; the ones we answer are a few bytes long. */
const MAX_SUBNEGOTIATION_BYTES = 1024;

const IAC = 255;
const DONT = 254;
const DO = 253;
const WONT = 252;
const WILL = 251;
const SB = 250;
const SE = 240;
const EOR = 239;

const OPT_BINARY = 0;
const OPT_TERMINAL_TYPE = 24;
const OPT_EOR = 25;
const OPT_NEW_ENVIRON = 39;

const VERBS: Record<number, string> = { [DO]: "DO", [DONT]: "DONT", [WILL]: "WILL", [WONT]: "WONT" };
const OPTION_NAMES: Record<number, string> = { [OPT_BINARY]: "BINARY", [OPT_TERMINAL_TYPE]: "TERMINAL-TYPE", [OPT_EOR]: "EOR", [OPT_NEW_ENVIRON]: "NEW-ENVIRON" };

/** Subnegotiation commands of TERMINAL-TYPE and NEW-ENVIRON. */
const IS = 0;
const SEND = 1;

/** NEW-ENVIRON item types (RFC 1572); a name or value containing one of them is escaped. */
const ENV_VAR = 0;
const ENV_VALUE = 1;
const ENV_ESC = 2;
const ENV_USERVAR = 3;

/** An IBM i object name: 1-10 characters, the first not a digit or underscore. */
const DEVICE_NAME = /^[A-Z$#@][A-Z0-9$#@_]{0,9}$/;

/** Keyboard type is 3 characters; code page and character set are up to 5 (RFC 2877 section 4). */
const KEYBOARD_TYPE = /^[A-Z0-9]{3}$/;
const CODE_PAGE_OR_CHARACTER_SET = /^[0-9]{1,5}$/;

export interface TelnetOptions {
  terminalType: string;
  /** Requested display device name, sent as the DEVNAME user variable (RFC 2877). */
  deviceName?: string;
  /** Keyboard type, code page and character set for the device, sent as KBDTYPE, CODEPAGE and CHARSET (RFC 2877). */
  codePage?: DeviceCodePage;
}

export interface TelnetOutput {
  /** Bytes to send back to the host, one buffer per reply. */
  replies: Buffer[];
  /** Complete records received, without the trailing IAC EOR. */
  records: Buffer[];
  /** Set when the stream is unusable; the connection should be closed. */
  error?: string;
  /** What the host asked for and what was answered, one line each; nothing from the records. */
  notes: string[];
}

type State = "data" | "iac" | "negotiate" | "sb" | "sbIac";

export class TelnetConnection {
  private readonly us = new Set<number>();
  private readonly them = new Set<number>();
  private state: State = "data";
  private negotiateCommand = 0;
  private readonly record = Buffer.allocUnsafe(MAX_RECORD_BYTES);
  private recordLength = 0;
  private readonly subnegotiation: number[] = [];
  private failure: string | undefined;

  constructor(private readonly options: TelnetOptions) {
    if (options.deviceName !== undefined && !DEVICE_NAME.test(options.deviceName)) {
      throw new Error(`Invalid device name "${options.deviceName}": use 1-10 characters A-Z, 0-9, $, #, @ or _, not starting with a digit or underscore.`);
    }
    const codePage = options.codePage;
    if (codePage && !(KEYBOARD_TYPE.test(codePage.keyboardType)
      && CODE_PAGE_OR_CHARACTER_SET.test(codePage.codePage) && CODE_PAGE_OR_CHARACTER_SET.test(codePage.characterSet))) {
      throw new Error("Invalid code page: the keyboard type is 3 letters or digits, the code page and character set 1-5 digits.");
    }
  }

  /** BINARY and EOR agreed in both directions. */
  get ready(): boolean {
    return [OPT_BINARY, OPT_EOR].every((option) => this.us.has(option) && this.them.has(option));
  }

  /** Feeds bytes from the host; a chunk may end anywhere, including inside a command. */
  receive(chunk: Buffer): TelnetOutput {
    const out: TelnetOutput = { replies: [], records: [], notes: [] };
    if (this.failure) {
      out.error = this.failure;
      return out;
    }
    for (const byte of chunk) {
      const error = this.step(byte, out);
      if (error) {
        this.failure = error;
        out.error = error;
        break;
      }
    }
    return out;
  }

  /** Wraps a record for sending: IAC bytes doubled, IAC EOR appended. */
  frame(record: Buffer): Buffer {
    const bytes: number[] = [];
    for (const byte of record) {
      bytes.push(byte);
      if (byte === IAC) {
        bytes.push(IAC);
      }
    }
    bytes.push(IAC, EOR);
    return Buffer.from(bytes);
  }

  private step(byte: number, out: TelnetOutput): string | undefined {
    switch (this.state) {
      case "data":
        if (byte === IAC) {
          this.state = "iac";
          return undefined;
        }
        return this.addToRecord(byte);
      case "iac":
        return this.command(byte, out);
      case "negotiate":
        this.state = "data";
        this.negotiate(this.negotiateCommand, byte, out);
        return undefined;
      case "sb":
        if (byte === IAC) {
          this.state = "sbIac";
          return undefined;
        }
        return this.addToSubnegotiation(byte);
      case "sbIac":
        if (byte === IAC) {
          this.state = "sb";
          return this.addToSubnegotiation(IAC);
        }
        if (byte === SE) {
          this.state = "data";
          this.answerSubnegotiation(out);
          return undefined;
        }
        // A malformed subnegotiation is dropped and the byte read as a command.
        this.subnegotiation.length = 0;
        return this.command(byte, out);
    }
  }

  /** The byte after IAC outside a subnegotiation. */
  private command(byte: number, out: TelnetOutput): string | undefined {
    this.state = "data";
    switch (byte) {
      case IAC:
        // A doubled IAC is the data byte 255.
        return this.addToRecord(IAC);
      case EOR:
        if (this.recordLength > 0) {
          out.records.push(Buffer.from(this.record.subarray(0, this.recordLength)));
          this.recordLength = 0;
        }
        return undefined;
      case WILL:
      case WONT:
      case DO:
      case DONT:
        this.negotiateCommand = byte;
        this.state = "negotiate";
        return undefined;
      case SB:
        this.subnegotiation.length = 0;
        this.state = "sb";
        return undefined;
      default:
        // NOP and the other commands carry nothing a 5250 session needs.
        return undefined;
    }
  }

  private addToRecord(byte: number): string | undefined {
    if (this.recordLength >= MAX_RECORD_BYTES) {
      return `The host sent a record longer than ${MAX_RECORD_BYTES} bytes.`;
    }
    this.record[this.recordLength++] = byte;
    return undefined;
  }

  private addToSubnegotiation(byte: number): string | undefined {
    if (this.subnegotiation.length >= MAX_SUBNEGOTIATION_BYTES) {
      return `The host sent a Telnet subnegotiation longer than ${MAX_SUBNEGOTIATION_BYTES} bytes.`;
    }
    this.subnegotiation.push(byte);
    return undefined;
  }

  /** Options we agree to perform ourselves. */
  private weAccept(option: number): boolean {
    return option === OPT_BINARY || option === OPT_EOR || option === OPT_TERMINAL_TYPE
      || (option === OPT_NEW_ENVIRON && this.environment().length > 0);
  }

  /** Options we agree to the host performing. */
  private theyMayDo(option: number): boolean {
    return option === OPT_BINARY || option === OPT_EOR || option === OPT_TERMINAL_TYPE;
  }

  private negotiate(command: number, option: number, out: TelnetOutput): void {
    const wasReady = this.ready;
    const answer = this.answer(command, option);
    if (answer !== undefined) {
      out.replies.push(Buffer.from([IAC, answer, option]));
    }
    out.notes.push(`telnet: IBM i ${VERBS[command]} ${optionName(option)}, ${answer === undefined ? "already in effect, not answered" : `answered ${VERBS[answer]}`}`);
    if (!wasReady && this.ready) {
      out.notes.push("telnet: negotiation complete, BINARY and EOR agreed both ways");
    }
  }

  /** A request for a state already in effect is not answered, so two sides cannot loop. */
  private answer(command: number, option: number): number | undefined {
    switch (command) {
      case DO:
        if (!this.weAccept(option)) {
          return WONT;
        }
        if (!this.us.has(option)) {
          this.us.add(option);
          return WILL;
        }
        return undefined;
      case DONT:
        return this.us.delete(option) ? WONT : undefined;
      case WILL:
        if (!this.theyMayDo(option)) {
          return DONT;
        }
        if (!this.them.has(option)) {
          this.them.add(option);
          return DO;
        }
        return undefined;
      case WONT:
        return this.them.delete(option) ? DONT : undefined;
    }
    return undefined;
  }

  /** The user variables we send, DEVNAME first. KBDTYPE goes with CODEPAGE and CHARSET, which the host ignores without it. */
  private environment(): Array<[string, string]> {
    const { deviceName, codePage } = this.options;
    const variables: Array<[string, string]> = [];
    if (deviceName !== undefined) {
      variables.push(["DEVNAME", deviceName]);
    }
    if (codePage) {
      variables.push(["KBDTYPE", codePage.keyboardType], ["CODEPAGE", codePage.codePage], ["CHARSET", codePage.characterSet]);
    }
    return variables;
  }

  private answerSubnegotiation(out: TelnetOutput): void {
    const [option, command, ...list] = this.subnegotiation;
    this.subnegotiation.length = 0;
    if (command !== SEND) {
      out.notes.push(`telnet: IBM i sent a ${optionName(option)} subnegotiation, ignored`);
      return;
    }
    if (!this.us.has(option)) {
      out.notes.push(`telnet: IBM i asked for ${optionName(option)} before it was agreed, not answered`);
      return;
    }
    if (option === OPT_TERMINAL_TYPE) {
      out.replies.push(Buffer.concat([
        Buffer.from([IAC, SB, OPT_TERMINAL_TYPE, IS]),
        Buffer.from(this.options.terminalType, "ascii"),
        Buffer.from([IAC, SE]),
      ]));
      out.notes.push(`telnet: IBM i asked for the terminal type, sent ${this.options.terminalType}`);
    } else if (option === OPT_NEW_ENVIRON) {
      // The host's list of wanted variables is only logged: these are the only ones we define.
      const parts = [bytes(IAC, SB, OPT_NEW_ENVIRON, IS)];
      for (const [name, value] of this.environment()) {
        parts.push(bytes(ENV_USERVAR), escapeEnvironment(name), bytes(ENV_VALUE), escapeEnvironment(value));
      }
      parts.push(bytes(IAC, SE));
      out.replies.push(Buffer.concat(parts));
      const sent = this.environment().map(([name, value]) => `${name}=${value}`).join(", ");
      out.notes.push(`telnet: IBM i asked for NEW-ENVIRON ${requestedVariables(list)}, sent USERVAR ${sent}`);
    }
  }
}

function bytes(...values: number[]): Buffer {
  return Buffer.from(values);
}

function optionName(option: number): string {
  return OPTION_NAMES[option] ?? `option ${option}`;
}

/** The variables a NEW-ENVIRON SEND asks for, such as "VAR USER, USERVAR"; a type without a name asks for all of that type. */
function requestedVariables(list: number[]): string {
  const items: Array<{ type: string; name: string }> = [];
  for (let i = 0; i < list.length; i++) {
    let byte = list[i];
    if (byte === ENV_VAR || byte === ENV_USERVAR) {
      items.push({ type: byte === ENV_VAR ? "VAR" : "USERVAR", name: "" });
      continue;
    }
    if (byte === ENV_ESC && i + 1 < list.length) {
      byte = list[++i];
    }
    if (items.length > 0) {
      items[items.length - 1].name += byte > 0x20 && byte < 0x7f ? String.fromCharCode(byte) : "?";
    }
  }
  return items.length === 0 ? "all variables" : items.map(({ type, name }) => (name ? `${type} ${name}` : type)).join(", ");
}

/** A NEW-ENVIRON name or value: bytes 0-3 get an ESC prefix and IAC is doubled (RFC 1572). */
export function escapeEnvironment(text: string): Buffer {
  const escaped: number[] = [];
  for (const byte of Buffer.from(text, "ascii")) {
    if (byte <= ENV_USERVAR) {
      escaped.push(ENV_ESC);
    } else if (byte === IAC) {
      escaped.push(IAC);
    }
    escaped.push(byte);
  }
  return Buffer.from(escaped);
}
