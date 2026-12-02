import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { codecFor, DEVICE_CODE_PAGES } from "../tn5250/ebcdic";

const cp37 = codecFor(37)!;

describe("CCSID 37", () => {
  it("CCSID 37 maps known characters", () => {
    const pairs: [string, number][] = [
      ["A", 0xc1], ["a", 0x81], ["0", 0xf0], [" ", 0x40], ["$", 0x5b], ["@", 0x7c], ["#", 0x7b],
      ["|", 0x4f], ["¢", 0x4a], ["¬", 0x5f], ["!", 0x5a], ["[", 0xba], ["]", 0xbb],
    ];
    for (const [char, byte] of pairs) {
      assert.equal(cp37.encode(char), byte, `encode ${char}`);
      assert.equal(cp37.decode(byte), char, `decode ${byte.toString(16)}`);
    }
  });

  it("CCSID 37 round-trips every byte", () => {
    const seen = new Set<string>();
    for (let byte = 0; byte < 256; byte++) {
      const char = cp37.decode(byte);
      seen.add(char);
      assert.equal(cp37.encode(char), byte);
    }
    assert.equal(seen.size, 256);
  });

  it("encode returns undefined for characters the code page cannot store", () => {
    assert.equal(cp37.encode("€"), undefined);
    assert.equal(cp37.encode("中"), undefined);
  });
});

describe("codecFor", () => {
  it("codecFor returns undefined for unsupported CCSIDs", () => {
    assert.equal(codecFor(37)?.ccsid, 37);
    assert.equal(codecFor(500), undefined);
  });
});

describe("DEVICE_CODE_PAGES", () => {
  it("gives CCSID 37 as keyboard type USB, code page 37 and character set 697", () => {
    assert.deepEqual(DEVICE_CODE_PAGES.get(37), { keyboardType: "USB", codePage: "37", characterSet: "697" });
  });

  it("has only the supported CCSIDs", () => {
    assert.deepEqual([...DEVICE_CODE_PAGES.keys()], [37]);
  });
});
