/**
 * The 5250 data stream as it travels over Telnet: the record header that wraps every message
 * (RFC 1205), the commands and orders the IBM i sends inside it, and the records the terminal sends
 * back. Records arrive here already unframed (IAC undoubled, IAC EOR removed) and leave unframed.
 * Parsing never throws: a malformed or truncated stream ends with an error that says where.
 * Kept free of the `vscode` module so it can be unit tested.
 *
 * Sources for the byte values below:
 *  - RFC 1205 (5250 Telnet Interface): header layout, record type, header flags, opcodes, the MC and
 *    TD orders, the Read MDT Alternate commands and the Query reply layout.
 *  - IBM 5494 Remote Control Unit Functions Reference, SC30-3533-04, chapters 13, 15 and 16 (the
 *    5250 display data stream): command, order, FFW, FCW, attribute and AID codes, negative
 *    response codes. Read from the archive.org scan of that manual.
 *  - Where the manual says nothing (which opcode a reply carries), the choice made by the tn5250 and
 *    tn5250j emulators, checked for facts only. Each such constant says so.
 */

/** Length of the fixed part of the record header: length, record type, reserved (RFC 1205 section 3). */
const FIXED_HEADER_LENGTH = 6;
/** Length of the variable part of the header, "currently always 4" (RFC 1205 section 3). */
const VARIABLE_HEADER_LENGTH = 4;
/** Total header length of the records this module builds. */
export const HEADER_LENGTH = FIXED_HEADER_LENGTH + VARIABLE_HEADER_LENGTH;
/** The SNA General Data Stream record type, the only one used for displays (RFC 1205 section 3). */
export const RECORD_TYPE_GDS = 0x12a0;
/** Longest record the 16-bit length field can describe. */
export const MAX_RECORD_LENGTH = 0xffff;

/** Operation codes in the record header (RFC 1205 section 3). */
export const OPCODE = {
  NO_OP: 0x00,
  INVITE: 0x01,
  OUTPUT_ONLY: 0x02,
  PUT_GET: 0x03,
  SAVE_SCREEN: 0x04,
  RESTORE_SCREEN: 0x05,
  READ_IMMEDIATE: 0x06,
  READ_SCREEN: 0x08,
  CANCEL_INVITE: 0x0a,
  MESSAGE_LIGHT_ON: 0x0b,
  MESSAGE_LIGHT_OFF: 0x0c,
} as const;

/**
 * Bits of the first flag byte in the record header (RFC 1205 section 3, bits 0-7 of the 16-bit
 * flags field, most significant bit first). The second flag byte is reserved.
 */
export const HEADER_FLAG = {
  /** Data stream output error: a negative response code follows the header. */
  ERR: 0x80,
  /** The Attention key was pressed. */
  ATN: 0x40,
  /** The System Request key was pressed. */
  SRQ: 0x04,
  /** The Test Request key was pressed. */
  TRQ: 0x02,
  /** Help in error state: a packed error code follows the header. */
  HLP: 0x01,
} as const;

/** The escape byte that starts every command (SC30-3533-04 section 15, e.g. "ESC CLEAR UNIT X'04' X'40'"). */
export const ESC = 0x04;

/** Command codes that follow ESC (SC30-3533-04 Table 15-1; RFC 1205 section 5.3 for X'82' and X'83'). */
export const COMMAND = {
  CLEAR_UNIT: 0x40,
  CLEAR_UNIT_ALTERNATE: 0x20,
  CLEAR_FORMAT_TABLE: 0x50,
  WRITE_TO_DISPLAY: 0x11,
  WRITE_ERROR_CODE: 0x21,
  WRITE_ERROR_CODE_TO_WINDOW: 0x22,
  READ_INPUT_FIELDS: 0x42,
  READ_MDT_FIELDS: 0x52,
  READ_MDT_ALTERNATE: 0x82,
  READ_SCREEN: 0x62,
  READ_IMMEDIATE: 0x72,
  READ_MODIFIED_IMMEDIATE_ALTERNATE: 0x83,
  SAVE_SCREEN: 0x02,
  RESTORE_SCREEN: 0x12,
  ROLL: 0x23,
  WRITE_STRUCTURED_FIELD: 0xf3,
} as const;

