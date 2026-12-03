import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_RECORD_BYTES,
  TERMINAL_TYPE_24X80,
  TERMINAL_TYPE_27X132,
  TelnetConnection,
  type TelnetOptions,
  type TelnetOutput,
  escapeEnvironment,
} from "../tn5250/telnet";

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240, EOR = 239;
const BINARY = 0, TERMINAL_TYPE = 24, EOR_OPT = 25, NEW_ENVIRON = 39;
const IS = 0, SEND = 1;

const bytes = (...values: number[]): Buffer => Buffer.from(values);

/** What an IBM i sends when a session starts. */
const HOST_NEGOTIATION = Buffer.concat([
  bytes(IAC, DO, TERMINAL_TYPE),
  bytes(IAC, SB, TERMINAL_TYPE, SEND, IAC, SE),
  bytes(IAC, DO, EOR_OPT), bytes(IAC, WILL, EOR_OPT),
  bytes(IAC, DO, BINARY), bytes(IAC, WILL, BINARY),
  bytes(IAC, DO, NEW_ENVIRON),
  bytes(IAC, SB, NEW_ENVIRON, SEND, 0, IAC, SE),
]);

function newConnection(deviceName?: string): TelnetConnection {
  return new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, deviceName });
}

function hex(buffers: Buffer[]): string[] {
  return buffers.map((buffer) => buffer.toString("hex"));
}

describe("terminal types", () => {
  it("terminal types are the RFC 1205 names", () => {
    assert.equal(TERMINAL_TYPE_24X80, "IBM-3179-2");
    assert.equal(TERMINAL_TYPE_27X132, "IBM-3477-FC");
  });
});

describe("TelnetConnection negotiation", () => {
  it("answers a full negotiation without a device name", () => {
    const connection = newConnection();
    const out = connection.receive(HOST_NEGOTIATION);
    assert.equal(out.error, undefined);
    assert.deepEqual(out.records, []);
    assert.deepEqual(hex(out.replies), [
      hex([bytes(IAC, WILL, TERMINAL_TYPE)])[0],
      hex([Buffer.concat([bytes(IAC, SB, TERMINAL_TYPE, IS), Buffer.from("IBM-3179-2"), bytes(IAC, SE)])])[0],
      hex([bytes(IAC, WILL, EOR_OPT)])[0],
      hex([bytes(IAC, DO, EOR_OPT)])[0],
      hex([bytes(IAC, WILL, BINARY)])[0],
      hex([bytes(IAC, DO, BINARY)])[0],
      hex([bytes(IAC, WONT, NEW_ENVIRON)])[0],
    ]);
    assert.equal(connection.ready, true);
  });

  it("answers NEW-ENVIRON SEND with the device name", () => {
    const connection = newConnection("MYDEVICE07");
    const out = connection.receive(HOST_NEGOTIATION);
    assert.deepEqual(out.replies.slice(-2).map((reply) => reply.toString("hex")), [
      bytes(IAC, WILL, NEW_ENVIRON).toString("hex"),
      Buffer.concat([
        bytes(IAC, SB, NEW_ENVIRON, IS, 3), Buffer.from("DEVNAME"), bytes(1), Buffer.from("MYDEVICE07"), bytes(IAC, SE),
      ]).toString("hex"),
    ]);
  });

  it("sends the configured terminal type", () => {
    const connection = new TelnetConnection({ terminalType: TERMINAL_TYPE_27X132 });
    connection.receive(bytes(IAC, DO, TERMINAL_TYPE));
    const out = connection.receive(bytes(IAC, SB, TERMINAL_TYPE, SEND, IAC, SE));
    assert.equal(out.replies[0].subarray(4, -2).toString("ascii"), "IBM-3477-FC");
  });

  it("ignores NEW-ENVIRON SEND when the option was not agreed", () => {
    const connection = newConnection();
    const out = connection.receive(bytes(IAC, SB, NEW_ENVIRON, SEND, 0, IAC, SE));
    assert.deepEqual(out.replies, []);
  });

  it("refuses unknown options", () => {
    const connection = newConnection();
    const out = connection.receive(Buffer.concat([
      bytes(IAC, DO, 3), bytes(IAC, WILL, 1), bytes(IAC, DO, 31), bytes(IAC, WILL, 200),
    ]));
    assert.deepEqual(hex(out.replies), [
      hex([bytes(IAC, WONT, 3)])[0], hex([bytes(IAC, DONT, 1)])[0],
      hex([bytes(IAC, WONT, 31)])[0], hex([bytes(IAC, DONT, 200)])[0],
    ]);
    assert.equal(connection.ready, false);
  });

  it("does not answer a request for a state already in effect", () => {
    const connection = newConnection();
    connection.receive(HOST_NEGOTIATION);
    const again = connection.receive(HOST_NEGOTIATION);
    const replies = hex(again.replies);
    assert.ok(!replies.includes(bytes(IAC, WILL, EOR_OPT).toString("hex")));
    assert.ok(!replies.includes(bytes(IAC, DO, BINARY).toString("hex")));
    // Refusals of what we never accepted are repeated, but nothing answers a refusal.
    assert.deepEqual(connection.receive(bytes(IAC, WONT, 3, IAC, DONT, 3)).replies, []);
  });

  it("confirms when the host turns an option off, once", () => {
    const connection = newConnection();
    connection.receive(HOST_NEGOTIATION);
    assert.deepEqual(hex(connection.receive(bytes(IAC, DONT, BINARY)).replies), [bytes(IAC, WONT, BINARY).toString("hex")]);
    assert.deepEqual(connection.receive(bytes(IAC, DONT, BINARY)).replies, []);
    assert.equal(connection.ready, false);
  });

  it("is not ready until both directions of BINARY and EOR are agreed", () => {
    const connection = newConnection();
    connection.receive(bytes(IAC, DO, BINARY, IAC, DO, EOR_OPT, IAC, WILL, BINARY));
    assert.equal(connection.ready, false);
    connection.receive(bytes(IAC, WILL, EOR_OPT));
    assert.equal(connection.ready, true);
  });
});

