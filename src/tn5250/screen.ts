/**
 * The model of a 5250 display: the regeneration buffer of EBCDIC bytes and attributes, the format
 * table of input fields, the cursor, the keyboard state and the error line. It applies the records
 * the IBM i sends, takes the user's edits and AID keys, and builds the records that answer them.
 * Kept free of the `vscode` module, and of any dependency, so it can be unit tested.
 *
 * Non-display fields (passwords) are masked in every reader: `toText`, `fields` and `cell` show
 * `*` for each position, whatever was typed. Their real contents leave this class only inside the
 * records sent to the IBM i.
 *
 * Behaviour follows the IBM 5494 Functions Reference, SC30-3533-04, chapters 15 and 16, and RFC 1205
 * (see dataStream.ts). Where the manual is silent, the choice is the one tn5250 makes; those places
 * say so.
 */

import {
  AID,
  AID_NONE,
  ATTRIBUTE_NORMAL,
  buildNegativeResponse,
  buildQueryReply,
  buildRecord,
  CC1,
  CC2,
  COMMAND,
  type Command,
  ESC,
  FFW,
  FFW_ADJUST,
  FFW_SHIFT,
  HEADER_FLAG,
  hex,
  isAttribute,
  isNonDisplay,
  NEGATIVE_RESPONSE,
  OPCODE,
  ORDER,
  type Order,
  parseRecord,
  parseStream,
  type StreamError,
} from "./dataStream";

/** Converts between screen bytes and characters; a CCSID 37 codec, for example. */
export interface ScreenCodec {
  decode(byte: number): string;
  encode(char: string): number | undefined;
}

export interface ScreenOptions {
  /** Whether the display can switch to 27 x 132 (terminal type IBM-3477-FC) as well as 24 x 80 (IBM-3179-2). */
  wide?: boolean;
}

export type AidKey = keyof typeof AID | "SYSREQ" | "ATTN";
export type EditKey = "tab" | "backtab" | "home" | "fieldExit" | "fieldPlus" | "fieldMinus" | "eraseEof" | "dup" | "reset";
export type FieldShift = "alphaShift" | "alphaOnly" | "numericShift" | "numericOnly" | "katakanaShift" | "digitsOnly" | "io" | "signedNumeric";
export type FieldAdjust = "none" | "rightZero" | "rightBlank" | "mandatoryFill";
export type ScreenColor = "green" | "white" | "red" | "turquoise" | "yellow" | "pink" | "blue";

/** How a position looks, from the attribute in effect there. */
export interface CellStyle {
  color: ScreenColor;
  reverse: boolean;
  underline: boolean;
  blink: boolean;
  columnSeparator: boolean;
  /** As a monochrome display would show it (attribute bit 6). */
  highIntensity: boolean;
  nonDisplay: boolean;
}

export interface ScreenCell {
  char: string;
  attribute: CellStyle;
  /** The id of the input field at this position. */
  field?: number;
}

export interface FieldInfo {
  /** 1-based position in the format table; stable until the IBM i clears the table (see `format`). */
  id: number;
  row: number;
  column: number;
  length: number;
  /** The text with nulls shown as blanks and trailing blanks dropped; `*` for every position of a non-display field. */
  value: string;
  modified: boolean;
  bypass: boolean;
  nonDisplay: boolean;
  shift: FieldShift;
  /** Only digits (and for numeric-only, `+ , . -` and blank) can be typed: numeric-only, digits-only or signed numeric. */
  numericOnly: boolean;
  adjust: FieldAdjust;
  mandatoryEnter: boolean;
  mandatoryFill: boolean;
  autoEnter: boolean;
  fieldExitRequired: boolean;
  monocase: boolean;
  dupEnable: boolean;
}

export type EditResult = { ok: true; record?: Buffer } | { ok: false; reason: string };

export interface ApplyResult {
  /** Records to send back to the IBM i, in order. */
  responses: Buffer[];
  /** Why processing stopped early; the model stays usable. */
  error?: string;
  /** The IBM i asked for the alarm to sound. */
  alarm?: boolean;
}

interface Field {
  /** Address of the first data position. */
  start: number;
  length: number;
  ffw: number;
  fcws: number[];
  attribute: number;
}

interface PendingRead {
  command: number;
  cc1: number;
  cc2: number;
}

/** The format table holds at most this many input fields (SC30-3533-04 SF order; RFC 1205 Query reply bytes 44-45). */
const MAX_FIELDS = 256;
/** Notes kept in `errors`, oldest dropped first. */
const MAX_NOTES = 100;

/** EBCDIC bytes the editing rules work with; the same in every single-byte EBCDIC code page. */
const EBCDIC_BLANK = 0x40;
const EBCDIC_ZERO = 0xf0;
const EBCDIC_MINUS = 0x60;
const EBCDIC_PLUS = 0x4e;
const EBCDIC_PERIOD = 0x4b;
const EBCDIC_COMMA = 0x6b;
/** The DUP character shown as an overstruck asterisk (SC30-3533-04 Table 15-7, "Dup enable"). */
const DUP = 0x1c;
/** Zone of a negative low-order digit (SC30-3533-04 Table 15-7, "Numeric only" and "Signed numeric"). */
const NEGATIVE_ZONE = 0xd0;

/** AIDs that send field data (SC30-3533-04 READ INPUT FIELDS and READ MDT FIELDS commands). */
const DATA_AIDS = new Set<number>([AID.ENTER, AID.ROLL_UP, AID.ROLL_DOWN, ...Array.from({ length: 24 }, (_, i) => AID[`F${i + 1}` as keyof typeof AID])]);
/** AIDs that check mandatory-enter and mandatory-fill fields first (SC30-3533-04 chapter 16, "Enter/Rec Adv Key" and "Command Function Keys"). */
const CHECKED_AIDS = new Set<number>([AID.ENTER, ...Array.from({ length: 24 }, (_, i) => AID[`F${i + 1}` as keyof typeof AID])]);

/** Colour, reverse, underline, blink and column separators for attributes X'20'-X'3F' on a colour display (SC30-3533-04 Table 15-10). */
const COLOR_ATTRIBUTES: [ScreenColor, string][] = [
  ["green", ""], ["green", "r"], ["white", ""], ["white", "r"], ["green", "u"], ["green", "ur"], ["white", "u"], ["green", "n"],
  ["red", ""], ["red", "r"], ["red", "b"], ["red", "rb"], ["red", "u"], ["red", "ur"], ["red", "ub"], ["green", "n"],
  ["turquoise", "c"], ["turquoise", "cr"], ["yellow", "c"], ["yellow", "cr"], ["turquoise", "u"], ["turquoise", "ur"], ["yellow", "u"], ["green", "n"],
  ["pink", ""], ["pink", "r"], ["blue", ""], ["blue", "r"], ["pink", "u"], ["pink", "ur"], ["blue", "u"], ["green", "n"],
];

/** The style of attribute `attribute` (X'20'-X'3F'). */
export function styleOf(attribute: number): CellStyle {
  const [color, flags] = COLOR_ATTRIBUTES[(attribute - ATTRIBUTE_NORMAL) & 0x1f];
  const nonDisplay = flags.includes("n");
  return {
    color,
    reverse: flags.includes("r"),
    underline: flags.includes("u"),
    blink: flags.includes("b"),
    columnSeparator: flags.includes("c"),
    highIntensity: !nonDisplay && (attribute & 0x02) !== 0,
    nonDisplay,
  };
}