/** Commands in SC30-3533-04 Table 15-1 that this terminal does not support, by name. */
const UNSUPPORTED_COMMANDS: Record<number, string> = {
  0x64: "READ SCREEN WITH EXTENDED ATTRIBUTES",
  0x66: "READ SCREEN TO PRINT",
  0x68: "READ SCREEN TO PRINT WITH EXTENDED ATTRIBUTES",
  0x6a: "READ SCREEN TO PRINT WITH GRIDLINES",
  0x6c: "READ SCREEN TO PRINT WITH EXTENDED ATTRIBUTES AND GRIDLINES",
  0x03: "SAVE PARTIAL SCREEN",
  0x13: "RESTORE PARTIAL SCREEN",
  0xf4: "WRITE SINGLE STRUCTURED FIELD",
  0x16: "COPY-TO-PRINTER",
};

/** Orders inside a Write To Display command (SC30-3533-04 Table 15-4; RFC 1205 5.1 for IC = X'13'). */
export const ORDER = {
  SOH: 0x01,
  RA: 0x02,
  EA: 0x03,
  TD: 0x10,
  SBA: 0x11,
  WEA: 0x12,
  IC: 0x13,
  MC: 0x14,
  WDSF: 0x15,
  SF: 0x1d,
} as const;

/** Structured field types after a WDSF order, for naming the unsupported ones (SC30-3533-04 Table 15-11). */
const WDSF_TYPES: Record<number, string> = {
  0x50: "define selection field",
  0x51: "create window",
  0x52: "unrestricted window cursor movement",
  0x53: "define scroll bar field",
  0x54: "write data",
  0x55: "programmable mouse buttons",
  0x58: "remove GUI selection field",
  0x59: "remove GUI window",
  0x5b: "remove GUI scroll bar field",
  0x5f: "remove all GUI constructs",
  0x60: "draw/erase grid lines",
  0x61: "clear grid line buffer",
};

/** Class of the 5250 structured fields (SC30-3533-04 Tables 15-12 and 15-46). */
export const STRUCTURED_FIELD_CLASS = 0xd9;
/** Type of the 5250 QUERY structured field (SC30-3533-04 Table 15-46; RFC 1205 section 5.3). */
export const STRUCTURED_FIELD_QUERY = 0x70;

/**
 * Negative response codes sent with HEADER_FLAG.ERR when a data stream is rejected (SC30-3533-04
 * Table 13-26, category 1003/1005, user byte 1 X'01'; the scan of that table is partly garbled, and
 * the codes were matched against the descriptions and against tn5250's session.h and codes5250.h).
 */
export const NEGATIVE_RESPONSE = {
  INVALID_COMMAND: 0x10030101,
  INVALID_CLEAR_UNIT_ALTERNATE: 0x10030105,
  STRUCTURED_FIELD_LENGTH: 0x10050110,
  STRUCTURED_FIELD_CLASS_OR_TYPE: 0x10050111,
  PREMATURE_END: 0x10050121,
  INVALID_ADDRESS: 0x10050122,
  ADDRESS_BEFORE_CURRENT: 0x10050123,
  INVALID_FIELD_LENGTH: 0x10050125,
  INVALID_FIELD_ADDRESS: 0x10050126,
  FIELD_PAST_END: 0x10050128,
  FORMAT_TABLE_OVERFLOW: 0x10050129,
  WRITE_PAST_END: 0x1005012a,
  INVALID_HEADER_LENGTH: 0x1005012b,
  INVALID_ROLL: 0x1005012c,
  INVALID_EXTENDED_ATTRIBUTE_TYPE: 0x1005012d,
  INVALID_FIELD_ATTRIBUTE: 0x10050130,
  NO_ESCAPE: 0x10050131,
  INVALID_ERROR_WINDOW: 0x10050132,
} as const;

