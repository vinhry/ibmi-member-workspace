import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildNegativeResponse, buildQueryReply, NEGATIVE_RESPONSE, OPCODE } from "../tn5250/dataStream";
import { codecFor } from "../tn5250/ebcdic";
import { type EditResult, Screen } from "../tn5250/screen";

const ccsid37 = codecFor(37);
if (!ccsid37) {
  throw new Error("CCSID 37 codec missing");
}
const codec = ccsid37;

/** A host record: the RFC 1205 header (length, 12A0, reserved, 04, flags 0000, opcode) and the 5250 data in hex. */
function host(opcode: number, hex: string): Buffer {
  const data = Buffer.from(hex.replace(/\s+/g, ""), "hex");
  const length = 10 + data.length;
  return Buffer.concat([Buffer.from([length >> 8, length & 0xff, 0x12, 0xa0, 0x00, 0x00, 0x04, 0x00, 0x00, opcode]), data]);
}

/** The 5250 data of a record built by the screen, after its 10-byte header. */
const dataOf = (record: Buffer | undefined) => [...(record ?? Buffer.alloc(0)).subarray(10)];

function ok(result: EditResult): Buffer | undefined {
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result.ok ? result.record : undefined;
}

function refused(result: EditResult, reason: RegExp): void {
  assert.ok(!result.ok, "should be refused");
  if (!result.ok) {
    assert.match(result.reason, reason);
  }
}

function includes(haystack: number[], needle: number[]): boolean {
  return haystack.some((_, i) => needle.every((byte, j) => haystack[i + j] === byte));
}

/** A sign-on style screen: a title, a user field and a non-display password field, waiting on Read MDT. */
function signOn(read = "0452 0000"): Screen {
  const screen = new Screen(codec);
  const result = screen.apply(
    host(
      OPCODE.PUT_GET,
      `0440
       0411 0008
       11 0102 E2C9C7D5
       11 0509 1D 4000 24 000A
       11 0609 1D 4000 27 000A
       13 050A
       ${read}`,
    ),
  );
  // Clear Unit; WTD with CC2 unlock; SBA 1,2 "SIGN"; SF at 5,9 (FFW alpha shift, underline, 10 long);
  // SF at 6,9 (attribute X'27' non-display); IC 5,10; then the read command.
  assert.equal(result.error, undefined);
  return screen;
}

/** Fields of every kind on rows 2-12, each SF at column 1 so the field starts in column 2, waiting on Read MDT. */
function editingScreen(): Screen {
  const screen = new Screen(codec);
  const result = screen.apply(
    host(
      OPCODE.PUT_GET,
      `0440 0411 0008
       11 0201 1D 6000 20 0005
       11 0301 1D 4300 20 0005
       11 0401 1D 4500 20 0005
       11 0501 1D 4020 20 0005
       11 0601 1D 4305 20 0005
       11 0701 1D 4306 20 0005
       11 0801 1D 4700 20 0005
       11 0901 1D 4008 20 0003
       11 0A01 1D 4007 20 0003
       11 0B01 1D 4080 20 0002
       11 0C01 1D 4040 20 0002
       0452 0000`,
    ),
  );
  // FFWs (SC30-3533-04 Table 15-6): 1 bypass, 2 numeric only, 3 digits only, 4 monocase, 5 numeric
  // only right adjust zero fill, 6 numeric only right adjust blank fill, 7 signed numeric,
  // 8 mandatory enter, 9 mandatory fill, 10 auto enter, 11 field exit required.
  assert.equal(result.error, undefined);
  return screen;
}