export class Screen {
  private readonly codec: ScreenCodec;
  private readonly wide: boolean;
  private rowCount = 24;
  private columnCount = 80;
  private buffer = new Uint8Array(24 * 80);
  private table: Field[] = [];
  private header: Buffer | undefined;
  private cursorAddress = 0;
  /** The insert cursor (home) address from the last IC order. */
  private home: number | undefined;
  private locked = true;
  /** Set by WRITE ERROR CODE until Reset: the error line's row and what it held before. */
  private errorState: { row: number; saved: Uint8Array } | undefined;
  private pendingRead: PendingRead | undefined;
  /** An AID pressed while no read was pending, sent when the next one arrives. */
  private pendingAid: { aid: number; cursor: number } | undefined;
  /** A field exit required field was filled: only a field exit key may follow. */
  private exitRequired = false;
  private messageLight = false;
  private formatNumber = 1;
  private revisionNumber = 0;
  private notes: string[] = [];
  private notesAdded = 0;
  private modifiedSent = 0;
  private styleCache: { revision: number; attributes: Uint8Array } | undefined;

  constructor(codec: ScreenCodec, options: ScreenOptions = {}) {
    this.codec = codec;
    this.wide = options.wide ?? false;
  }

  get rows(): number {
    return this.rowCount;
  }
  get columns(): number {
    return this.columnCount;
  }
  /** Increases on every change, from the IBM i or a local edit. */
  get revision(): number {
    return this.revisionNumber;
  }
  /** Increases whenever the IBM i clears the format table, which renumbers the fields. */
  get format(): number {
    return this.formatNumber;
  }
  get cursor(): { row: number; column: number } {
    return this.position(this.cursorAddress);
  }
  /** True while input is inhibited: locked by the IBM i, or in error state until Reset. */
  get keyboardLocked(): boolean {
    return this.locked || this.errorState !== undefined;
  }
  /** Whether the IBM i is waiting for an AID key. */
  get readPending(): boolean {
    return this.pendingRead !== undefined;
  }
  get messageWaiting(): boolean {
    return this.messageLight;
  }
  /** The error line written by WRITE ERROR CODE, while the keyboard is in error state. */
  get message(): string | undefined {
    return this.errorState ? this.rowText(this.errorState.row) : undefined;
  }
  /** Unsupported and malformed things met in the data stream, oldest first. */
  get errors(): readonly string[] {
    return [...this.notes];
  }
  /** How many notes were ever added to `errors`, including those since dropped. */
  get errorCount(): number {
    return this.notesAdded;
  }
  /** How many modified fields the last answer to a read carried; 0 when its AID sends no field data. */
  get modifiedFieldsSent(): number {
    return this.modifiedSent;
  }

  /** Applies one unframed record from the IBM i. Never throws: problems come back in `error` and `errors`. */
  apply(record: Buffer): ApplyResult {
    const parsed = parseRecord(record);
    if ("error" in parsed) {
      const error = `malformed record: ${parsed.error}`;
      this.note(error);
      return { responses: [], error };
    }
    const { header, data } = parsed;
    const out = { responses: [] as Buffer[], alarm: false };
    let error: string | undefined;
    switch (header.opcode) {
      case OPCODE.CANCEL_INVITE:
        // Answered with a Cancel Invite; no input until invited again (RFC 1205 section 4.2).
        this.pendingRead = undefined;
        out.responses.push(buildRecord(OPCODE.CANCEL_INVITE));
        break;
      case OPCODE.MESSAGE_LIGHT_ON:
        this.messageLight = true;
        break;
      case OPCODE.MESSAGE_LIGHT_OFF:
        this.messageLight = false;
        break;
      case OPCODE.NO_OP:
      case OPCODE.INVITE:
      case OPCODE.OUTPUT_ONLY:
      case OPCODE.PUT_GET:
      case OPCODE.SAVE_SCREEN:
      case OPCODE.RESTORE_SCREEN:
      case OPCODE.READ_IMMEDIATE:
      case OPCODE.READ_SCREEN:
        break;
      default:
        error = `unknown opcode 0x${hex(header.opcode)}`;
    }
    if (!error && data.length > 0) {
      error = this.process(data, out);
    }
    this.revisionNumber++;
    if (error) {
      this.note(error);
    }
    return { responses: out.responses, ...(error ? { error } : {}), ...(out.alarm ? { alarm: true } : {}) };
  }

  /** Input fields in screen order. Non-display values are masked. */
  fields(): FieldInfo[] {
    return this.table.map((field, index) => {
      const { row, column } = this.position(field.start);
      const hidden = this.hidden(field);
      const shift = shiftName(field.ffw);
      const adjust = adjustName(field.ffw);
      return {
        id: index + 1,
        row,
        column,
        length: field.length,
        value: hidden ? "*".repeat(field.length) : this.text(field.start, field.start + field.length).trimEnd(),
        modified: (field.ffw & FFW.MDT) !== 0,
        bypass: (field.ffw & FFW.BYPASS) !== 0,
        nonDisplay: hidden,
        shift,
        numericOnly: shift === "numericOnly" || shift === "digitsOnly" || shift === "signedNumeric",
        adjust,
        mandatoryEnter: (field.ffw & FFW.MANDATORY_ENTER) !== 0,
        mandatoryFill: adjust === "mandatoryFill",
        autoEnter: (field.ffw & FFW.AUTO_ENTER) !== 0,
        fieldExitRequired: (field.ffw & FFW.FIELD_EXIT_REQUIRED) !== 0,
        monocase: (field.ffw & FFW.MONOCASE) !== 0,
        dupEnable: (field.ffw & FFW.DUP_ENABLE) !== 0,
      };
    });
  }

  /** The screen as rows of text, each prefixed with its 2-digit row number and a blank. Attributes show as blanks. */
  toText(): string {
    const lines: string[] = [];
    for (let row = 1; row <= this.rowCount; row++) {
      lines.push(`${String(row).padStart(2, "0")} ${this.rowText(row)}`.trimEnd());
    }
    return lines.join("\n");
  }

  /** One position, for drawing; undefined outside the screen. */
  cell(row: number, column: number): ScreenCell | undefined {
    const address = this.addressOf(row, column);
    if (address === undefined) {
      return undefined;
    }
    const attributes = this.attributes();
    const byte = this.buffer[address];
    const field = this.fieldIndexAt(address);
    return {
      char: this.charAt(address, attributes),
      attribute: styleOf(isAttribute(byte) ? ATTRIBUTE_NORMAL : attributes[address]),
      ...(field >= 0 ? { field: field + 1 } : {}),
    };
  }