/** Attention identifier codes sent with the cursor address (SC30-3533-04 Table 16-1 and section 16 "Roll Up and Roll Down Keys"). */
export const AID = {
  ENTER: 0xf1,
  HELP: 0xf3,
  /** Page Up. */
  ROLL_DOWN: 0xf4,
  /** Page Down. */
  ROLL_UP: 0xf5,
  PRINT: 0xf6,
  CLEAR: 0xbd,
  F1: 0x31, F2: 0x32, F3: 0x33, F4: 0x34, F5: 0x35, F6: 0x36,
  F7: 0x37, F8: 0x38, F9: 0x39, F10: 0x3a, F11: 0x3b, F12: 0x3c,
  F13: 0xb1, F14: 0xb2, F15: 0xb3, F16: 0xb4, F17: 0xb5, F18: 0xb6,
  F19: 0xb7, F20: 0xb8, F21: 0xb9, F22: 0xba, F23: 0xbb, F24: 0xbc,
} as const;

/** The AID of a Query reply, with a zero cursor address (SC30-3533-04 WSF command; RFC 1205 section 5.3). */
export const AID_QUERY_REPLY = 0x88;
/** The AID sent for Read Immediate, where no key was pressed (RFC 1205 section 5.3). */
export const AID_NONE = 0x00;

/** Field format word bits, the 16-bit word after SF with bit 0 the most significant (SC30-3533-04 Table 15-6). */
export const FFW = {
  /** Bits 0-1 are B'01' in an FFW. */
  ID_MASK: 0xc000,
  ID: 0x4000,
  BYPASS: 0x2000,
  DUP_ENABLE: 0x1000,
  MDT: 0x0800,
  SHIFT_MASK: 0x0700,
  AUTO_ENTER: 0x0080,
  FIELD_EXIT_REQUIRED: 0x0040,
  MONOCASE: 0x0020,
  MANDATORY_ENTER: 0x0008,
  ADJUST_MASK: 0x0007,
} as const;

/** Field shift/edit values, FFW bits 5-7 (SC30-3533-04 Table 15-6). */
export const FFW_SHIFT = {
  ALPHA_SHIFT: 0x0000,
  ALPHA_ONLY: 0x0100,
  NUMERIC_SHIFT: 0x0200,
  NUMERIC_ONLY: 0x0300,
  KATAKANA_SHIFT: 0x0400,
  DIGITS_ONLY: 0x0500,
  IO: 0x0600,
  SIGNED_NUMERIC: 0x0700,
} as const;

/**
 * Right adjust / mandatory fill values, FFW bits 13-15. SC30-3533-04 contradicts itself here: Table
 * 15-6 gives 101 = zero fill and 110 = blank fill, Table 15-7 the reverse. Table 15-6 is followed,
 * as tn5250 does (TN5250_FIELD_RIGHT_ZERO 0x0005, TN5250_FIELD_RIGHT_BLANK 0x0006).
 */
export const FFW_ADJUST = {
  NONE: 0x0000,
  RIGHT_ZERO: 0x0005,
  RIGHT_BLANK: 0x0006,
  MANDATORY_FILL: 0x0007,
} as const;

/** Write To Display control character, byte 0 bits 0-2 (SC30-3533-04 Table 15-2, column positions read from the scan's word layout). */
export const CC1 = {
  MASK: 0xe0,
  /** B'001': reset pending AID, lock keyboard. */
  LOCK: 0x20,
  /** B'010': and reset MDT flags in non-bypass fields. */
  RESET_MDT_NON_BYPASS: 0x40,
  /** B'011': and reset MDT flags in all fields. */
  RESET_MDT_ALL: 0x60,
  /** B'100': and null non-bypass fields with MDT on. */
  NULL_MODIFIED_NON_BYPASS: 0x80,
  /** B'101': reset non-bypass MDT flags, null all non-bypass fields. */
  RESET_MDT_NON_BYPASS_NULL_NON_BYPASS: 0xa0,
  /** B'110': reset non-bypass MDT flags, null non-bypass fields with MDT on. */
  RESET_MDT_NON_BYPASS_NULL_MODIFIED: 0xc0,
  /** B'111': reset all MDT flags, null all non-bypass fields. */
  RESET_MDT_ALL_NULL_NON_BYPASS: 0xe0,
} as const;

