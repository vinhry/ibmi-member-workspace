import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  deviceNamePrefix,
  freeDeviceName,
  GreenScreenSession,
  type GreenScreenOptions,
  MAX_DEVICE_SLOTS,
  type SessionStream,
  tunnelFailureMessage,
} from "../greenScreenSession";
import { AID, buildRecord, CC2, COMMAND, ESC, OPCODE, ORDER, STRUCTURED_FIELD_CLASS, STRUCTURED_FIELD_QUERY } from "../tn5250/dataStream";
import { codecFor } from "../tn5250/ebcdic";
import { TelnetConnection, TERMINAL_TYPE_24X80 } from "../tn5250/telnet";

const IAC = 255, DO = 253, WILL = 251, SB = 250, SE = 240, EOR = 239;
const BINARY = 0, TERMINAL_TYPE = 24, EOR_OPT = 25, NEW_ENVIRON = 39;
const IS = 0, SEND = 1, ENV_VALUE = 1, ENV_USERVAR = 3;

const ccsid37 = codecFor(37);
if (!ccsid37) {
  throw new Error("CCSID 37 codec missing");
}
const codec = ccsid37;
const DEVICE = "IMWTEST";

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

/** The answers to HOST_NEGOTIATION, in order. */
const CLIENT_NEGOTIATION = Buffer.concat([
  bytes(IAC, WILL, TERMINAL_TYPE),
  bytes(IAC, SB, TERMINAL_TYPE, IS), Buffer.from(TERMINAL_TYPE_24X80, "ascii"), bytes(IAC, SE),
  bytes(IAC, WILL, EOR_OPT), bytes(IAC, DO, EOR_OPT),
  bytes(IAC, WILL, BINARY), bytes(IAC, DO, BINARY),
  bytes(IAC, WILL, NEW_ENVIRON),
  bytes(IAC, SB, NEW_ENVIRON, IS, ENV_USERVAR), Buffer.from("DEVNAME", "ascii"), bytes(ENV_VALUE), Buffer.from(DEVICE, "ascii"), bytes(IAC, SE),
]);

/** A record as it travels over Telnet: IAC doubled, IAC EOR at the end. */
function framed(record: Buffer): Buffer {
  const out: number[] = [];
  for (const byte of record) {
    out.push(byte);
    if (byte === IAC) {
      out.push(IAC);
    }
  }
  out.push(IAC, EOR);
  return Buffer.from(out);
}

/** The EBCDIC bytes of `text`. */
function ebcdic(text: string): number[] {
  return [...text].map((char) => {
    const byte = codec.encode(char);
    assert.ok(byte !== undefined);
    return byte;
  });
}

/** Clear Unit, then "SIGN ON" at row 1 column 2, an input field of 10 at row 5 column 10, cursor there, and Read MDT Fields. */
const SIGN_ON = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 1, 2, ...ebcdic("SIGN ON"),
  ORDER.SBA, 5, 9, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x0a,
  ORDER.IC, 5, 10,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** Clear Unit, a user field of 10 at row 5 column 10 and a non-display password field of 10 at row 6 column 10, cursor in the user field, and Read MDT Fields. */
const SIGN_ON_PASSWORD = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 5, 9, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x0a,
  ORDER.SBA, 6, 9, ORDER.SF, 0x40, 0x00, 0x27, 0x00, 0x0a,
  ORDER.IC, 5, 10,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** A Write Structured Field with a 5250 Query, which the screen answers with a Query reply. */
const QUERY = buildRecord(OPCODE.NO_OP, Buffer.from([ESC, COMMAND.WRITE_STRUCTURED_FIELD, 0x00, 0x05, STRUCTURED_FIELD_CLASS, STRUCTURED_FIELD_QUERY, 0x00]));

class FakeStream implements SessionStream {
  readonly written: Buffer[] = [];
  ended = false;
  private dataListener: ((chunk: Buffer) => void) | undefined;
  private closeListener: (() => void) | undefined;
  private errorListener: ((error: Error) => void) | undefined;