  /** Replaces the whole value of input field `id`, as typing it and pressing Field Exit would. */
  setField(id: number, value: string): EditResult {
    const blocked = this.blocked();
    if (blocked) {
      return blocked;
    }
    const field = this.table[id - 1];
    if (!field || !Number.isInteger(id)) {
      return { ok: false, reason: `There is no input field ${id} on this screen.` };
    }
    const refused = this.refuseInput(field, id);
    if (refused) {
      return refused;
    }
    const signed = shiftOf(field) === FFW_SHIFT.SIGNED_NUMERIC;
    let chars = [...value];
    let negative = false;
    if (signed && chars.length > 0 && (chars[0] === "-" || chars[chars.length - 1] === "-")) {
      negative = true;
      chars = chars[0] === "-" ? chars.slice(1) : chars.slice(0, -1);
    }
    const capacity = dataEnd(field) - field.start;
    if (chars.length > capacity) {
      return { ok: false, reason: `Field ${id} holds ${capacity} characters; the value has ${chars.length}.` };
    }
    const bytes: number[] = [];
    for (let i = 0; i < chars.length; i++) {
      const byte = this.encodeFor(field, chars[i]);
      if (typeof byte === "string") {
        return { ok: false, reason: `Field ${id}, character ${i + 1}: ${byte}` };
      }
      bytes.push(byte);
    }
    const adjust = field.ffw & FFW.ADJUST_MASK;
    if (adjust === FFW_ADJUST.MANDATORY_FILL && bytes.length > 0 && bytes.length < capacity) {
      return { ok: false, reason: `Field ${id} is mandatory fill: give all ${capacity} characters or none.` };
    }
    const region = new Uint8Array(capacity);
    const fill = fillByte(field);
    if (fill !== undefined) {
      region.fill(fill, 0, capacity - bytes.length);
      region.set(bytes, capacity - bytes.length);
    } else {
      region.set(bytes);
    }
    this.buffer.set(region, field.start);
    if (signed) {
      this.buffer[field.start + field.length - 1] = negative ? EBCDIC_MINUS : EBCDIC_BLANK;
    }
    field.ffw |= FFW.MDT;
    this.exitRequired = false;
    this.revisionNumber++;
    return { ok: true };
  }

  /**
   * Types `text` at the cursor, moving on to the next input field when one fills up. All or
   * nothing: if any character is refused, the screen is left as it was. If a field with auto enter
   * fills up, Enter is pressed and its record returned; the rest of `text` is dropped.
   */
  type(text: string): EditResult {
    const blocked = this.blocked();
    if (blocked) {
      return blocked;
    }
    const snapshot = this.snapshot();
    for (const char of text) {
      const index = this.fieldIndexAt(this.cursorAddress);
      const field = this.table[index];
      const where = this.position(this.cursorAddress);
      if (!field || (field.ffw & FFW.BYPASS) !== 0) {
        this.restore(snapshot);
        return { ok: false, reason: `Row ${where.row}, column ${where.column} is not in an input field.` };
      }
      const refused = this.refuseInput(field, index + 1);
      if (refused) {
        this.restore(snapshot);
        return refused;
      }
      if (this.exitRequired) {
        this.restore(snapshot);
        return { ok: false, reason: `Field ${index + 1} is full and needs Field Exit before typing goes on.` };
      }
      const end = dataEnd(field);
      if (this.cursorAddress >= end) {
        this.restore(snapshot);
        return { ok: false, reason: `The sign position of field ${index + 1} cannot be typed in; use Field+ or Field-.` };
      }
      const byte = this.encodeFor(field, char);
      if (typeof byte === "string") {
        this.restore(snapshot);
        return { ok: false, reason: `Field ${index + 1}: ${byte}` };
      }
      this.buffer[this.cursorAddress++] = byte;
      field.ffw |= FFW.MDT;
      if (this.cursorAddress === end) {
        if ((field.ffw & FFW.AUTO_ENTER) !== 0) {
          this.revisionNumber++;
          return this.aid("ENTER");
        }
        if ((field.ffw & FFW.FIELD_EXIT_REQUIRED) !== 0) {
          this.cursorAddress = end - 1;
          this.exitRequired = true;
        } else {
          this.cursorAddress = this.nextInputStart(field.start) ?? end - 1;
        }
      }
    }
    this.revisionNumber++;
    return { ok: true };
  }

  /** Moves the cursor, as the arrow keys or a mouse click would. */
  moveCursor(row: number, column: number): EditResult {
    const blocked = this.blocked();
    if (blocked) {
      return blocked;
    }
    const address = this.addressOf(row, column);
    if (address === undefined) {
      return { ok: false, reason: `Row ${row}, column ${column} is outside the ${this.rowCount} x ${this.columnCount} screen.` };
    }
    this.cursorAddress = address;
    this.exitRequired = false;
    this.revisionNumber++;
    return { ok: true };
  }

  /** A local editing key. Field exit keys can press Enter in an auto enter field, returning its record. */
  key(edit: EditKey): EditResult {
    if (edit === "reset") {
      if (this.errorState) {
        this.restoreErrorLine();
        this.revisionNumber++;
      }
      return { ok: true };
    }
    const blocked = this.blocked();
    if (blocked) {
      return blocked;
    }
    if (edit === "fieldExit" || edit === "fieldPlus" || edit === "fieldMinus") {
      return this.exitField(edit);
    }
    switch (edit) {
      case "home":
        this.cursorAddress = this.homeAddress();
        break;
      case "tab": {
        const next = this.nextInputStart(this.cursorAddress);
        if (next === undefined) {
          return { ok: false, reason: "There are no input fields on this screen." };
        }
        this.cursorAddress = next;
        break;
      }
      case "backtab": {
        const field = this.table[this.fieldIndexAt(this.cursorAddress)];
        const previous = field && (field.ffw & FFW.BYPASS) === 0 && this.cursorAddress > field.start ? field.start : this.previousInputStart(this.cursorAddress);
        if (previous === undefined) {
          return { ok: false, reason: "There are no input fields on this screen." };
        }
        this.cursorAddress = previous;
        break;
      }
      case "eraseEof":
      case "dup": {
        const index = this.fieldIndexAt(this.cursorAddress);
        const field = this.table[index];
        if (!field || (field.ffw & FFW.BYPASS) !== 0) {
          return { ok: false, reason: "The cursor is not in an input field." };
        }
        if (edit === "dup" && (field.ffw & FFW.DUP_ENABLE) === 0) {
          return { ok: false, reason: `Dup is not allowed in field ${index + 1}.` };
        }
        // Erase EOF: nulls from the cursor to the end of the field, MDT on, cursor stays (SC30-3533-04 chapter 16).
        this.buffer.fill(edit === "dup" ? DUP : 0, this.cursorAddress, Math.max(this.cursorAddress, dataEnd(field)));
        field.ffw |= FFW.MDT;
        if (edit === "dup") {
          this.cursorAddress = this.nextInputStart(field.start) ?? this.cursorAddress;
        }
        break;
      }
    }
    this.exitRequired = false;
    this.revisionNumber++;
    return { ok: true };
  }