/** Write To Display control character, byte 1 (SC30-3533-04 Table 15-3; RFC 1205 section 5.2 for bit 1). */
export const CC2 = {
  /** Bit 1: the cursor does not move when the keyboard unlocks. */
  CURSOR_NO_MOVE: 0x40,
  RESET_BLINK: 0x20,
  SET_BLINK: 0x10,
  /** Bit 4: unlock the keyboard and reset pending AIDs. */
  UNLOCK: 0x08,
  ALARM: 0x04,
  MESSAGE_OFF: 0x02,
  MESSAGE_ON: 0x01,
} as const;

/** Bit of a non-colour field attribute that marks the attribute itself: bits 0-2 are B'001' (SC30-3533-04 Table 15-10). */
export const ATTRIBUTE_MASK = 0xe0;
export const ATTRIBUTE_ID = 0x20;
/** The normal (green) attribute (SC30-3533-04 Table 15-10). */
export const ATTRIBUTE_NORMAL = 0x20;

/** Whether a byte is a display attribute, X'20' to X'3F'. */
export function isAttribute(byte: number): boolean {
  return (byte & ATTRIBUTE_MASK) === ATTRIBUTE_ID;
}

/** Whether an attribute hides its field: bits 5, 6 and 7 all on (SC30-3533-04 Table 15-10 note). */
export function isNonDisplay(attribute: number): boolean {
  return isAttribute(attribute) && (attribute & 0x07) === 0x07;
}

export interface RecordHeader {
  recordType: number;
  /** The first flag byte, see HEADER_FLAG. */
  flags: number;
  opcode: number;
}

export type ParsedRecord = { header: RecordHeader; data: Buffer } | { error: string };

/** Splits one unframed record into its RFC 1205 header and the 5250 data that follows it. */
export function parseRecord(record: Buffer): ParsedRecord {
  if (record.length < HEADER_LENGTH) {
    return { error: `record of ${record.length} bytes is shorter than the ${HEADER_LENGTH}-byte header` };
  }
  const length = record.readUInt16BE(0);
  if (length !== record.length) {
    return { error: `record length field says ${length} bytes but the record has ${record.length}` };
  }
  const recordType = record.readUInt16BE(2);
  if (recordType !== RECORD_TYPE_GDS) {
    return { error: `record type 0x${hex(recordType, 4)} is not the display record type 0x12A0` };
  }
  const variableLength = record[FIXED_HEADER_LENGTH];
  if (variableLength < VARIABLE_HEADER_LENGTH || FIXED_HEADER_LENGTH + variableLength > record.length) {
    return { error: `variable header length ${variableLength} is not valid` };
  }
  return {
    header: { recordType, flags: record[7], opcode: record[9] },
    data: record.subarray(FIXED_HEADER_LENGTH + variableLength),
  };
}

/** A record with the RFC 1205 header in front of `data`, ready for Telnet framing. */
export function buildRecord(opcode: number, data: Buffer = Buffer.alloc(0), flags = 0): Buffer {
  const length = HEADER_LENGTH + data.length;
  if (length > MAX_RECORD_LENGTH) {
    throw new RangeError(`a record of ${length} bytes does not fit the 16-bit length field`);
  }
  const header = Buffer.from([length >> 8, length & 0xff, RECORD_TYPE_GDS >> 8, RECORD_TYPE_GDS & 0xff, 0, 0, VARIABLE_HEADER_LENGTH, flags, 0, opcode]);
  return Buffer.concat([header, data]);
}

/** A negative response: the ERR flag and the 4-byte code (RFC 1205 section 3, "ERR"; opcode as tn5250 sends it). */
export function buildNegativeResponse(code: number): Buffer {
  const data = Buffer.alloc(4);
  data.writeUInt32BE(code >>> 0);
  return buildRecord(OPCODE.NO_OP, data, HEADER_FLAG.ERR);
}

/** The display a Query reply describes. */
export interface QueryReplyOptions {
  /** Whether 27 x 132 is supported as well as 24 x 80. */
  wide: boolean;
}

/**
 * The 5250 Query reply, laid out as RFC 1205 section 5.3 gives it (length X'003A', 61 bytes with
 * the cursor address and AID). It declares a colour display with no enhanced user interface (byte
 * 53 and later zero), so the IBM i sends plain fields rather than windows, selection fields or
 * scroll bars. Sent with OPCODE.NO_OP, as in the RFC 1205 section 4.1 example.
 */