  write(data: Buffer): void {
    assert.ok(!this.ended, "written after end");
    this.written.push(Buffer.from(data));
  }
  end(): void {
    this.ended = true;
  }
  onData(listener: (chunk: Buffer) => void): void {
    this.dataListener = listener;
  }
  onClose(listener: () => void): void {
    this.closeListener = listener;
  }
  onError(listener: (error: Error) => void): void {
    this.errorListener = listener;
  }
  /** Bytes from the host. */
  host(...chunks: Buffer[]): void {
    for (const chunk of chunks) {
      this.dataListener?.(chunk);
    }
  }
  close(): void {
    this.closeListener?.();
  }
  fail(error: Error): void {
    this.errorListener?.(error);
  }
  /** Everything written since the last call. */
  take(): Buffer {
    return Buffer.concat(this.written.splice(0));
  }
}

const sessions: GreenScreenSession[] = [];

function start(options: Partial<GreenScreenOptions> = {}): { stream: FakeStream; session: GreenScreenSession; ends: string[] } {
  const stream = new FakeStream();
  const session = new GreenScreenSession(stream, { codec, terminalType: TERMINAL_TYPE_24X80, wide: false, deviceName: DEVICE, ...options });
  const ends: string[] = [];
  session.onDidEnd((reason) => ends.push(reason));
  sessions.push(session);
  return { stream, session, ends };
}

function signedOn(options: Partial<GreenScreenOptions> = {}): ReturnType<typeof start> {
  const started = start(options);
  started.stream.host(HOST_NEGOTIATION, framed(SIGN_ON));
  started.stream.take();
  return started;
}

afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.end("test over");
  }
});