  /**
   * Presses an AID key. With a read pending, returns the record that answers it and locks the
   * keyboard until the IBM i unlocks it; otherwise the AID waits for the next read. SysReq and Attn
   * are header flags with no data (RFC 1205 sections 3 and 4.3) and work even when locked.
   */
  aid(key: AidKey): EditResult {
    if (key === "SYSREQ" || key === "ATTN") {
      return { ok: true, record: buildRecord(OPCODE.NO_OP, Buffer.alloc(0), key === "SYSREQ" ? HEADER_FLAG.SRQ : HEADER_FLAG.ATN) };
    }
    const blocked = this.blocked();
    if (blocked) {
      return blocked;
    }
    const code = AID[key];
    if (CHECKED_AIDS.has(code)) {
      const refused = this.checkMandatory();
      if (refused) {
        return refused;
      }
    }
    this.locked = true;
    this.exitRequired = false;
    this.revisionNumber++;
    if (this.pendingRead) {
      return { ok: true, record: this.answerRead(code, this.cursorAddress) };
    }
    this.pendingAid = { aid: code, cursor: this.cursorAddress };
    return { ok: true };
  }

  private process(data: Buffer, out: { responses: Buffer[]; alarm: boolean }): string | undefined {
    const { commands, error } = parseStream(data);
    for (const command of commands) {
      const failure = this.run(command, out);
      if (failure) {
        return this.reject(failure, out);
      }
    }
    return error ? this.reject(error, out) : undefined;
  }

  private reject(error: StreamError, out: { responses: Buffer[] }): string {
    if (error.code !== undefined) {
      out.responses.push(buildNegativeResponse(error.code));
    }
    return error.message;
  }

  private run(command: Command, out: { responses: Buffer[]; alarm: boolean }): StreamError | undefined {
    switch (command.kind) {
      case "clearUnit":
        this.clear(24, 80);
        return undefined;
      case "clearUnitAlternate":
        if (command.parameter === 0x00) {
          if (!this.wide) {
            return { message: "unsupported: 27 x 132 screen on a 24 x 80 display", code: NEGATIVE_RESPONSE.INVALID_COMMAND };
          }
          this.clear(27, 132);
        } else if (command.parameter === 0x80) {
          this.clear(this.rowCount, this.columnCount);
        } else {
          return { message: `CLEAR UNIT ALTERNATE parameter 0x${hex(command.parameter)} is not 0x00 or 0x80`, code: NEGATIVE_RESPONSE.INVALID_CLEAR_UNIT_ALTERNATE };
        }
        return undefined;
      case "clearFormatTable":
        // Like Clear Unit, but the screen, its size and the cursor stay (SC30-3533-04 CLEAR FORMAT TABLE).
        this.clearTable();
        this.home = undefined;
        this.locked = true;
        this.pendingRead = undefined;
        this.pendingAid = undefined;
        return undefined;
      case "writeToDisplay":
        return this.writeToDisplay(command.cc1, command.cc2, command.orders, out);
      case "writeErrorCode":
        return this.writeErrorCode(command);
      case "read":
        return this.startRead(command, out);
      case "readImmediate":
        out.responses.push(buildRecord(OPCODE.PUT_GET, this.fieldData(command.command, AID_NONE, this.cursorAddress)));
        return undefined;
      case "readScreen":
        // The regeneration buffer as it is (SC30-3533-04 READ SCREEN); NO_OP as tn5250 and tn5250j send it.
        out.responses.push(buildRecord(OPCODE.NO_OP, Buffer.from(this.buffer)));
        return undefined;
      case "saveScreen":
        out.responses.push(buildRecord(OPCODE.SAVE_SCREEN, this.saveData()));
        return undefined;
      case "restoreScreen":
        // The saved data that follows is a data stream of its own (see saveData).
        return undefined;
      case "roll":
        return this.roll(command);
      case "query":
        out.responses.push(buildQueryReply({ wide: this.wide }));
        return undefined;
      case "unsupported":
        return { message: `unsupported: ${command.what}`, code: command.code };
    }
  }

  private clear(rows: number, columns: number): void {
    // Clear Unit: nulls everywhere, empty format table, cursor at row 1 column 1, keyboard locked,
    // error state and pending reads cleared (SC30-3533-04 CLEAR UNIT).
    this.rowCount = rows;
    this.columnCount = columns;
    this.buffer = new Uint8Array(rows * columns);
    this.clearTable();
    this.cursorAddress = 0;
    this.home = undefined;
    this.locked = true;
    this.errorState = undefined;
    this.pendingRead = undefined;
    this.pendingAid = undefined;
    this.exitRequired = false;
  }

  private clearTable(): void {
    this.table = [];
    this.header = undefined;
    this.formatNumber++;
  }

  private writeToDisplay(cc1: number, cc2: number, orders: Order[], out: { alarm: boolean }): StreamError | undefined {
    const wasLocked = this.keyboardLocked;
    let keyboardTouched = (cc1 & CC1.MASK) !== 0;
    this.applyCc1(cc1);
    // Writing starts at the cursor until an SBA says otherwise, as in tn5250.
    let address = this.cursorAddress;
    let moveCursorTo: number | undefined;
    for (const order of orders) {
      switch (order.kind) {
        case "sba": {
          // Row 1, column 0 is allowed only before an SF defining a field at row 1, column 1.
          if (order.row === 1 && order.column === 0) {
            address = -1;
            break;
          }
          const target = this.addressOf(order.row, order.column);
          if (target === undefined) {
            return badAddress("SBA", order);
          }
          address = target;
          break;
        }
        case "ic":
        case "mc": {
          const target = this.addressOf(order.row, order.column);
          if (target === undefined) {
            return badAddress(order.kind.toUpperCase(), order);
          }
          // The last IC or MC decides where the cursor goes; IC also sets home (SC30-3533-04 IC and MC orders).
          if (order.kind === "ic") {
            this.home = target;
            moveCursorTo = undefined;
          } else {
            moveCursorTo = target;
          }
          break;
        }
        case "ra":
        case "ea": {
          const target = this.addressOf(order.row, order.column);
          if (target === undefined) {
            return badAddress(order.kind.toUpperCase(), order);
          }
          if (address < 0 || target < address) {
            return { message: `${order.kind.toUpperCase()} to row ${order.row}, column ${order.column} is before the current address`, code: NEGATIVE_RESPONSE.ADDRESS_BEFORE_CURRENT };
          }
          if (order.kind === "ra") {
            this.buffer.fill(order.byte, address, target + 1);
          } else {
            const invalid = order.types.find((type) => ![0x00, 0x01, 0x02, 0x03, 0x05, 0xff].includes(type));
            if (invalid !== undefined) {
              return { message: `ERASE TO ADDRESS attribute type 0x${hex(invalid)} is not valid`, code: NEGATIVE_RESPONSE.INVALID_EXTENDED_ATTRIBUTE_TYPE };
            }
            // Only the display screen itself is kept here; extended attribute planes are not.
            if (order.types.includes(0x00) || order.types.includes(0xff)) {
              this.buffer.fill(0, address, target + 1);
            }
          }
          address = target + 1;
          break;
        }
        case "soh":
          // SOH clears the format table before setting its header (SC30-3533-04 Start of Header Order).
          this.clearTable();
          this.header = Buffer.from(order.header);
          this.locked = true;
          this.pendingAid = undefined;
          keyboardTouched = true;
          break;
        case "data":
        case "td": {
          if (address < 0) {
            return { message: "data written at row 1, column 0", code: NEGATIVE_RESPONSE.INVALID_ADDRESS };
          }
          if (address + order.bytes.length > this.buffer.length) {
            return { message: "data written past the end of the screen", code: NEGATIVE_RESPONSE.WRITE_PAST_END };
          }
          this.buffer.set(order.bytes, address);
          address += order.bytes.length;
          break;
        }
        case "wea":
          this.note(`unsupported: WEA extended attribute type 0x${hex(order.type)} value 0x${hex(order.attribute)}, ignored`);
          break;
        case "wdsf":
          this.note(`unsupported: WDSF ${order.name}, skipped`);
          break;
        case "sf": {
          const next = this.startOfField(order, address);
          if (typeof next !== "number") {
            return next;
          }
          address = next;
          keyboardTouched ||= order.ffw !== undefined;
          break;
        }
      }
    }
    // After a WTD the cursor goes to the last MC, or home (IC, first input field, row 1 column 1)
    // unless CC2 says to leave it, or the keyboard was unlocked and the WTD left it alone
    // (SC30-3533-04 WRITE TO DISPLAY and Table 15-3 note 1; RFC 1205 sections 5.2 and 5.3).
    if (moveCursorTo !== undefined) {
      this.cursorAddress = moveCursorTo;
    } else if ((cc2 & CC2.CURSOR_NO_MOVE) === 0 && (wasLocked || keyboardTouched)) {
      this.cursorAddress = this.homeAddress();
    }
    this.applyCc2(cc2, out);
    return undefined;
  }