export function buildQueryReply(options: QueryReplyOptions): Buffer {
  const reply = Buffer.alloc(61);
  // 0-1 cursor row/column (zero), 2 inbound WSF AID, 3-4 length of the reply from byte 3.
  reply[2] = AID_QUERY_REPLY;
  reply.writeUInt16BE(0x003a, 3);
  reply[5] = STRUCTURED_FIELD_CLASS;
  reply[6] = STRUCTURED_FIELD_QUERY;
  // Flag byte: bit 0 on marks a Query reply.
  reply[7] = 0x80;
  // 8-9 controller hardware class: X'0600' "Other WSF or any other 5250 Emulator".
  reply.writeUInt16BE(0x0600, 8);
  // 10-12 controller code level, the RFC's example value (Version 1 Release 3.0); 13-28 reserved.
  reply[10] = 0x01;
  reply[11] = 0x03;
  reply[12] = 0x00;
  // 29 device type: 5250 display or emulation.
  reply[29] = 0x01;
  // 30-33 device type and 34-36 model, in EBCDIC. Digits (X'F0'-X'F9') and capital letters
  // (X'C1'-X'E9') are the same in every single-byte EBCDIC code page, so they are written directly.
  const device = options.wide ? [0xf3, 0xf4, 0xf7, 0xf7, 0xf0, 0xc6, 0xc3] : [0xf3, 0xf1, 0xf7, 0xf9, 0xf0, 0xf0, 0xf2];
  device.forEach((byte, i) => (reply[30 + i] = byte));
  // 37 keyboard: standard; 38 extended keyboard; 39 reserved; 40-43 serial number (none).
  reply[37] = 0x02;
  // 44-45 maximum number of input fields: 256.
  reply.writeUInt16BE(0x0100, 44);
  // 46-48 reserved. 49: no row 1/column 1 fields, Read MDT Alternate (bit 2) and Read Modified
  // Immediate Alternate (bit 7) supported; no PA keys, cursor select, MC/TD orders or transparent fields.
  reply[49] = 0x21;
  // 50: bits 0-3 B'0001' 24 x 80 or B'0011' 24 x 80 and 27 x 132; bits 6-7 B'01' colour.
  reply[50] = options.wide ? 0x31 : 0x11;
  // 51 reserved, 52 no DBCS, 53 no graphics and no enhanced interface, 54-60 reserved.
  return buildRecord(OPCODE.NO_OP, reply);
}

/** A problem that stops processing the rest of a data stream. */
export interface StreamError {
  message: string;
  /** The negative response to send the IBM i, when the manual names one. */
  code?: number;
}

export type Order =
  | { kind: "data"; bytes: Buffer }
  | { kind: "sba" | "ic" | "mc"; row: number; column: number }
  | { kind: "ra"; row: number; column: number; byte: number }
  | { kind: "ea"; row: number; column: number; types: number[] }
  | { kind: "soh"; header: Buffer }
  | { kind: "td"; bytes: Buffer }
  | { kind: "wea"; type: number; attribute: number }
  | { kind: "sf"; ffw?: number; fcws: number[]; attribute: number; length: number }
  | { kind: "wdsf"; type: number; name: string };

export type Command =
  | { kind: "clearUnit" }
  | { kind: "clearUnitAlternate"; parameter: number }
  | { kind: "clearFormatTable" }
  | { kind: "writeToDisplay"; cc1: number; cc2: number; orders: Order[] }
  | { kind: "writeErrorCode"; window?: { start: number; end: number }; cursor?: { row: number; column: number }; bytes: Buffer }
  | { kind: "read"; command: number; cc1: number; cc2: number }
  | { kind: "readImmediate"; command: number }
  | { kind: "readScreen" }
  | { kind: "saveScreen" }
  | { kind: "restoreScreen" }
  | { kind: "roll"; down: boolean; lines: number; top: number; bottom: number }
  | { kind: "query" }
  | { kind: "unsupported"; what: string; code?: number };

export interface ParsedStream {
  commands: Command[];
  error?: StreamError;
}

