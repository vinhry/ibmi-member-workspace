import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildNegativeResponse,
  buildQueryReply,
  buildRecord,
  HEADER_FLAG,
  NEGATIVE_RESPONSE,
  OPCODE,
  parseRecord,
  parseStream,
} from "../tn5250/dataStream";

const bytes = (hex: string) => Buffer.from(hex.replace(/\s+/g, ""), "hex");

describe("parseRecord", () => {
  it("reads the header of RFC 1205's Turn On Message Light example", () => {
    // RFC 1205 section 3: 000A 12A0 0000 04 0000 0B, IAC EOR already removed.
    const parsed = parseRecord(bytes("000A 12A0 0000 04 0000 0B"));
    assert.ok("header" in parsed);
    assert.deepEqual(parsed.header, { recordType: 0x12a0, flags: 0, opcode: OPCODE.MESSAGE_LIGHT_ON });
    assert.equal(parsed.data.length, 0);
  });

  it("returns the 5250 data after the header", () => {
    // RFC 1205 section 4.1: the Query command after a Put/Get header.
    const parsed = parseRecord(bytes("0011 12A0 0000 04 0000 03 04F3 0005 D970 00"));
    assert.ok("data" in parsed);
    assert.equal(parsed.header.opcode, OPCODE.PUT_GET);
    assert.deepEqual([...parsed.data], [0x04, 0xf3, 0x00, 0x05, 0xd9, 0x70, 0x00]);
  });

  it("refuses short records, wrong lengths, other record types and bad variable header lengths", () => {
    const error = (record: Buffer) => {
      const parsed = parseRecord(record);
      assert.ok("error" in parsed, `${record.toString("hex")} should be refused`);
      return parsed.error;
    };
    // Shorter than the 10-byte header.
    assert.match(error(bytes("0006 12A0 0000")), /shorter than the 10-byte header/);
    // Logical record length (RFC 1205 section 3) says 0x0B but 10 bytes arrived.
    assert.match(error(bytes("000B 12A0 0000 04 0000 0B")), /says 11 bytes but the record has 10/);
    // Record type must be the GDS type 0x12A0.
    assert.match(error(bytes("000A 12A1 0000 04 0000 0B")), /record type 0x12A1/);
    // The variable header is at least 4 bytes.
    assert.match(error(bytes("000A 12A0 0000 03 0000 0B")), /variable header length 3/);
  });
});

describe("buildRecord", () => {
  it("builds RFC 1205's Cancel Invite record", () => {
    // RFC 1205 section 4.2: 000A12A0 00000400 000A.
    assert.deepEqual(buildRecord(OPCODE.CANCEL_INVITE), bytes("000A 12A0 0000 04 0000 0A"));
  });

  it("puts the System Request flag in the first flag byte", () => {
    // RFC 1205 section 4.3: 000A12A0 00000404 0000.
    assert.deepEqual(buildRecord(OPCODE.NO_OP, Buffer.alloc(0), HEADER_FLAG.SRQ), bytes("000A 12A0 0000 04 0400 00"));
  });

  it("round trips through parseRecord", () => {
    const record = buildRecord(OPCODE.PUT_GET, bytes("0501F1"));
    const parsed = parseRecord(record);
    assert.ok("data" in parsed);
    assert.equal(parsed.header.opcode, OPCODE.PUT_GET);
    assert.deepEqual([...parsed.data], [0x05, 0x01, 0xf1]);
  });

  it("builds a negative response with the ERR flag and the 4-byte code", () => {
    // RFC 1205 section 3, ERR: the negative response code follows the opcode.
    assert.deepEqual(buildNegativeResponse(NEGATIVE_RESPONSE.INVALID_ADDRESS), bytes("000E 12A0 0000 04 8000 00 10050122"));
  });
});

describe("buildQueryReply", () => {
  it("lays out a 24 x 80 3179-2 colour display without enhanced interface support", () => {
    // RFC 1205 section 5.3 layout, same length as its section 4.1 example (0x47 bytes).
    const expected = bytes(`
      0047 12A0 0000 04 0000 00
      0000 88 003A D9 70 80
      0600 010300
      00000000 00000000 00000000 00000000
      01 F3F1F7F9 F0F0F2
      02 00 00 00000000 0100 000000
      21 11 00 00 00
      00000000 000000`);
    assert.deepEqual(buildQueryReply({ wide: false }), expected);
  });

  it("declares 27 x 132 and device type 3477 for a wide display", () => {
    const reply = buildQueryReply({ wide: true });
    // Bytes 30-36 of the reply (offset 10 for the header): EBCDIC "3477" "0FC".
    assert.deepEqual([...reply.subarray(40, 47)], [0xf3, 0xf4, 0xf7, 0xf7, 0xf0, 0xc6, 0xc3]);
    // Byte 50: B'0011' (24 x 80 and 27 x 132), colour B'01'.
    assert.equal(reply[60], 0x31);
  });
});