  private startOfField(order: Extract<Order, { kind: "sf" }>, address: number): number | StreamError {
    const attributeAddress = address;
    const start = address + 1;
    if (attributeAddress >= this.buffer.length) {
      return { message: "START OF FIELD past the end of the screen", code: NEGATIVE_RESPONSE.WRITE_PAST_END };
    }
    if (order.ffw === undefined) {
      // An output field: just the attribute, no format table entry.
      if (attributeAddress < 0) {
        return { message: "output field at row 1, column 0", code: NEGATIVE_RESPONSE.INVALID_FIELD_ADDRESS };
      }
      this.buffer[attributeAddress] = order.attribute;
      return start;
    }
    const signed = (order.ffw & FFW.SHIFT_MASK) === FFW_SHIFT.SIGNED_NUMERIC;
    if (order.length < (signed ? 2 : 1)) {
      return { message: `field length ${order.length} is too short`, code: NEGATIVE_RESPONSE.INVALID_FIELD_LENGTH };
    }
    if (start + order.length > this.buffer.length) {
      return { message: `field of ${order.length} at row ${this.position(start).row} extends past the end of the screen`, code: NEGATIVE_RESPONSE.FIELD_PAST_END };
    }
    // An FFW locks the keyboard and clears any pending AID (SC30-3533-04 Start of Field Order).
    this.locked = true;
    this.pendingAid = undefined;
    const existing = this.table.find((field) => field.start === start);
    if (existing) {
      // Redefining a field changes its FFW and attribute; its FCWs are ignored.
      existing.ffw = order.ffw;
      existing.attribute = order.attribute;
    } else {
      const last = this.table[this.table.length - 1];
      if (last && attributeAddress < last.start + last.length) {
        return { message: `field at row ${this.position(start).row}, column ${this.position(start).column} is not after the last field`, code: NEGATIVE_RESPONSE.INVALID_FIELD_ADDRESS };
      }
      if (this.table.length >= MAX_FIELDS) {
        return { message: `more than ${MAX_FIELDS} input fields`, code: NEGATIVE_RESPONSE.FORMAT_TABLE_OVERFLOW };
      }
      this.table.push({ start, length: order.length, ffw: order.ffw, fcws: [...order.fcws], attribute: order.attribute });
      // The manual says the ending attribute is written but not its value; tn5250 writes normal (X'20').
      const end = start + order.length;
      if (end < this.buffer.length) {
        this.buffer[end] = ATTRIBUTE_NORMAL;
      }
    }
    // A row 1, column 1 field's attribute is discarded (RFC 1205 section 5.2).
    if (attributeAddress >= 0) {
      this.buffer[attributeAddress] = order.attribute;
    }
    return start;
  }

  private applyCc1(cc1: number): void {
    const action = cc1 & CC1.MASK;
    if (action === 0) {
      return;
    }
    this.locked = true;
    this.pendingAid = undefined;
    const resetNonBypass = action === CC1.RESET_MDT_NON_BYPASS || action === CC1.RESET_MDT_NON_BYPASS_NULL_NON_BYPASS || action === CC1.RESET_MDT_NON_BYPASS_NULL_MODIFIED;
    const resetAll = action === CC1.RESET_MDT_ALL || action === CC1.RESET_MDT_ALL_NULL_NON_BYPASS;
    const nullModified = action === CC1.NULL_MODIFIED_NON_BYPASS || action === CC1.RESET_MDT_NON_BYPASS_NULL_MODIFIED;
    const nullAll = action === CC1.RESET_MDT_NON_BYPASS_NULL_NON_BYPASS || action === CC1.RESET_MDT_ALL_NULL_NON_BYPASS;
    for (const field of this.table) {
      const bypass = (field.ffw & FFW.BYPASS) !== 0;
      if (!bypass && (nullAll || (nullModified && (field.ffw & FFW.MDT) !== 0))) {
        this.buffer.fill(0, field.start, field.start + field.length);
      }
      if (resetAll || (resetNonBypass && !bypass)) {
        field.ffw &= ~FFW.MDT;
      }
    }
  }

  private applyCc2(cc2: number, out: { alarm: boolean }): void {
    if ((cc2 & CC2.ALARM) !== 0) {
      out.alarm = true;
    }
    // With both message bits on, the indicator goes on (SC30-3533-04 Table 15-3 note 4).
    if ((cc2 & CC2.MESSAGE_ON) !== 0) {
      this.messageLight = true;
    } else if ((cc2 & CC2.MESSAGE_OFF) !== 0) {
      this.messageLight = false;
    }
    if ((cc2 & CC2.UNLOCK) !== 0) {
      this.locked = false;
      this.pendingAid = undefined;
      this.exitRequired = false;
    }
  }

  private writeErrorCode(command: Extract<Command, { kind: "writeErrorCode" }>): StreamError | undefined {
    const row = this.errorRow();
    let first = 0;
    let last = this.columnCount - 1;
    if (command.window) {
      const { start, end } = command.window;
      if (start < 1 || end > this.columnCount || end <= start) {
        return { message: `error window columns ${start} to ${end} are not valid`, code: NEGATIVE_RESPONSE.INVALID_ERROR_WINDOW };
      }
      first = start - 1;
      last = end - 1;
    }
    let cursor: number | undefined;
    if (command.cursor) {
      cursor = this.addressOf(command.cursor.row, command.cursor.column);
      if (cursor === undefined) {
        return badAddress("IC", command.cursor);
      }
    }
    const rowStart = (row - 1) * this.columnCount;
    if (!this.errorState) {
      this.errorState = { row, saved: this.buffer.slice(rowStart, rowStart + this.columnCount) };
    }
    this.buffer.fill(0, rowStart + first, rowStart + last + 1);
    this.buffer.set(command.bytes.subarray(0, last - first + 1), rowStart + first);
    if (cursor !== undefined) {
      this.cursorAddress = cursor;
    }
    // Pre-help error state: the lock is cleared, but input waits for Reset (SC30-3533-04 WRITE ERROR CODE).
    this.locked = false;
    this.pendingAid = undefined;
    return undefined;
  }