/** Orders whose code is below X'20' (SC30-3533-04 Table 15-4). */
const ORDER_CODES = new Set<number>(Object.values(ORDER));
/** Bytes below X'20' that are data, not orders (SC30-3533-04 "Data Characters"): null, DUP, field mark, SO, SI. */
const CONTROL_DATA = new Set([0x00, 0x1c, 0x1e, 0x0e, 0x0f]);

/** Splits the 5250 data of one record into commands and their orders. */
export function parseStream(data: Buffer): ParsedStream {
  const commands: Command[] = [];
  const reader = new Reader(data);
  while (!reader.done()) {
    const escape = reader.byte();
    if (escape !== ESC) {
      return { commands, error: { message: `expected an escape (0x04) at offset ${reader.offset - 1}, found 0x${hex(escape)}`, code: NEGATIVE_RESPONSE.NO_ESCAPE } };
    }
    if (reader.done()) {
      return { commands, error: premature("a command after the escape") };
    }
    const code = reader.byte();
    const result = parseCommand(code, reader);
    if ("error" in result) {
      return { commands, error: result.error };
    }
    commands.push(result.command);
    if (result.command.kind === "unsupported") {
      // The length of what follows is unknown, so nothing after it can be trusted.
      return { commands };
    }
  }
  return { commands };
}

type CommandResult = { command: Command } | { error: StreamError };

function parseCommand(code: number, reader: Reader): CommandResult {
  switch (code) {
    case COMMAND.CLEAR_UNIT:
      return { command: { kind: "clearUnit" } };
    case COMMAND.CLEAR_UNIT_ALTERNATE:
      return reader.has(1) ? { command: { kind: "clearUnitAlternate", parameter: reader.byte() } } : { error: premature("the CLEAR UNIT ALTERNATE parameter") };
    case COMMAND.CLEAR_FORMAT_TABLE:
      return { command: { kind: "clearFormatTable" } };
    case COMMAND.WRITE_TO_DISPLAY:
      return parseWriteToDisplay(reader);
    case COMMAND.WRITE_ERROR_CODE:
    case COMMAND.WRITE_ERROR_CODE_TO_WINDOW:
      return parseWriteErrorCode(code, reader);
    case COMMAND.READ_INPUT_FIELDS:
    case COMMAND.READ_MDT_FIELDS:
    case COMMAND.READ_MDT_ALTERNATE:
      return reader.has(2) ? { command: { kind: "read", command: code, cc1: reader.byte(), cc2: reader.byte() } } : { error: premature("the read command's control characters") };
    case COMMAND.READ_IMMEDIATE:
    case COMMAND.READ_MODIFIED_IMMEDIATE_ALTERNATE:
      return { command: { kind: "readImmediate", command: code } };
    case COMMAND.READ_SCREEN:
      return { command: { kind: "readScreen" } };
    case COMMAND.SAVE_SCREEN:
      return { command: { kind: "saveScreen" } };
    case COMMAND.RESTORE_SCREEN:
      return { command: { kind: "restoreScreen" } };
    case COMMAND.ROLL: {
      if (!reader.has(3)) {
        return { error: premature("the ROLL parameters") };
      }
      const direction = reader.byte();
      return { command: { kind: "roll", down: (direction & 0x80) !== 0, lines: direction & 0x1f, top: reader.byte(), bottom: reader.byte() } };
    }
    case COMMAND.WRITE_STRUCTURED_FIELD:
      return parseWriteStructuredField(reader);
    default: {
      const name = UNSUPPORTED_COMMANDS[code];
      return {
        command: { kind: "unsupported", what: name ? `command ${name}` : `unknown command 0x${hex(code)}`, code: NEGATIVE_RESPONSE.INVALID_COMMAND },
      };
    }
  }
}

function parseWriteToDisplay(reader: Reader): CommandResult {
  if (!reader.has(2)) {
    return { error: premature("the WRITE TO DISPLAY control characters") };
  }
  const cc1 = reader.byte();
  const cc2 = reader.byte();
  const orders: Order[] = [];
  while (!reader.done() && reader.peek() !== ESC) {
    const start = reader.offset;
    const code = reader.peek();
    if (!ORDER_CODES.has(code)) {
      if (code < ATTRIBUTE_ID && !CONTROL_DATA.has(code)) {
        return { error: { message: `unknown order 0x${hex(code)} at offset ${start}` } };
      }
      // A run of data characters up to the next order or escape.
      let end = start;
      while (end < reader.length && isDataByte(reader.at(end))) {
        end++;
      }
      orders.push({ kind: "data", bytes: reader.take(end - start) });
      continue;
    }
    reader.byte();
    const order = parseOrder(code, reader);
    if ("error" in order) {
      return order;
    }
    orders.push(order.order);
  }
  return { command: { kind: "writeToDisplay", cc1, cc2, orders } };
}