describe("TelnetConnection notes", () => {
  it("describe a full negotiation, the values sent and its completion", () => {
    const connection = new TelnetConnection({
      terminalType: TERMINAL_TYPE_24X80,
      deviceName: "DEV1",
      codePage: { keyboardType: "USB", codePage: "37", characterSet: "697" },
    });
    assert.deepEqual(connection.receive(HOST_NEGOTIATION).notes, [
      "telnet: IBM i DO TERMINAL-TYPE, answered WILL",
      "telnet: IBM i asked for the terminal type, sent IBM-3179-2",
      "telnet: IBM i DO EOR, answered WILL",
      "telnet: IBM i WILL EOR, answered DO",
      "telnet: IBM i DO BINARY, answered WILL",
      "telnet: IBM i WILL BINARY, answered DO",
      "telnet: negotiation complete, BINARY and EOR agreed both ways",
      "telnet: IBM i DO NEW-ENVIRON, answered WILL",
      "telnet: IBM i asked for NEW-ENVIRON VAR, sent USERVAR DEVNAME=DEV1, KBDTYPE=USB, CODEPAGE=37, CHARSET=697",
    ]);
  });

  it("name the variables a NEW-ENVIRON SEND asks for, escapes undone", () => {
    const connection = newConnection("DEV1");
    connection.receive(bytes(IAC, DO, NEW_ENVIRON));
    const out = connection.receive(Buffer.concat([
      bytes(IAC, SB, NEW_ENVIRON, SEND, 3), Buffer.from("DEVNAME"), bytes(3, 0x41, 2, 1, 0x42, 0, IAC, SE),
    ]));
    assert.deepEqual(out.notes, ["telnet: IBM i asked for NEW-ENVIRON USERVAR DEVNAME, USERVAR A?B, VAR, sent USERVAR DEVNAME=DEV1"]);
  });

  it("say when a request is refused, already in effect or not agreed", () => {
    const connection = newConnection();
    assert.deepEqual(connection.receive(bytes(IAC, DO, 1, IAC, WILL, BINARY, IAC, WILL, BINARY)).notes, [
      "telnet: IBM i DO option 1, answered WONT",
      "telnet: IBM i WILL BINARY, answered DO",
      "telnet: IBM i WILL BINARY, already in effect, not answered",
    ]);
    assert.deepEqual(connection.receive(bytes(IAC, SB, NEW_ENVIRON, SEND, 0, IAC, SE)).notes, [
      "telnet: IBM i asked for NEW-ENVIRON before it was agreed, not answered",
    ]);
  });

  it("leave out what the records carry", () => {
    const out = newConnection().receive(bytes(0xe2, 0xc5, 0xc3, IAC, EOR));
    assert.deepEqual(out.notes, []);
  });
});