  private restoreErrorLine(): void {
    if (!this.errorState) {
      return;
    }
    const { row, saved } = this.errorState;
    if (row <= this.rowCount && saved.length === this.columnCount) {
      this.buffer.set(saved, (row - 1) * this.columnCount);
    }
    this.errorState = undefined;
  }

  /** The error line: SOH byte 4 if set, else the last row (SC30-3533-04 Start of Header Order). */
  private errorRow(): number {
    const row = this.header && this.header.length >= 4 ? this.header[3] : 0;
    return row >= 1 && row <= this.rowCount ? row : this.rowCount;
  }

  private startRead(command: Extract<Command, { kind: "read" }>, out: { responses: Buffer[]; alarm: boolean }): undefined {
    this.pendingRead = { command: command.command, cc1: command.cc1, cc2: command.cc2 };
    // A read unlocks a keyboard locked in the normal way, as tn5250 and tn5250j do; the manual
    // leaves unlocking to the WTD control character.
    if (!this.errorState) {
      this.locked = false;
    }
    // CC2 now; CC1 "after servicing" the read, in answerRead (SC30-3533-04 READ INPUT FIELDS).
    this.applyCc2(command.cc2, out);
    if (this.pendingAid) {
      const { aid, cursor } = this.pendingAid;
      this.pendingAid = undefined;
      this.locked = true;
      out.responses.push(this.answerRead(aid, cursor));
    }
    return undefined;
  }

  private answerRead(aid: number, cursor: number): Buffer {
    const read = this.pendingRead as PendingRead;
    this.pendingRead = undefined;
    // Field data goes back with PUT_GET, as tn5250 and tn5250j send it; RFC 1205 does not say.
    const record = buildRecord(OPCODE.PUT_GET, this.fieldData(read.command, aid, cursor));
    this.applyCc1(read.cc1);
    return record;
  }

  /** Cursor row, column and AID, then the fields in the form the read command asks for (SC30-3533-04 READ commands). */
  private fieldData(command: number, aid: number, cursor: number): Buffer {
    const { row, column } = this.position(cursor);
    const bytes: number[] = [row, column, aid];
    const sendsData = command === COMMAND.READ_IMMEDIATE || command === COMMAND.READ_MODIFIED_IMMEDIATE_ALTERNATE || (DATA_AIDS.has(aid) && !this.maskedBySoh(aid));
    if (!sendsData) {
      this.modifiedSent = 0;
      return Buffer.from(bytes);
    }
    const modified = this.table.filter((field) => (field.ffw & FFW.MDT) !== 0);
    this.modifiedSent = modified.length;
    switch (command) {
      case COMMAND.READ_INPUT_FIELDS:
      case COMMAND.READ_IMMEDIATE:
        // Every field, full length, nulls as blanks; Read Input only when some field is modified.
        if (command === COMMAND.READ_IMMEDIATE || modified.length > 0) {
          for (const field of this.table) {
            bytes.push(...this.signedData(field).map((byte) => (byte === 0 ? EBCDIC_BLANK : byte)));
          }
        }
        break;
      case COMMAND.READ_MDT_FIELDS:
      case COMMAND.READ_MDT_ALTERNATE:
      case COMMAND.READ_MODIFIED_IMMEDIATE_ALTERNATE: {
        // Modified fields, each after an SBA with its address, trailing nulls dropped; Read MDT turns
        // the other nulls into blanks, the alternates keep them.
        const alternate = command !== COMMAND.READ_MDT_FIELDS;
        for (const field of modified) {
          const at = this.position(field.start);
          let data = this.signedData(field);
          let end = data.length;
          while (end > 0 && data[end - 1] === 0) {
            end--;
          }
          data = data.slice(0, end);
          bytes.push(ORDER.SBA, at.row, at.column, ...(alternate ? data : data.map((byte) => (byte === 0 ? EBCDIC_BLANK : byte))));
        }
        break;
      }
    }
    return Buffer.from(bytes);
  }

  /** A field's bytes as sent: a signed numeric field drops its sign position, and a minus sign there makes the low-order digit's zone X'D'. */
  private signedData(field: Field): number[] {
    const data = [...this.buffer.subarray(field.start, field.start + field.length)];
    if (shiftOf(field) !== FFW_SHIFT.SIGNED_NUMERIC) {
      return data;
    }
    const sign = data.pop();
    if (sign === EBCDIC_MINUS && data.length > 0) {
      data[data.length - 1] = (data[data.length - 1] & 0x0f) | NEGATIVE_ZONE;
    }
    return data;
  }

  /** Whether SOH bytes 5-7 stop a function key from sending data: byte 5 bits 0-7 are F24-F17, byte 6 F16-F9, byte 7 F8-F1. */
  private maskedBySoh(aid: number): boolean {
    const key = Object.entries(AID).find(([, code]) => code === aid)?.[0];
    const match = key && /^F(\d+)$/.exec(key);
    if (!match || !this.header || this.header.length < 7) {
      return false;
    }
    const n = Number(match[1]);
    const byte = this.header[n >= 17 ? 4 : n >= 9 ? 5 : 6];
    const bit = n >= 17 ? 24 - n : n >= 9 ? 16 - n : 8 - n;
    return (byte & (0x80 >> bit)) !== 0;
  }

  private roll(command: Extract<Command, { kind: "roll" }>): StreamError | undefined {
    const { top, bottom, lines, down } = command;
    if (top < 1 || bottom > this.rowCount || top >= bottom || lines > bottom - top) {
      return { message: `ROLL of ${lines} lines between rows ${top} and ${bottom} is not valid`, code: NEGATIVE_RESPONSE.INVALID_ROLL };
    }
    // Lines rolled out are lost; vacated lines keep what they had (SC30-3533-04 ROLL).
    const width = this.columnCount;
    const copyRow = (from: number, to: number) => this.buffer.copyWithin((to - 1) * width, (from - 1) * width, from * width);
    if (down) {
      for (let row = bottom; row >= top + lines; row--) {
        copyRow(row - lines, row);
      }
    } else {
      for (let row = top; row <= bottom - lines; row++) {
        copyRow(row + lines, row);
      }
    }
    return undefined;
  }