function isDataByte(byte: number): boolean {
  return byte >= ATTRIBUTE_ID || CONTROL_DATA.has(byte);
}

function parseOrder(code: number, reader: Reader): { order: Order } | { error: StreamError } {
  switch (code) {
    case ORDER.SBA:
    case ORDER.IC:
    case ORDER.MC: {
      if (!reader.has(2)) {
        return { error: premature("an order's row and column") };
      }
      const kind = code === ORDER.SBA ? "sba" : code === ORDER.IC ? "ic" : "mc";
      return { order: { kind, row: reader.byte(), column: reader.byte() } };
    }
    case ORDER.RA:
      return reader.has(3) ? { order: { kind: "ra", row: reader.byte(), column: reader.byte(), byte: reader.byte() } } : { error: premature("the REPEAT TO ADDRESS parameters") };
    case ORDER.EA: {
      if (!reader.has(3)) {
        return { error: premature("the ERASE TO ADDRESS parameters") };
      }
      const row = reader.byte();
      const column = reader.byte();
      // The length counts itself and the attribute types after it: 2 to 5.
      const length = reader.byte();
      if (length < 2 || length > 5) {
        return { error: { message: `ERASE TO ADDRESS length ${length} is not 2 to 5`, code: NEGATIVE_RESPONSE.INVALID_EXTENDED_ATTRIBUTE_TYPE } };
      }
      if (!reader.has(length - 1)) {
        return { error: premature("the ERASE TO ADDRESS attribute types") };
      }
      return { order: { kind: "ea", row, column, types: [...reader.take(length - 1)] } };
    }
    case ORDER.SOH: {
      if (!reader.has(1)) {
        return { error: premature("the START OF HEADER length") };
      }
      const length = reader.byte();
      if (length < 1 || length > 7) {
        return { error: { message: `START OF HEADER length ${length} is not 1 to 7`, code: NEGATIVE_RESPONSE.INVALID_HEADER_LENGTH } };
      }
      if (!reader.has(length)) {
        return { error: premature("the START OF HEADER data") };
      }
      return { order: { kind: "soh", header: reader.take(length) } };
    }
    case ORDER.TD: {
      if (!reader.has(2)) {
        return { error: premature("the TRANSPARENT DATA length") };
      }
      const length = reader.word();
      if (!reader.has(length)) {
        return { error: premature(`${length} bytes of transparent data`) };
      }
      return { order: { kind: "td", bytes: reader.take(length) } };
    }
    case ORDER.WEA:
      return reader.has(2) ? { order: { kind: "wea", type: reader.byte(), attribute: reader.byte() } } : { error: premature("the WRITE EXTENDED ATTRIBUTE parameters") };
    case ORDER.SF:
      return parseStartOfField(reader);
    case ORDER.WDSF: {
      // LL counts itself; the class and type follow it (SC30-3533-04 Table 15-12).
      if (!reader.has(4)) {
        return { error: premature("the WDSF structured field header") };
      }
      const length = reader.word();
      if (length < 4 || !reader.has(length - 2)) {
        return { error: { message: `WDSF structured field length ${length} is not valid`, code: NEGATIVE_RESPONSE.STRUCTURED_FIELD_LENGTH } };
      }
      const body = reader.take(length - 2);
      const type = body[1];
      return { order: { kind: "wdsf", type, name: WDSF_TYPES[type] ?? `type 0x${hex(type)}` } };
    }
    default:
      return { error: { message: `unknown order 0x${hex(code)}` } };
  }
}