describe("TelnetConnection records", () => {
  it("splits records at IAC EOR", () => {
    const connection = newConnection();
    const out = connection.receive(Buffer.concat([bytes(1, 2, 3, IAC, EOR), bytes(4, 5, IAC, EOR), bytes(6)]));
    assert.deepEqual(hex(out.records), ["010203", "0405"]);
    const rest = connection.receive(bytes(IAC, EOR));
    assert.deepEqual(hex(rest.records), ["06"]);
  });

  it("undoubles IAC inside data", () => {
    const connection = newConnection();
    const out = connection.receive(bytes(1, IAC, IAC, 2, IAC, IAC, IAC, EOR));
    assert.deepEqual(hex(out.records), ["01ff02ff"]);
  });

  it("reads the same stream whichever way it is chunked", () => {
    const stream = Buffer.concat([
      HOST_NEGOTIATION,
      bytes(0x04, IAC, IAC, 0x40, IAC, EOR),
      bytes(0x11, 0x22, IAC, EOR),
    ]);
    const whole = newConnection("DEV1").receive(stream);
    for (let split = 1; split < stream.length; split++) {
      const connection = newConnection("DEV1");
      const first = connection.receive(stream.subarray(0, split));
      const second = connection.receive(stream.subarray(split));
      assert.deepEqual(hex([...first.replies, ...second.replies]), hex(whole.replies), `split at ${split}`);
      assert.deepEqual(hex([...first.records, ...second.records]), ["04ff40", "1122"], `split at ${split}`);
      assert.equal(connection.ready, true);
    }
  });

  it("reads a stream fed one byte at a time", () => {
    const stream = Buffer.concat([HOST_NEGOTIATION, bytes(1, IAC, IAC, IAC, EOR)]);
    const connection = newConnection("DEV1");
    const merged: TelnetOutput = { replies: [], records: [], notes: [] };
    for (const byte of stream) {
      const out = connection.receive(bytes(byte));
      merged.replies.push(...out.replies);
      merged.records.push(...out.records);
    }
    assert.deepEqual(hex(merged.records), ["01ff"]);
    assert.equal(merged.replies.length, newConnection("DEV1").receive(stream).replies.length);
  });

  it("reads a doubled IAC inside a subnegotiation", () => {
    const connection = newConnection("DEV1");
    connection.receive(bytes(IAC, DO, TERMINAL_TYPE));
    const out = connection.receive(bytes(IAC, SB, TERMINAL_TYPE, IAC, IAC, IAC, SE, 7, IAC, EOR));
    assert.deepEqual(out.replies, []);
    assert.deepEqual(hex(out.records), ["07"]);
  });

  it("ignores other commands such as NOP", () => {
    const out = newConnection().receive(bytes(1, IAC, 241, 2, IAC, EOR));
    assert.deepEqual(hex(out.records), ["0102"]);
  });

  it("accepts a record of exactly the cap", () => {
    const connection = newConnection();
    const out = connection.receive(Buffer.concat([Buffer.alloc(MAX_RECORD_BYTES, 0x41), bytes(IAC, EOR)]));
    assert.equal(out.error, undefined);
    assert.equal(out.records[0].length, MAX_RECORD_BYTES);
  });

  it("reports an error for a record over the cap and stays failed", () => {
    const connection = newConnection();
    const out = connection.receive(Buffer.alloc(MAX_RECORD_BYTES + 1, 0x41));
    assert.match(out.error ?? "", /longer than 65536 bytes/);
    assert.deepEqual(out.records, []);
    const next = connection.receive(bytes(1, IAC, EOR));
    assert.equal(next.error, out.error);
    assert.deepEqual(next.records, []);
  });

  it("reports an error for an endless subnegotiation", () => {
    const connection = newConnection();
    const out = connection.receive(Buffer.concat([bytes(IAC, SB, 99), Buffer.alloc(2000, 1)]));
    assert.match(out.error ?? "", /subnegotiation/);
  });
});