  /**
   * The SAVE SCREEN answer: ESC RESTORE SCREEN, then a data stream that rebuilds this screen when
   * the IBM i sends it back. The manual leaves the format to the device and asks the IBM i not to
   * change it, so it is ordinary commands: clear to the right size, SOH, every field's SF, all
   * positions in one TD order, home and cursor. Error state and pending reads are not kept; the
   * IBM i sends a new read after restoring (RFC 1205 section 4.3). Non-display field contents are
   * left out, and those fields are saved unmodified, so a typed password never comes back in a
   * RESTORE SCREEN record and has to be typed again after a restore.
   */
  private saveData(): Buffer {
    const bytes: number[] = [ESC, COMMAND.RESTORE_SCREEN];
    bytes.push(...(this.columnCount === 132 ? [ESC, COMMAND.CLEAR_UNIT_ALTERNATE, 0x00] : [ESC, COMMAND.CLEAR_UNIT]));
    bytes.push(ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, this.locked ? 0x00 : CC2.UNLOCK);
    if (this.header) {
      bytes.push(ORDER.SOH, this.header.length, ...this.header);
    }
    const saved = Uint8Array.from(this.buffer);
    for (const field of this.table) {
      const at = field.start === 0 ? { row: 1, column: 0 } : this.position(field.start - 1);
      let ffw = field.ffw;
      if ((ffw & FFW.BYPASS) === 0 && this.hidden(field)) {
        saved.fill(0x00, field.start, field.start + field.length);
        ffw &= ~FFW.MDT;
      }
      bytes.push(ORDER.SBA, at.row, at.column, ORDER.SF, ffw >> 8, ffw & 0xff);
      for (const fcw of field.fcws) {
        bytes.push(fcw >> 8, fcw & 0xff);
      }
      bytes.push(field.attribute, field.length >> 8, field.length & 0xff);
    }
    bytes.push(ORDER.SBA, 1, 1, ORDER.TD, saved.length >> 8, saved.length & 0xff, ...saved);
    if (this.home !== undefined) {
      const home = this.position(this.home);
      bytes.push(ORDER.IC, home.row, home.column);
    }
    const cursor = this.position(this.cursorAddress);
    bytes.push(ORDER.MC, cursor.row, cursor.column);
    return Buffer.from(bytes);
  }

  private exitField(edit: "fieldExit" | "fieldPlus" | "fieldMinus"): EditResult {
    const index = this.fieldIndexAt(this.cursorAddress);
    const field = this.table[index];
    const id = index + 1;
    if (!field || (field.ffw & FFW.BYPASS) !== 0) {
      return { ok: false, reason: "The cursor is not in an input field." };
    }
    const shift = shiftOf(field);
    if (edit === "fieldMinus" && shift !== FFW_SHIFT.SIGNED_NUMERIC && shift !== FFW_SHIFT.NUMERIC_ONLY) {
      return { ok: false, reason: `Field- is only allowed in numeric fields; field ${id} is not one.` };
    }
    // Leaving a mandatory enter field with a field exit key before typing in it is an error (SC30-3533-04 Table 15-7).
    if ((field.ffw & FFW.MANDATORY_ENTER) !== 0 && (field.ffw & FFW.MDT) === 0) {
      return { ok: false, reason: `Field ${id} is mandatory: type a value before leaving it.` };
    }
    const snapshot = this.snapshot();
    const end = dataEnd(field);
    // Field Exit nulls from the cursor to the end of the field, then right-adjusts as the FFW asks
    // (as tn5250 does; signed numeric fields always right-adjust).
    if (this.cursorAddress < end) {
      this.buffer.fill(0, this.cursorAddress, end);
    }
    const region = this.buffer.subarray(field.start, end);
    const adjust = field.ffw & FFW.ADJUST_MASK;
    if (adjust === FFW_ADJUST.MANDATORY_FILL && region.some((byte) => byte !== 0) && region.includes(0)) {
      this.restore(snapshot);
      return { ok: false, reason: `Field ${id} is mandatory fill: fill every position or none.` };
    }
    const fill = fillByte(field);
    if (fill !== undefined) {
      let used = region.length;
      while (used > 0 && (region[used - 1] === 0 || region[used - 1] === EBCDIC_BLANK)) {
        used--;
      }
      region.copyWithin(region.length - used, 0, used);
      region.fill(fill, 0, region.length - used);
    }
    if (shift === FFW_SHIFT.SIGNED_NUMERIC) {
      this.buffer[end] = edit === "fieldMinus" ? EBCDIC_MINUS : EBCDIC_BLANK;
    } else if (edit === "fieldMinus") {
      const low = this.buffer[end - 1];
      if ([0, EBCDIC_BLANK, EBCDIC_PLUS, EBCDIC_MINUS, EBCDIC_PERIOD, EBCDIC_COMMA].includes(low)) {
        this.restore(snapshot);
        return { ok: false, reason: `Field- needs a digit in the last position of field ${id}.` };
      }
      this.buffer[end - 1] = (low & 0x0f) | NEGATIVE_ZONE;
    }
    field.ffw |= FFW.MDT;
    this.exitRequired = false;
    this.revisionNumber++;
    if ((field.ffw & FFW.AUTO_ENTER) !== 0) {
      return this.aid("ENTER");
    }
    this.cursorAddress = this.nextInputStart(field.start) ?? this.cursorAddress;
    return { ok: true };
  }

  private checkMandatory(): EditResult | undefined {
    const inputs = this.table.map((field, index) => ({ field, id: index + 1 })).filter(({ field }) => (field.ffw & FFW.BYPASS) === 0);
    // Mandatory enter fields are checked only once something on the screen was modified (SC30-3533-04 chapter 16).
    if (this.table.some((field) => (field.ffw & FFW.MDT) !== 0)) {
      const missing = inputs.find(({ field }) => (field.ffw & (FFW.MANDATORY_ENTER | FFW.MDT)) === FFW.MANDATORY_ENTER);
      if (missing) {
        this.cursorAddress = missing.field.start;
        this.revisionNumber++;
        return { ok: false, reason: `Field ${missing.id} is mandatory: type a value first.` };
      }
    }
    const partial = inputs.find(({ field }) => {
      if ((field.ffw & FFW.ADJUST_MASK) !== FFW_ADJUST.MANDATORY_FILL || (field.ffw & FFW.MDT) === 0) {
        return false;
      }
      const region = this.buffer.subarray(field.start, dataEnd(field));
      return region.some((byte) => byte !== 0) && region.includes(0);
    });
    if (partial) {
      return { ok: false, reason: `Field ${partial.id} is mandatory fill: fill every position or none.` };
    }
    return undefined;
  }

  /** Why typing into `field` is refused, by its shift. */
  private refuseInput(field: Field, id: number): EditResult | undefined {
    if ((field.ffw & FFW.BYPASS) !== 0) {
      return { ok: false, reason: `Field ${id} is protected.` };
    }
    if (shiftOf(field) === FFW_SHIFT.IO) {
      return { ok: false, reason: `Field ${id} takes input only from a magnetic stripe reader or light pen.` };
    }
    return undefined;
  }