function parseStartOfField(reader: Reader): { order: Order } | { error: StreamError } {
  if (!reader.has(1)) {
    return { error: premature("the START OF FIELD parameters") };
  }
  let ffw: number | undefined;
  const fcws: number[] = [];
  if ((reader.peek() & 0xc0) === 0x40) {
    if (!reader.has(2)) {
      return { error: premature("the field format word") };
    }
    ffw = reader.word();
    // Field control words have bits 0-1 B'10' (SC30-3533-04 Table 15-8).
    while (reader.has(1) && (reader.peek() & 0xc0) === 0x80) {
      if (!reader.has(2)) {
        return { error: premature("a field control word") };
      }
      fcws.push(reader.word());
    }
  }
  if (!reader.has(3)) {
    return { error: premature("the field attribute and length") };
  }
  const attribute = reader.byte();
  if (!isAttribute(attribute)) {
    return { error: { message: `START OF FIELD attribute 0x${hex(attribute)} is not X'20' to X'3F'`, code: NEGATIVE_RESPONSE.INVALID_FIELD_ATTRIBUTE } };
  }
  return { order: { kind: "sf", ffw, fcws, attribute, length: reader.word() } };
}

function parseWriteErrorCode(code: number, reader: Reader): CommandResult {
  let window: { start: number; end: number } | undefined;
  if (code === COMMAND.WRITE_ERROR_CODE_TO_WINDOW) {
    if (!reader.has(2)) {
      return { error: premature("the error window columns") };
    }
    window = { start: reader.byte(), end: reader.byte() };
  }
  let cursor: { row: number; column: number } | undefined;
  if (reader.has(3) && reader.peek() === ORDER.IC) {
    reader.byte();
    cursor = { row: reader.byte(), column: reader.byte() };
  }
  // The message runs to the next escape or the end of the data.
  let end = reader.offset;
  while (end < reader.length && reader.at(end) !== ESC) {
    end++;
  }
  const bytes = reader.take(end - reader.offset);
  if (!cursor && bytes.length === 0) {
    return { error: premature("WRITE ERROR CODE data") };
  }
  return { command: { kind: "writeErrorCode", window, cursor, bytes } };
}

function parseWriteStructuredField(reader: Reader): CommandResult {
  // WSF is the last command, so its structured fields run to the end of the data.
  let query = false;
  const unsupported: string[] = [];
  while (!reader.done()) {
    if (!reader.has(4)) {
      return { error: { message: "structured field shorter than its 4-byte header", code: NEGATIVE_RESPONSE.STRUCTURED_FIELD_LENGTH } };
    }
    const length = reader.word();
    if (length < 4 || !reader.has(length - 2)) {
      return { error: { message: `structured field length ${length} is not valid`, code: NEGATIVE_RESPONSE.STRUCTURED_FIELD_LENGTH } };
    }
    const body = reader.take(length - 2);
    if (body[0] === STRUCTURED_FIELD_CLASS && body[1] === STRUCTURED_FIELD_QUERY) {
      query = true;
    } else {
      unsupported.push(`structured field class 0x${hex(body[0])} type 0x${hex(body[1])}`);
    }
  }
  if (unsupported.length > 0) {
    return { command: { kind: "unsupported", what: unsupported.join(", "), code: NEGATIVE_RESPONSE.STRUCTURED_FIELD_CLASS_OR_TYPE } };
  }
  return query ? { command: { kind: "query" } } : { error: premature("a structured field") };
}

function premature(what: string): StreamError {
  return { message: `data stream ends before ${what}`, code: NEGATIVE_RESPONSE.PREMATURE_END };
}

export function hex(value: number, digits = 2): string {
  return value.toString(16).toUpperCase().padStart(digits, "0");
}

/** A bounds-checked cursor over the data; callers check `has` before reading. */
class Reader {
  offset = 0;
  constructor(private readonly data: Buffer) {}
  get length(): number {
    return this.data.length;
  }
  done(): boolean {
    return this.offset >= this.data.length;
  }
  has(count: number): boolean {
    return this.offset + count <= this.data.length;
  }
  peek(): number {
    return this.data[this.offset];
  }
  at(index: number): number {
    return this.data[index];
  }
  byte(): number {
    return this.data[this.offset++];
  }
  word(): number {
    const value = this.data.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }
  take(count: number): Buffer {
    const bytes = this.data.subarray(this.offset, this.offset + count);
    this.offset += count;
    return bytes;
  }
}