describe("parseStream", () => {
  it("reads the Query command", () => {
    // ESC, WRITE STRUCTURED FIELD, LL 0005, class D9, type 70 (Query), flags 00.
    assert.deepEqual(parseStream(bytes("04F3 0005 D970 00")), { commands: [{ kind: "query" }] });
  });

  it("reads a Write To Display with its control characters and orders", () => {
    const { commands, error } = parseStream(
      bytes(`
        0440
        0411 0018
        01 03 000000
        11 0102 E2C9C7D5
        1D 4000 8101 24 000A
        13 0503
        02 0610 5C
        03 0705 02 00
        10 0003 FF0001
        14 0809
        12 0184
        15 0009 D951 8000 00 05 14
        0452 0000`),
    );
    assert.equal(error, undefined);
    assert.deepEqual(commands, [
      // Clear Unit.
      { kind: "clearUnit" },
      // WTD CC1 00, CC2 18 (set blinking cursor, unlock).
      {
        kind: "writeToDisplay",
        cc1: 0x00,
        cc2: 0x18,
        orders: [
          // SOH, 3 bytes.
          { kind: "soh", header: Buffer.from([0, 0, 0]) },
          // SBA row 1 column 2, then "SIGN" as data.
          { kind: "sba", row: 1, column: 2 },
          { kind: "data", bytes: bytes("E2C9C7D5") },
          // SF with FFW 4000 (alpha shift), FCW 8101, attribute 24, length 10.
          { kind: "sf", ffw: 0x4000, fcws: [0x8101], attribute: 0x24, length: 10 },
          // IC row 5 column 3.
          { kind: "ic", row: 5, column: 3 },
          // RA to row 6 column 16 with "*".
          { kind: "ra", row: 6, column: 16, byte: 0x5c },
          // EA to row 7 column 5, length 2, type 00 (display screen).
          { kind: "ea", row: 7, column: 5, types: [0] },
          // TD of 3 bytes, any values allowed.
          { kind: "td", bytes: bytes("FF0001") },
          // MC row 8 column 9.
          { kind: "mc", row: 8, column: 9 },
          // WEA type 01 (extended primary), attribute 84.
          { kind: "wea", type: 0x01, attribute: 0x84 },
          // WDSF CREATE WINDOW (type 51), skipped by its length.
          { kind: "wdsf", type: 0x51, name: "create window" },
        ],
      },
      // Read MDT Fields, CC 0000.
      { kind: "read", command: 0x52, cc1: 0, cc2: 0 },
    ]);
  });

  it("reads an output-only Start of Field: the attribute, then the length", () => {
    // SF, attribute 22 (white), length 0005.
    const { commands } = parseStream(bytes("0411 0000 1D 22 0005"));
    assert.deepEqual(commands, [{ kind: "writeToDisplay", cc1: 0, cc2: 0, orders: [{ kind: "sf", ffw: undefined, fcws: [], attribute: 0x22, length: 5 }] }]);
  });

  it("stops with the negative response the manual names", () => {
    const failure = (hex: string) => parseStream(bytes(hex)).error;
    // No escape where a command should start.
    assert.equal(failure("40")?.code, NEGATIVE_RESPONSE.NO_ESCAPE);
    // SBA cut short: premature end of the data stream.
    assert.equal(failure("0411 0000 11 01")?.code, NEGATIVE_RESPONSE.PREMATURE_END);
    // TD promises 5 bytes and has 2.
    assert.equal(failure("0411 0000 10 0005 C1C2")?.code, NEGATIVE_RESPONSE.PREMATURE_END);
    // SOH length 0 is not valid (1 to 7).
    assert.equal(failure("0411 0000 01 00")?.code, NEGATIVE_RESPONSE.INVALID_HEADER_LENGTH);
    // SF attribute must be X'20'-X'3F'.
    assert.equal(failure("0411 0000 1D 4000 41 0005")?.code, NEGATIVE_RESPONSE.INVALID_FIELD_ATTRIBUTE);
    // Structured field length shorter than its header.
    assert.equal(failure("04F3 0002 D970")?.code, NEGATIVE_RESPONSE.STRUCTURED_FIELD_LENGTH);
    // WTD without its control characters.
    assert.equal(failure("0411 00")?.code, NEGATIVE_RESPONSE.PREMATURE_END);
  });

  it("keeps the commands before an error", () => {
    const { commands, error } = parseStream(bytes("0440 0411 0000 13 05"));
    assert.deepEqual(commands, [{ kind: "clearUnit" }]);
    assert.match(error?.message ?? "", /ends before/);
  });

  it("names unsupported commands and structured fields and stops there", () => {
    // READ SCREEN WITH EXTENDED ATTRIBUTES (X'64'), then a Clear Unit that is not reached.
    assert.deepEqual(parseStream(bytes("0464 0440")).commands, [
      { kind: "unsupported", what: "command READ SCREEN WITH EXTENDED ATTRIBUTES", code: NEGATIVE_RESPONSE.INVALID_COMMAND },
    ]);
    // 5250 QUERY STATION STATE (class D9, type 72).
    assert.deepEqual(parseStream(bytes("04F3 0006 D972 0000")).commands, [
      { kind: "unsupported", what: "structured field class 0xD9 type 0x72", code: NEGATIVE_RESPONSE.STRUCTURED_FIELD_CLASS_OR_TYPE },
    ]);
  });

  it("reads Write Error Code with its optional insert cursor", () => {
    // WRITE ERROR CODE, IC row 24 column 2, attribute 22, "A", attribute 27.
    assert.deepEqual(parseStream(bytes("0421 13 1802 22 C1 27")).commands, [
      { kind: "writeErrorCode", window: undefined, cursor: { row: 24, column: 2 }, bytes: bytes("22C127") },
    ]);
  });
});