describe("Screen output from the IBM i", () => {
  it("writes text, fields and the cursor from a Write To Display", () => {
    const screen = signOn();
    assert.equal(screen.rows, 24);
    assert.equal(screen.columns, 80);
    assert.equal(screen.toText().split("\n")[0], "01  SIGN");
    assert.equal(screen.toText().split("\n").length, 24);
    // The IC order sets home; the unlock moves the cursor there (SC30-3533-04 Table 15-3 note 3d).
    assert.deepEqual(screen.cursor, { row: 5, column: 10 });
    assert.equal(screen.keyboardLocked, false);
    assert.equal(screen.readPending, true);
    const [user, password] = screen.fields();
    assert.deepEqual(
      { id: user.id, row: user.row, column: user.column, length: user.length, value: user.value, nonDisplay: user.nonDisplay, shift: user.shift },
      { id: 1, row: 5, column: 10, length: 10, value: "", nonDisplay: false, shift: "alphaShift" },
    );
    assert.equal(password.nonDisplay, true);
    assert.deepEqual(screen.cell(5, 10)?.attribute, { color: "green", reverse: false, underline: true, blink: false, columnSeparator: false, highIntensity: false, nonDisplay: false });
    assert.equal(screen.cell(5, 10)?.field, 1);
    assert.equal(screen.cell(25, 1), undefined);
  });

  it("repeats a character with RA and erases with EA", () => {
    const screen = new Screen(codec);
    // WTD; SBA 2,1; RA to 2,5 with "X" (E7); EA from 2,6 is invalid so first SBA 2,2; EA to 2,3 length 2 type 00.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 0201 02 0205 E7 11 0202 03 0203 02 00"));
    assert.equal(screen.toText().split("\n")[1], "02 X  XX");
    // RA to an address before the current one is a parameter error.
    const result = screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 0305 02 0301 E7"));
    assert.deepEqual(result.responses, [buildNegativeResponse(NEGATIVE_RESPONSE.ADDRESS_BEFORE_CURRENT)]);
  });

  it("keeps a field that wraps from one row to the next", () => {
    const screen = new Screen(codec);
    // WTD CC2 unlock; SBA 1,75; SF alpha shift, attribute X'20', length 10: row 1 columns 76-80 and row 2 columns 1-5.
    screen.apply(host(OPCODE.PUT_GET, "0411 0008 11 014B 1D 4000 20 000A 0452 0000"));
    const [field] = screen.fields();
    assert.deepEqual([field.row, field.column, field.length], [1, 76, 10]);
    ok(screen.setField(1, "ABCDEFGHIJ"));
    const lines = screen.toText().split("\n");
    assert.ok(lines[0].endsWith("ABCDE"));
    assert.equal(lines[1], "02 FGHIJ");
    // The ending attribute written after the field (row 2 column 6) is X'20'.
    assert.equal(screen.cell(2, 6)?.char, " ");
    const record = ok(screen.aid("ENTER"));
    // Read MDT: cursor 1,76, AID Enter, SBA 1,76 and the ten letters.
    assert.deepEqual(dataOf(record), [0x01, 0x4c, 0xf1, 0x11, 0x01, 0x4c, ...Buffer.from("C1C2C3C4C5C6C7C8C9D1", "hex")]);
  });

  it("answers the Query with the Query reply", () => {
    // RFC 1205 section 4.1: ESC, WSF, LL 0005, D9 70 00.
    const screen = new Screen(codec);
    assert.deepEqual(screen.apply(host(OPCODE.PUT_GET, "04F3 0005 D970 00")).responses, [buildQueryReply({ wide: false })]);
    const wide = new Screen(codec, { wide: true });
    assert.deepEqual(wide.apply(host(OPCODE.PUT_GET, "04F3 0005 D970 00")).responses, [buildQueryReply({ wide: true })]);
  });

  it("switches to 27 x 132 with Clear Unit Alternate and back with Clear Unit", () => {
    const screen = new Screen(codec, { wide: true });
    // CLEAR UNIT ALTERNATE with parameter X'00' (SC30-3533-04).
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0420 00 0411 0000 111B84 C8C5D3D3D6"));
    assert.deepEqual([screen.rows, screen.columns], [27, 132]);
    assert.equal(screen.toText().split("\n").length, 27);
    // SBA 27,132 then 5 letters would run past the end.
    assert.match(screen.errors.at(-1) ?? "", /past the end/);
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0440"));
    assert.deepEqual([screen.rows, screen.columns], [24, 80]);
  });

  it("refuses 27 x 132 on a 24 x 80 display with a negative response", () => {
    const screen = new Screen(codec);
    const result = screen.apply(host(OPCODE.OUTPUT_ONLY, "0420 00"));
    assert.deepEqual(result.responses, [buildNegativeResponse(NEGATIVE_RESPONSE.INVALID_COMMAND)]);
    assert.match(result.error ?? "", /unsupported: 27 x 132/);
    assert.equal(screen.columns, 80);
    // Parameters other than X'00' and X'80' are invalid.
    assert.deepEqual(screen.apply(host(OPCODE.OUTPUT_ONLY, "0420 01")).responses, [buildNegativeResponse(NEGATIVE_RESPONSE.INVALID_CLEAR_UNIT_ALTERNATE)]);
  });

  it("records an unsupported WDSF and goes on with the rest of the Write To Display", () => {
    const screen = new Screen(codec);
    // WDSF CREATE WINDOW (LL 0009, class D9, type 51, flags, reserved, depth 5, width 20), then SBA 1,1 "HELLO".
    const result = screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 15 0009 D951 8000 00 05 14 11 0101 C8C5D3D3D6"));
    assert.equal(result.error, undefined);
    assert.deepEqual(result.responses, []);
    assert.ok(screen.errors.includes("unsupported: WDSF create window, skipped"));
    assert.equal(screen.toText().split("\n")[0], "01 HELLO");
  });

  it("answers an unsupported structured field with a negative response", () => {
    const screen = new Screen(codec);
    // 5250 QUERY STATION STATE (D9 72).
    const result = screen.apply(host(OPCODE.PUT_GET, "04F3 0006 D972 0000"));
    assert.deepEqual(result.responses, [buildNegativeResponse(NEGATIVE_RESPONSE.STRUCTURED_FIELD_CLASS_OR_TYPE)]);
    assert.match(result.error ?? "", /unsupported: structured field class 0xD9 type 0x72/);
  });

  it("returns an error for malformed and truncated records and stays usable", () => {
    const screen = signOn();
    const before = screen.toText();
    // Length field 0x20 on a 10-byte record.
    const bad = Buffer.from("002012A000000400000300", "hex").subarray(0, 10);
    const malformed = screen.apply(bad);
    assert.match(malformed.error ?? "", /malformed record/);
    assert.deepEqual(malformed.responses, []);
    assert.equal(screen.toText(), before);
    // WTD with an SBA missing its column: premature end.
    const truncated = screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 01"));
    assert.deepEqual(truncated.responses, [buildNegativeResponse(NEGATIVE_RESPONSE.PREMATURE_END)]);
    // SBA row 25 does not exist on 24 x 80.
    assert.deepEqual(screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 1901")).responses, [buildNegativeResponse(NEGATIVE_RESPONSE.INVALID_ADDRESS)]);
    // A field of 5 starting at row 24 column 80 runs past the end of the screen.
    assert.deepEqual(screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 184F 1D 4000 20 0005")).responses, [buildNegativeResponse(NEGATIVE_RESPONSE.FIELD_PAST_END)]);
    // An unknown opcode.
    assert.match(screen.apply(host(0x07, "")).error ?? "", /unknown opcode 0x07/);
    // Still usable: a good record applies.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 0301 C8C5D3D3D6"));
    assert.equal(screen.toText().split("\n")[2], "03 HELLO");
    assert.ok(screen.errors.length >= 5);
  });

  it("increases the revision on every change", () => {
    const screen = signOn();
    const first = screen.revision;
    ok(screen.type("A"));
    assert.ok(screen.revision > first);
    const second = screen.revision;
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000"));
    assert.ok(screen.revision > second);
  });

  it("answers Read Screen with the buffer and Cancel Invite with Cancel Invite", () => {
    const screen = signOn();
    const [readScreen] = screen.apply(host(OPCODE.READ_SCREEN, "0462")).responses;
    assert.equal(readScreen[9], OPCODE.NO_OP);
    assert.equal(dataOf(readScreen).length, 24 * 80);
    // "SIGN" at row 1 column 2.
    assert.deepEqual(dataOf(readScreen).slice(1, 5), [0xe2, 0xc9, 0xc7, 0xd5]);
    // RFC 1205 section 4.2.
    assert.deepEqual(screen.apply(host(OPCODE.CANCEL_INVITE, "")).responses, [Buffer.from("000A12A000000400000A", "hex")]);
    assert.equal(screen.readPending, false);
  });

  it("turns the message light on and off", () => {
    const screen = new Screen(codec);
    screen.apply(host(OPCODE.MESSAGE_LIGHT_ON, ""));
    assert.equal(screen.messageWaiting, true);
    screen.apply(host(OPCODE.MESSAGE_LIGHT_OFF, ""));
    assert.equal(screen.messageWaiting, false);
  });

  it("rolls lines up within an area", () => {
    const screen = new Screen(codec);
    // Rows 2, 3, 4 hold A, B, C; ROLL up (bit 0 off) 1 line, rows 2 to 4.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 0201 C1 11 0301 C2 11 0401 C3 0423 01 02 04"));
    const lines = screen.toText().split("\n");
    assert.deepEqual(lines.slice(1, 4), ["02 B", "03 C", "04 C"]);
    assert.deepEqual(screen.apply(host(OPCODE.OUTPUT_ONLY, "0423 05 02 04")).responses, [buildNegativeResponse(NEGATIVE_RESPONSE.INVALID_ROLL)]);
  });

  it("shows Write Error Code on the error line until Reset", () => {
    const screen = signOn();
    // WRITE ERROR CODE: attribute 22, "HELLO", attribute 27.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0421 22 C8C5D3D3D6 27"));
    assert.equal(screen.message, " HELLO");
    assert.equal(screen.keyboardLocked, true);
    refused(screen.type("A"), /error state; press Reset/);
    ok(screen.key("reset"));
    assert.equal(screen.message, undefined);
    assert.equal(screen.toText().split("\n")[23], "24");
    ok(screen.type("A"));
  });
});

describe("Screen non-display fields", () => {
  it("masks what was typed in toText, fields and cell but sends it to the IBM i", () => {
    const screen = signOn();
    // Before typing, the field is masked too: nothing about it is revealed.
    assert.equal(screen.fields()[1].value, "**********");
    ok(screen.type("User"));
    ok(screen.key("tab"));
    assert.deepEqual(screen.cursor, { row: 6, column: 10 });
    ok(screen.type("secret"));
    const text = screen.toText();
    assert.ok(!text.includes("secret"));
    assert.equal(text.split("\n")[5], `06 ${" ".repeat(9)}${"*".repeat(10)}`);
    assert.equal(screen.fields()[1].value, "*".repeat(10));
    assert.equal(screen.fields()[1].modified, true);
    for (let column = 10; column <= 19; column++) {
      assert.equal(screen.cell(6, column)?.char, "*");
    }
    const record = ok(screen.aid("ENTER"));
    // Read MDT: cursor 6,16, Enter, SBA 5,10 "User", SBA 6,10 "secret".
    assert.deepEqual(dataOf(record), [0x06, 0x10, 0xf1, 0x11, 0x05, 0x0a, 0xe4, 0xa2, 0x85, 0x99, 0x11, 0x06, 0x0a, 0xa2, 0x85, 0x83, 0x99, 0x85, 0xa3]);
  });

  it("hides output text after a non-display attribute", () => {
    const screen = new Screen(codec);
    // Attribute X'27' then "HELLO" as plain data, then attribute X'20'.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0000 11 0101 27 C8C5D3D3D6 20 C1"));
    assert.equal(screen.toText().split("\n")[0], "01        A");
    assert.equal(screen.cell(1, 2)?.char, " ");
    assert.equal(screen.cell(1, 2)?.attribute.nonDisplay, true);
  });
});

describe("Screen editing", () => {
  it("refuses protected fields, values that are too long and characters the field does not take", () => {
    const screen = editingScreen();
    refused(screen.setField(1, "X"), /Field 1 is protected/);
    refused(screen.setField(2, "123456"), /holds 5 characters; the value has 6/);
    refused(screen.setField(2, "12A"), /"A" is not allowed; the field takes digits/);
    ok(screen.setField(2, "-1.5"));
    refused(screen.setField(3, "1,2"), /only the digits 0 to 9/);
    refused(screen.setField(99, "1"), /no input field 99/);
    // Monocase: letters go in as capitals (C1 C2 C3).
    ok(screen.setField(4, "abc"));
    assert.equal(screen.fields()[3].value, "ABC");
    assert.equal(screen.fields()[3].modified, true);
    refused(screen.setField(9, "AB"), /mandatory fill/);
    ok(screen.setField(9, "ABC"));
  });

  it("right-adjusts on Field Exit as the FFW asks, and Field- signs numeric fields", () => {
    const screen = editingScreen();
    // Zero fill (FFW bits 13-15 B'101').
    ok(screen.moveCursor(6, 2));
    ok(screen.type("42"));
    ok(screen.key("fieldExit"));
    assert.equal(screen.fields()[4].value, "00042");
    assert.deepEqual(screen.cursor, { row: 7, column: 2 });
    // Blank fill (B'110').
    ok(screen.type("42"));
    ok(screen.key("fieldExit"));
    assert.equal(screen.fields()[5].value, "   42");
    // Signed numeric: the last position is the sign; Field- puts a minus there.
    ok(screen.type("123"));
    ok(screen.key("fieldMinus"));
    assert.equal(screen.fields()[6].value, " 123-");
    // Field- in an alphanumeric field is refused.
    ok(screen.moveCursor(5, 2));
    refused(screen.key("fieldMinus"), /only allowed in numeric fields/);
    // Mandatory enter field 8 is still empty: Enter is refused and the cursor goes there.
    refused(screen.aid("ENTER"), /Field 8 is mandatory/);
    assert.deepEqual(screen.cursor, { row: 9, column: 2 });
    ok(screen.setField(8, "A"));
    const record = ok(screen.aid("ENTER"));
    // The signed field goes back without its sign and with the low digit's zone X'D' (SC30-3533-04 READ INPUT FIELDS).
    assert.ok(includes(dataOf(record), [0x11, 0x08, 0x02, 0x40, 0xf1, 0xf2, 0xd3]));
    // The right-adjusted fields as shown.
    assert.ok(includes(dataOf(record), [0x11, 0x06, 0x02, 0xf0, 0xf0, 0xf0, 0xf4, 0xf2]));
  });

  it("is all or nothing when typing, and keeps the cursor out of protected areas", () => {
    const screen = editingScreen();
    ok(screen.moveCursor(4, 2));
    refused(screen.type("12x"), /only the digits 0 to 9/);
    assert.equal(screen.fields()[2].value, "");
    assert.deepEqual(screen.cursor, { row: 4, column: 2 });
    ok(screen.moveCursor(1, 1));
    refused(screen.type("a"), /Row 1, column 1 is not in an input field/);
    refused(screen.moveCursor(25, 1), /outside the 24 x 80 screen/);
  });

  it("holds the cursor in a field exit required field until Field Exit", () => {
    const screen = editingScreen();
    ok(screen.moveCursor(12, 2));
    ok(screen.type("12"));
    assert.deepEqual(screen.cursor, { row: 12, column: 3 });
    refused(screen.type("3"), /needs Field Exit/);
    ok(screen.key("fieldExit"));
  });

  it("presses Enter when an auto enter field fills up", () => {
    const screen = editingScreen();
    ok(screen.setField(8, "A"));
    ok(screen.moveCursor(11, 2));
    const record = ok(screen.type("12"));
    assert.ok(record);
    assert.equal(dataOf(record)[2], 0xf1);
    assert.equal(screen.keyboardLocked, true);
  });

  it("moves between input fields with Tab and Back Tab, skipping bypass fields", () => {
    const screen = editingScreen();
    ok(screen.key("home"));
    assert.deepEqual(screen.cursor, { row: 3, column: 2 });
    ok(screen.key("tab"));
    assert.deepEqual(screen.cursor, { row: 4, column: 2 });
    ok(screen.key("backtab"));
    ok(screen.key("backtab"));
    assert.deepEqual(screen.cursor, { row: 12, column: 2 });
    ok(screen.type("1"));
    ok(screen.key("backtab"));
    assert.deepEqual(screen.cursor, { row: 12, column: 2 });
  });

  it("erases to the end of the field", () => {
    const screen = signOn();
    ok(screen.type("ABCDE"));
    ok(screen.moveCursor(5, 12));
    ok(screen.key("eraseEof"));
    assert.equal(screen.fields()[0].value, "AB");
    assert.deepEqual(screen.cursor, { row: 5, column: 12 });
  });
});

describe("Screen AID keys", () => {
  it("answers Read MDT with only the modified fields after SBAs", () => {
    const screen = signOn();
    ok(screen.type("User"));
    const record = ok(screen.aid("F3"));
    assert.equal(record?.[9], OPCODE.PUT_GET);
    // Cursor 5,14, AID F3 (X'33'), SBA 5,10, "User"; the password field is not modified.
    assert.deepEqual(dataOf(record), [0x05, 0x0e, 0x33, 0x11, 0x05, 0x0a, 0xe4, 0xa2, 0x85, 0x99]);
  });

  it("answers Read Input with every field in full, nulls as blanks", () => {
    const screen = signOn("0442 0000");
    ok(screen.type("User"));
    const record = ok(screen.aid("ENTER"));
    // Cursor 5,14, Enter, then field 1 (10 bytes) and field 2 (10 blanks), no SBAs.
    assert.deepEqual(dataOf(record), [0x05, 0x0e, 0xf1, 0xe4, 0xa2, 0x85, 0x99, ...Array(6).fill(0x40), ...Array(10).fill(0x40)]);
  });

  it("sends only the cursor and AID for keys that carry no data", () => {
    const screen = signOn();
    ok(screen.type("User"));
    // Help is X'F3' (SC30-3533-04 Table 16-1).
    assert.deepEqual(dataOf(ok(screen.aid("HELP"))), [0x05, 0x0e, 0xf3]);
  });

  it("locks the keyboard after an AID until the IBM i unlocks it", () => {
    const screen = signOn();
    ok(screen.aid("ROLL_UP"));
    assert.equal(screen.keyboardLocked, true);
    assert.equal(screen.readPending, false);
    refused(screen.type("A"), /locked until the IBM i unlocks it/);
    refused(screen.aid("ENTER"), /locked/);
    // WTD with CC2 X'08' (unlock).
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0008"));
    assert.equal(screen.keyboardLocked, false);
  });

  it("holds an AID pressed with no read pending and sends it when the read arrives", () => {
    const screen = new Screen(codec);
    // WTD CC2 unlock, no read.
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0411 0008"));
    const pressed = ok(screen.aid("ENTER"));
    assert.equal(pressed, undefined);
    const { responses } = screen.apply(host(OPCODE.INVITE, "0452 0000"));
    assert.deepEqual(responses.map(dataOf), [[0x01, 0x01, 0xf1]]);
  });

  it("sends System Request and Attention as header flags, even when locked", () => {
    const screen = new Screen(codec);
    assert.equal(screen.keyboardLocked, true);
    // RFC 1205 section 4.3: 000A12A0 00000404 0000.
    assert.deepEqual(ok(screen.aid("SYSREQ")), Buffer.from("000A12A0000004040000", "hex"));
    // ATN is bit 1 of the flags.
    assert.deepEqual(ok(screen.aid("ATTN")), Buffer.from("000A12A0000004400000", "hex"));
  });

  it("answers Read Immediate at once with every field and AID X'00'", () => {
    const screen = signOn();
    ok(screen.type("Us"));
    const [record] = screen.apply(host(OPCODE.READ_IMMEDIATE, "0472")).responses;
    assert.deepEqual(dataOf(record), [0x05, 0x0c, 0x00, 0xe4, 0xa2, ...Array(8).fill(0x40), ...Array(10).fill(0x40)]);
  });

  it("applies the read's first control character after answering it", () => {
    // Read MDT with CC1 X'40': reset MDT in non-bypass fields once the read is answered.
    const screen = signOn("0452 4000");
    ok(screen.type("User"));
    ok(screen.aid("ENTER"));
    assert.equal(screen.fields()[0].modified, false);
  });
});

describe("Screen save and restore", () => {
  it("rebuilds the screen, fields and cursor from its saved data", () => {
    const screen = signOn();
    ok(screen.type("User"));
    ok(screen.key("tab"));
    ok(screen.type("secret"));
    const text = screen.toText();
    const fields = screen.fields();
    const cursor = screen.cursor;
    const secret = [0xa2, 0x85, 0x83, 0x99, 0x85, 0xa3];
    // SAVE SCREEN (ESC X'02') with opcode Save Screen.
    const [saved] = screen.apply(host(OPCODE.SAVE_SCREEN, "0402")).responses;
    assert.equal(saved[9], OPCODE.SAVE_SCREEN);
    // The saved data starts with ESC RESTORE SCREEN (SC30-3533-04 SAVE SCREEN).
    assert.deepEqual(dataOf(saved).slice(0, 2), [0x04, 0x12]);
    // A non-display field's contents are not saved.
    assert.equal(includes(dataOf(saved), secret), false);
    // Another screen in between.
    screen.apply(host(OPCODE.PUT_GET, "0440 0411 0008 11 0101 C8C5D3D3D6"));
    assert.notEqual(screen.toText(), text);
    // RESTORE SCREEN with the saved data, opcode Restore Screen.
    const restored = screen.apply(host(OPCODE.RESTORE_SCREEN, Buffer.from(dataOf(saved)).toString("hex")));
    assert.equal(restored.error, undefined);
    assert.equal(screen.toText(), text);
    const after = screen.fields();
    assert.equal(after[0].value, fields[0].value);
    assert.equal(after[0].modified, true);
    assert.equal(after[1].modified, false);
    assert.deepEqual(screen.cursor, cursor);
    assert.equal(screen.keyboardLocked, false);
    // The IBM i sends a new read after restoring (RFC 1205 section 4.3); the user field goes back, the password does not.
    screen.apply(host(OPCODE.INVITE, "0452 0000"));
    const record = ok(screen.aid("ENTER"));
    assert.ok(includes(dataOf(record), [0x11, 0x05, 0x0a, 0xe4, 0xa2, 0x85, 0x99]));
    assert.equal(includes(dataOf(record), secret), false);
  });

  it("restores a 27 x 132 screen", () => {
    const screen = new Screen(codec, { wide: true });
    screen.apply(host(OPCODE.PUT_GET, "0420 00 0411 0008 11 1B01 C8C5D3D3D6"));
    const text = screen.toText();
    const [saved] = screen.apply(host(OPCODE.SAVE_SCREEN, "0402")).responses;
    screen.apply(host(OPCODE.OUTPUT_ONLY, "0440"));
    screen.apply(host(OPCODE.RESTORE_SCREEN, Buffer.from(dataOf(saved)).toString("hex")));
    assert.deepEqual([screen.rows, screen.columns], [27, 132]);
    assert.equal(screen.toText(), text);
  });
});