describe("green screen session", () => {
  it("answers the IBM i's Telnet negotiation", () => {
    const { stream, session } = start();
    stream.host(HOST_NEGOTIATION);
    assert.equal(stream.take().toString("hex"), CLIENT_NEGOTIATION.toString("hex"));
    assert.equal(session.ended, undefined);
  });

  it("sends the code page in the NEW-ENVIRON answer", () => {
    const { stream } = start({ codePage: { keyboardType: "USB", codePage: "37", characterSet: "697" } });
    stream.host(HOST_NEGOTIATION);
    const answer = stream.take();
    const variables = Buffer.concat([
      bytes(ENV_USERVAR), Buffer.from("DEVNAME"), bytes(ENV_VALUE), Buffer.from(DEVICE),
      bytes(ENV_USERVAR), Buffer.from("KBDTYPE"), bytes(ENV_VALUE), Buffer.from("USB"),
      bytes(ENV_USERVAR), Buffer.from("CODEPAGE"), bytes(ENV_VALUE), Buffer.from("37"),
      bytes(ENV_USERVAR), Buffer.from("CHARSET"), bytes(ENV_VALUE), Buffer.from("697"),
    ]);
    assert.ok(answer.includes(Buffer.concat([bytes(IAC, SB, NEW_ENVIRON, IS), variables, bytes(IAC, SE)])));
  });

  it("shows the screen the IBM i writes and reports the change", () => {
    const { stream, session } = start();
    const changes: number[] = [];
    session.onDidChange((change) => changes.push(change.revision));
    stream.host(HOST_NEGOTIATION, framed(SIGN_ON));
    assert.match(session.screen.toText(), /^01 {2}SIGN ON$/m);
    assert.deepEqual(session.screen.cursor, { row: 5, column: 10 });
    assert.equal(session.screen.keyboardLocked, false);
    assert.deepEqual(changes, [session.screen.revision]);
  });

  it("holds records that arrive before negotiation finishes and applies them once it does", () => {
    const { stream, session } = start();
    const changes: number[] = [];
    session.onDidChange((change) => changes.push(change.revision));
    stream.host(bytes(IAC, DO, BINARY), framed(SIGN_ON));
    assert.equal(session.screen.revision, 0);
    assert.deepEqual(changes, []);
    stream.host(HOST_NEGOTIATION);
    assert.match(session.screen.toText(), /SIGN ON/);
    assert.equal(changes.length, 1);
    assert.equal(session.ended, undefined);
  });

  it("ends the session when too many records arrive before negotiation finishes", () => {
    const { stream, session, ends } = start();
    for (let i = 0; i < 20; i++) {
      stream.host(framed(SIGN_ON));
    }
    assert.match(session.ended ?? "", /before the Telnet negotiation finished/);
    assert.equal(ends.length, 1);
    assert.ok(stream.ended);
  });

  it("frames and sends the screen's answers to the IBM i", () => {
    const { stream } = start();
    stream.host(HOST_NEGOTIATION);
    stream.take();
    stream.host(framed(QUERY));
    const reply = stream.take();
    assert.deepEqual([...reply.subarray(-2)], [IAC, EOR]);
    // The Query reply: NO_OP record whose data starts with cursor 0,0 and AID X'88'.
    assert.equal(reply[9], OPCODE.NO_OP);
    assert.deepEqual([...reply.subarray(10, 13)], [0, 0, 0x88]);
  });

  it("sends typing and Enter as one framed AID record", () => {
    const { stream, session } = signedOn();
    assert.deepEqual(session.type("QSECOFR"), { ok: true });
    assert.equal(stream.written.length, 0, "typing alone sends nothing");
    const result = session.aid("ENTER");
    assert.ok(result.ok);
    const sent = stream.take();
    assert.equal(sent.toString("hex"), framed(result.ok && result.record ? result.record : Buffer.alloc(0)).toString("hex"));
    const record = sent.subarray(0, -2);
    assert.equal(record[9], OPCODE.PUT_GET);
    // Cursor row 5, column 17 after 7 characters, AID Enter, then the modified field after an SBA.
    assert.deepEqual([...record.subarray(10)], [5, 17, AID.ENTER, ORDER.SBA, 5, 10, ...ebcdic("QSECOFR")]);
    assert.equal(session.screen.keyboardLocked, true);
  });

  it("passes on refused edits without sending anything", () => {
    const { stream, session } = signedOn();
    assert.ok(session.moveCursor(1, 1).ok);
    const result = session.type("X");
    assert.equal(result.ok, false);
    assert.equal(stream.written.length, 0);
  });

  it("ends the session with a reason when the Telnet stream breaks", () => {
    const { stream, session, ends } = start();
    stream.host(HOST_NEGOTIATION);
    stream.host(Buffer.concat([bytes(IAC, SB, TERMINAL_TYPE), Buffer.alloc(2000, 0x41)]));
    assert.match(session.ended ?? "", /^The Telnet stream from the IBM i can't be read: .*subnegotiation longer than/);
    assert.deepEqual(ends, [session.ended]);
    assert.ok(stream.ended);
  });

  it("ends the session when the IBM i sends a record that can't be read", () => {
    const { stream, session } = start();
    stream.host(HOST_NEGOTIATION, framed(bytes(0x00, 0x05, 0x12, 0xa0, 0x00)));
    assert.match(session.ended ?? "", /record that can't be read/);
    assert.ok(stream.ended);
  });

  it("ends the session when no screen arrives in time", async () => {
    const { stream, session } = start({ connectTimeoutMs: 20 });
    stream.host(HOST_NEGOTIATION);
    const reason = await new Promise<string>((resolve) => session.onDidEnd(resolve));
    assert.match(reason, /did not send a screen within/);
    assert.ok(stream.ended);
  });

  it("does not time out once the first screen has arrived", async () => {
    const { session } = signedOn({ connectTimeoutMs: 20 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(session.ended, undefined);
  });

  it("says the device name may be in use when the session ends before its first screen", () => {
    const { stream, session } = start();
    stream.host(HOST_NEGOTIATION);
    stream.close();
    assert.equal(
      session.ended,
      `The IBM i closed the connection before sending a screen. The device name ${DEVICE} may be in use from another VS Code window; if so, closing the green screen there frees it.`
    );
  });

  it("does not mention the device name when the user ends the session before its first screen", () => {
    const { session } = start();
    session.end("The tab was closed.");
    assert.equal(session.ended, "The tab was closed.");
  });

  it("ends the session when the IBM i closes the connection or it fails", () => {
    const closed = signedOn();
    closed.stream.close();
    assert.equal(closed.session.ended, "The IBM i closed the session.");
    const failed = signedOn();
    failed.stream.fail(new Error("socket hang up"));
    assert.equal(failed.session.ended, "The connection failed: socket hang up");
  });

  it("gives the capture callback the IBM i's records and never what is sent to it", () => {
    const captured: Buffer[] = [];
    const { stream, session } = start({ onHostRecord: (record) => captured.push(record) });
    stream.host(HOST_NEGOTIATION, framed(SIGN_ON));
    assert.ok(session.type("SECRET").ok);
    assert.ok(session.aid("ENTER").ok);
    stream.host(framed(QUERY));
    assert.deepEqual(captured.map((record) => record.toString("hex")), [SIGN_ON.toString("hex"), QUERY.toString("hex")]);
    const typed = Buffer.from(ebcdic("SECRET")).toString("hex");
    assert.ok(captured.every((record) => !record.toString("hex").includes(typed)));
  });

  it("never lets a typed non-display value reach a captured record through SAVE SCREEN and RESTORE SCREEN", () => {
    const captured: Buffer[] = [];
    const { stream, session } = start({ onHostRecord: (record) => captured.push(record) });
    stream.host(HOST_NEGOTIATION, framed(SIGN_ON_PASSWORD));
    stream.take();
    assert.ok(session.type("QSECOFR").ok);
    assert.ok(session.moveCursor(6, 10).ok);
    assert.ok(session.type("SECRET").ok);
    stream.host(framed(buildRecord(OPCODE.SAVE_SCREEN, Buffer.from([ESC, COMMAND.SAVE_SCREEN]))));
    const reply = stream.take().subarray(0, -2);
    assert.equal(reply[9], OPCODE.SAVE_SCREEN);
    stream.host(framed(buildRecord(OPCODE.RESTORE_SCREEN, reply.subarray(10))));
    assert.equal(captured.length, 3);
    const typed = Buffer.from(ebcdic("SECRET")).toString("hex");
    assert.ok(captured.every((record) => !record.toString("hex").includes(typed)));
  });

  it("end() closes the stream once and refuses input afterwards", () => {
    const { stream, session, ends } = signedOn();
    session.end("The tab was closed.");
    session.end("again");
    assert.ok(stream.ended);
    assert.deepEqual(ends, ["The tab was closed."]);
    assert.deepEqual(session.type("A"), { ok: false, reason: "The session has ended." });
    stream.host(framed(SIGN_ON));
    assert.equal(stream.written.length, 0);
  });
});

describe("device names", () => {
  const prefix = deviceNamePrefix("machine-1", "QPGMR", "ibmi.example.com");

  it("are the same for the same machine, user and system", () => {
    assert.equal(deviceNamePrefix("machine-1", "QPGMR", "ibmi.example.com"), prefix);
    assert.equal(deviceNamePrefix("machine-1", "qpgmr", "IBMI.example.com"), prefix);
  });

  it("differ for another user, system or machine", () => {
    const others = [
      deviceNamePrefix("machine-1", "QSECOFR", "ibmi.example.com"),
      deviceNamePrefix("machine-1", "QPGMR", "other.example.com"),
      deviceNamePrefix("machine-2", "QPGMR", "ibmi.example.com"),
    ];
    assert.ok(others.every((other) => other !== prefix));
  });

  it("are valid IBM i device names of 10 characters", () => {
    const name = freeDeviceName(prefix, new Set());
    assert.match(name ?? "", /^IMW[A-Z0-9]{5}01$/);
    assert.doesNotThrow(() => new TelnetConnection({ terminalType: TERMINAL_TYPE_24X80, deviceName: name }));
  });

  it("take the lowest slot not in use", () => {
    assert.equal(freeDeviceName(prefix, new Set([`${prefix}01`, `${prefix}03`, `OTHER${prefix}02`])), `${prefix}02`);
  });

  it("run out when every slot is in use", () => {
    const all = new Set(Array.from({ length: MAX_DEVICE_SLOTS }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`));
    assert.equal(freeDeviceName(prefix, all), undefined);
    all.delete(`${prefix}99`);
    assert.equal(freeDeviceName(prefix, all), `${prefix}99`);
  });
});

describe("tunnel failure messages", () => {
  const channelError = (description: string, reason: number) => Object.assign(new Error(`(SSH) Channel open failure: ${description}`), { reason });

  it("says port forwarding is off when the SSH server prohibits it", () => {
    assert.match(tunnelFailureMessage(channelError("open failed", 1)), /SSH port forwarding is turned off/);
    assert.match(tunnelFailureMessage(new Error("(SSH) Channel open failure: administratively prohibited")), /SSH port forwarding is turned off/);
  });

  it("says the Telnet server isn't running when the connection is refused", () => {
    assert.match(tunnelFailureMessage(channelError("Connection refused", 2)), /STRTCPSVR SERVER\(\*TELNET\)/);
  });

  it("passes other errors on", () => {
    assert.equal(tunnelFailureMessage(new Error("Not connected")), "Could not open the green screen: Not connected");
  });
});