describe("TelnetConnection.frame", () => {
  it("frame doubles IAC and appends IAC EOR", () => {
    const connection = newConnection();
    assert.equal(connection.frame(bytes(1, IAC, 2)).toString("hex"), "01ffff02ffef");
    assert.equal(connection.frame(bytes()).toString("hex"), "ffef");
    const out = connection.receive(connection.frame(bytes(IAC, IAC, 5)));
    assert.deepEqual(hex(out.records), ["ffff05"]);
  });
});

describe("TelnetConnection device name", () => {
  it("accepts valid device names", () => {
    for (const name of ["A", "MYDEVICE07", "$DEV", "#DEV", "@DEV", "A_1", "ABCDEFGHIJ"]) {
      assert.doesNotThrow(() => newConnection(name), name);
    }
  });

  it("rejects invalid device names", () => {
    for (const name of ["", "ABCDEFGHIJK", "1ABC", "_ABC", "dev1", "DEV 1", "DEV-1", "DEV\u0000", "DÉV"]) {
      assert.throws(() => newConnection(name), /Invalid device name/, JSON.stringify(name));
    }
  });
});

describe("TelnetConnection code page", () => {
  const codePage = { keyboardType: "USB", codePage: "37", characterSet: "697" };
  const environmentReply = (options: Partial<TelnetOptions>): Buffer => {
    const connection = new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, ...options });
    connection.receive(bytes(IAC, DO, NEW_ENVIRON));
    return connection.receive(bytes(IAC, SB, NEW_ENVIRON, SEND, 0, IAC, SE)).replies[0];
  };
  const variable = (name: string, value: string): Buffer => Buffer.concat([bytes(3), Buffer.from(name), bytes(1), Buffer.from(value)]);

  it("sends the device name first, then the keyboard type, code page and character set", () => {
    const reply = environmentReply({ deviceName: "MYDEVICE07", codePage });
    assert.equal(reply.toString("hex"), Buffer.concat([
      bytes(IAC, SB, NEW_ENVIRON, IS),
      variable("DEVNAME", "MYDEVICE07"), variable("KBDTYPE", "USB"), variable("CODEPAGE", "37"), variable("CHARSET", "697"),
      bytes(IAC, SE),
    ]).toString("hex"));
  });

  it("sends the code page without a device name", () => {
    const reply = environmentReply({ codePage });
    assert.equal(reply.toString("hex"), Buffer.concat([
      bytes(IAC, SB, NEW_ENVIRON, IS),
      variable("KBDTYPE", "USB"), variable("CODEPAGE", "37"), variable("CHARSET", "697"),
      bytes(IAC, SE),
    ]).toString("hex"));
  });

  it("agrees to NEW-ENVIRON for a code page alone", () => {
    const connection = new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, codePage });
    assert.equal(connection.receive(bytes(IAC, DO, NEW_ENVIRON)).replies[0].toString("hex"), bytes(IAC, WILL, NEW_ENVIRON).toString("hex"));
  });

  it("escapes control bytes and doubles IAC", () => {
    assert.equal(escapeEnvironment("AB").toString("hex"), "4142");
    assert.equal(escapeEnvironment("A\u0000\u0001\u0002\u0003").toString("hex"), "41" + "0200" + "0201" + "0202" + "0203");
    assert.equal(escapeEnvironment("A\u00ffB").toString("hex"), "41ffff42");
  });

  it("accepts valid values", () => {
    assert.doesNotThrow(() => new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, codePage: { keyboardType: "USB", codePage: "437", characterSet: "1212" } }));
  });

  it("rejects invalid values", () => {
    const invalid = [
      { ...codePage, keyboardType: "" }, { ...codePage, keyboardType: "US" }, { ...codePage, keyboardType: "USBX" },
      { ...codePage, keyboardType: "usb" }, { ...codePage, codePage: "" }, { ...codePage, codePage: "123456" },
      { ...codePage, codePage: "3 7" }, { ...codePage, characterSet: "69\u00007" }, { ...codePage, characterSet: "ABC" },
    ];
    for (const value of invalid) {
      assert.throws(() => new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, codePage: value }), /Invalid code page/, JSON.stringify(value));
    }
  });
});