  /**
   * The byte to store for `char` in `field`, or why it is refused. Allowed characters follow
   * SC30-3533-04 Table 15-7; numeric-only also allows the minus sign, as tn5250 does.
   */
  private encodeFor(field: Field, char: string): number | string {
    let value = char;
    if ((field.ffw & FFW.MONOCASE) !== 0) {
      const upper = value.toUpperCase();
      value = [...upper].length === 1 ? upper : value;
    }
    const shift = shiftOf(field);
    const shown = this.hidden(field) ? "this character" : `"${char}"`;
    if (shift === FFW_SHIFT.ALPHA_ONLY && !/^[\p{L},.\- ]$/u.test(value)) {
      return `${shown} is not allowed; the field takes letters, comma, period, minus and blank.`;
    }
    if (shift === FFW_SHIFT.NUMERIC_ONLY && !/^[0-9+,.\- ]$/.test(value)) {
      return `${shown} is not allowed; the field takes digits, plus, comma, period, minus and blank.`;
    }
    if ((shift === FFW_SHIFT.DIGITS_ONLY || shift === FFW_SHIFT.SIGNED_NUMERIC) && !/^[0-9]$/.test(value)) {
      return `${shown} is not allowed; the field takes only the digits 0 to 9.`;
    }
    const byte = this.codec.encode(value);
    if (byte === undefined || byte < EBCDIC_BLANK || byte === 0xff) {
      return `${shown} has no code in the screen's character set.`;
    }
    return byte;
  }

  private blocked(): EditResult | undefined {
    if (this.errorState) {
      return { ok: false, reason: "The keyboard is in error state; press Reset." };
    }
    if (this.locked) {
      return { ok: false, reason: "The keyboard is locked until the IBM i unlocks it." };
    }
    return undefined;
  }

  private snapshot(): { buffer: Uint8Array; ffws: number[]; cursor: number; exitRequired: boolean } {
    return { buffer: this.buffer.slice(), ffws: this.table.map((field) => field.ffw), cursor: this.cursorAddress, exitRequired: this.exitRequired };
  }

  private restore(snapshot: ReturnType<Screen["snapshot"]>): void {
    this.buffer.set(snapshot.buffer);
    this.table.forEach((field, i) => (field.ffw = snapshot.ffws[i]));
    this.cursorAddress = snapshot.cursor;
    this.exitRequired = snapshot.exitRequired;
  }

  /** Home: the IC address, else the first non-bypass input field, else row 1 column 1 (SC30-3533-04 Table 15-3 note 3d). */
  private homeAddress(): number {
    if (this.home !== undefined) {
      return this.home;
    }
    return this.table.find((field) => (field.ffw & FFW.BYPASS) === 0)?.start ?? 0;
  }

  private nextInputStart(after: number): number | undefined {
    const inputs = this.table.filter((field) => (field.ffw & FFW.BYPASS) === 0);
    return (inputs.find((field) => field.start > after) ?? inputs[0])?.start;
  }

  private previousInputStart(before: number): number | undefined {
    const inputs = this.table.filter((field) => (field.ffw & FFW.BYPASS) === 0);
    return ([...inputs].reverse().find((field) => field.start < before) ?? inputs[inputs.length - 1])?.start;
  }

  private fieldIndexAt(address: number): number {
    return this.table.findIndex((field) => address >= field.start && address < field.start + field.length);
  }

  /** Whether a field's contents must never be shown: its SF attribute, or the attribute now in front of it, is non-display. */
  private hidden(field: Field): boolean {
    return isNonDisplay(field.attribute) || (field.start > 0 && isNonDisplay(this.buffer[field.start - 1]));
  }

  /** The attribute in effect at each position; X'20' before the first one. */
  private attributes(): Uint8Array {
    if (this.styleCache?.revision === this.revisionNumber && this.styleCache.attributes.length === this.buffer.length) {
      return this.styleCache.attributes;
    }
    const attributes = new Uint8Array(this.buffer.length);
    let current = ATTRIBUTE_NORMAL;
    this.buffer.forEach((byte, address) => {
      if (isAttribute(byte)) {
        current = byte;
      }
      attributes[address] = current;
    });
    this.styleCache = { revision: this.revisionNumber, attributes };
    return attributes;
  }

  private charAt(address: number, attributes: Uint8Array): string {
    const byte = this.buffer[address];
    if (isAttribute(byte)) {
      return " ";
    }
    const field = this.table[this.fieldIndexAt(address)];
    if (field && this.hidden(field)) {
      return "*";
    }
    if (isNonDisplay(attributes[address])) {
      return " ";
    }
    return this.decode(byte);
  }

  private decode(byte: number): string {
    if (byte === DUP) {
      return "*";
    }
    if (byte < EBCDIC_BLANK || byte === 0xff) {
      return " ";
    }
    const char = this.codec.decode(byte);
    return char.length > 0 ? char : " ";
  }

  private rowText(row: number): string {
    const start = (row - 1) * this.columnCount;
    const attributes = this.attributes();
    let text = "";
    for (let address = start; address < start + this.columnCount; address++) {
      text += this.charAt(address, attributes);
    }
    return text.trimEnd();
  }

  /** The decoded bytes of a non-hidden range, nulls and attributes as blanks. */
  private text(from: number, to: number): string {
    let text = "";
    for (let address = from; address < to; address++) {
      const byte = this.buffer[address];
      text += isAttribute(byte) ? " " : this.decode(byte);
    }
    return text;
  }

  private addressOf(row: number, column: number): number | undefined {
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 1 || column < 1 || row > this.rowCount || column > this.columnCount) {
      return undefined;
    }
    return (row - 1) * this.columnCount + column - 1;
  }

  private position(address: number): { row: number; column: number } {
    return { row: Math.floor(address / this.columnCount) + 1, column: (address % this.columnCount) + 1 };
  }

  private note(message: string): void {
    this.notes.push(message);
    this.notesAdded++;
    if (this.notes.length > MAX_NOTES) {
      this.notes.shift();
    }
  }
}

function badAddress(order: string, at: { row: number; column: number }): StreamError {
  return { message: `${order} row ${at.row}, column ${at.column} is outside the screen`, code: NEGATIVE_RESPONSE.INVALID_ADDRESS };
}

function shiftOf(field: Field): number {
  return field.ffw & FFW.SHIFT_MASK;
}

/** The end (exclusive) of the positions that hold data: a signed numeric field's last position is its sign. */
function dataEnd(field: Field): number {
  return field.start + field.length - (shiftOf(field) === FFW_SHIFT.SIGNED_NUMERIC ? 1 : 0);
}

/** The fill byte of a right-adjusted field; signed numeric fields right-adjust with blanks unless zero fill is set (as tn5250). */
function fillByte(field: Field): number | undefined {
  const adjust = field.ffw & FFW.ADJUST_MASK;
  if (adjust === FFW_ADJUST.RIGHT_ZERO) {
    return EBCDIC_ZERO;
  }
  if (adjust === FFW_ADJUST.RIGHT_BLANK || shiftOf(field) === FFW_SHIFT.SIGNED_NUMERIC) {
    return EBCDIC_BLANK;
  }
  return undefined;
}

function shiftName(ffw: number): FieldShift {
  const names: FieldShift[] = ["alphaShift", "alphaOnly", "numericShift", "numericOnly", "katakanaShift", "digitsOnly", "io", "signedNumeric"];
  return names[(ffw & FFW.SHIFT_MASK) >> 8];
}

function adjustName(ffw: number): FieldAdjust {
  switch (ffw & FFW.ADJUST_MASK) {
    case FFW_ADJUST.RIGHT_ZERO:
      return "rightZero";
    case FFW_ADJUST.RIGHT_BLANK:
      return "rightBlank";
    case FFW_ADJUST.MANDATORY_FILL:
      return "mandatoryFill";
    default:
      return "none";
  }
}
