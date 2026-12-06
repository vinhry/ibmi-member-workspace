import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { handleMessage, McpTool, ToolInputError } from "../bobMcpServer";
import {
  AgentEnvironment,
  blockedCommandIn,
  blockedCommandList,
  commandLineField,
  DEFAULT_BLOCKED_COMMANDS,
  GreenScreenAgentIo,
  inOrder,
  librariesOnScreen,
  libraryListCommands,
  testProfileFrom,
  GreenScreenAgentSessions,
  MAX_AGENT_SESSIONS,
  signOnFields,
  toolsReachNote,
  waitForScreen,
} from "../greenScreenAgent";
import { GreenScreenSession, type SessionStream } from "../greenScreenSession";
import { AID, buildRecord, CC2, COMMAND, ESC, OPCODE, ORDER } from "../tn5250/dataStream";
import { codecFor } from "../tn5250/ebcdic";
import { TERMINAL_TYPE_24X80 } from "../tn5250/telnet";

const IAC = 255, DO = 253, WILL = 251, SB = 250, SE = 240, EOR = 239;
const BINARY = 0, TERMINAL_TYPE = 24, EOR_OPT = 25, NEW_ENVIRON = 39, SEND = 1;

const codec = codecFor(37)!;
const bytes = (...values: number[]): Buffer => Buffer.from(values);

const HOST_NEGOTIATION = Buffer.concat([
  bytes(IAC, DO, TERMINAL_TYPE),
  bytes(IAC, SB, TERMINAL_TYPE, SEND, IAC, SE),
  bytes(IAC, DO, EOR_OPT), bytes(IAC, WILL, EOR_OPT),
  bytes(IAC, DO, BINARY), bytes(IAC, WILL, BINARY),
  bytes(IAC, DO, NEW_ENVIRON),
  bytes(IAC, SB, NEW_ENVIRON, SEND, 0, IAC, SE),
]);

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

function ebcdic(text: string): number[] {
  return [...text].map((char) => codec.encode(char)!);
}

/** A user field of 10 at row 5 column 10, a non-display password field of 10 at row 6 column 10, "SIGN ON" at row 1. */
const SIGN_ON = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 1, 2, ...ebcdic("SIGN ON"),
  ORDER.SBA, 5, 9, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x0a,
  ORDER.SBA, 6, 9, ORDER.SF, 0x40, 0x00, 0x27, 0x00, 0x0a,
  ORDER.IC, 5, 10,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** "MAIN MENU" at row 1 and a command line of 20 at row 20 column 7. */
const MENU = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 1, 2, ...ebcdic("MAIN MENU"),
  ORDER.SBA, 20, 6, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x14,
  ORDER.IC, 20, 7,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** "MAIN MENU" with a command line of 70 after `===>` at row 20 column 7, as IBM menus show it. */
const COMMAND_MENU = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 1, 2, ...ebcdic("MAIN MENU"),
  ORDER.SBA, 20, 1, ...ebcdic("===>"),
  ORDER.SBA, 20, 6, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 70,
  ORDER.IC, 20, 7,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** Two visible input fields of 10, at row 5 and row 6, column 10. */
const TWO_FIELDS = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 5, 9, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x0a,
  ORDER.SBA, 6, 9, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x0a,
  ORDER.IC, 5, 10,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/** A DSPLIBL page: a title, a header, then one library per row with its type and text. */
function libraryPage(rows: ReadonlyArray<[string, string]>): Buffer {
  const lines = rows.flatMap(([library, type], i) => [ORDER.SBA, 7 + i, 2, ...ebcdic(`${library.padEnd(12)}${type}      Library text`)]);
  return buildRecord(OPCODE.PUT_GET, Buffer.from([
    ESC, COMMAND.CLEAR_UNIT,
    ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
    ORDER.SBA, 1, 30, ...ebcdic("Display Library List"),
    ORDER.SBA, 5, 2, ...ebcdic("Library     Type      Text"),
    ...lines,
    ORDER.SBA, 23, 2, ...ebcdic("F3=Exit   F12=Cancel"),
    ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
  ]));
}

const PROOF: AgentEnvironment = {
  mode: "codeForIBMiLibraryList",
  currentLibrary: "PROOFLIB",
  libraries: ["DEVLIB", "QGPL", "QTEMP"],
  setupCommands: ["ENV PROOF"],
  settings: { mode: "ibmi-member-workspace.greenScreen.agentEnvironment", setupCommands: "ibmi-member-workspace.greenScreen.agentSetupCommands" },
};
const LIBL_PAGE_1 = libraryPage([["QSYS", "SYS"], ["QSYS2", "SYS"], ["QUSRSYS", "SYS"], ["PROOFLIB", "CUR"], ["DEVLIB", "USR"]]);
const LIBL_PAGE_2 = libraryPage([["QGPL", "USR"], ["QTEMP", "USR"]]);

/** The System Request menu: its options, with 90 to sign off, and one option field of 2 at row 20 column 7. */
const SYSREQ_MENU = buildRecord(OPCODE.PUT_GET, Buffer.from([
  ESC, COMMAND.CLEAR_UNIT,
  ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
  ORDER.SBA, 1, 30, ...ebcdic("System Request"),
  ORDER.SBA, 5, 6, ...ebcdic("1. Display sign on for alternative job"),
  ORDER.SBA, 6, 5, ...ebcdic("90. Sign off"),
  ORDER.SBA, 20, 6, ORDER.SF, 0x40, 0x00, 0x24, 0x00, 0x02,
  ORDER.IC, 20, 7,
  ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
]));

/**
 * A fake IBM i: negotiates, sends `first`, answers each AID record with the next screen in
 * `answers`, and each SysReq or Attn with the next in `sysReqAnswers`.
 */
class FakeHost implements SessionStream {
  /** The records the session sent with an AID, without Telnet framing. */
  readonly aidRecords: Buffer[] = [];
  readonly answers: Buffer[] = [];
  readonly sysReqAnswers: Buffer[] = [];
  sysReqs = 0;
  ended = false;
  /** Called with the number of AID records so far, after each one. */
  onAid?: (count: number) => void;
  private dataListener: ((chunk: Buffer) => void) | undefined;
  private closeListener: (() => void) | undefined;

  write(data: Buffer): void {
    if (data[0] !== IAC && data[9] === OPCODE.PUT_GET) {
      this.aidRecords.push(Buffer.from(data.subarray(0, -2)));
      const answer = this.answers.shift();
      if (answer) {
        setImmediate(() => this.send(framed(answer)));
      }
      this.onAid?.(this.aidRecords.length);
    } else if (data[0] !== IAC && data[9] === OPCODE.NO_OP) {
      this.sysReqs++;
      const answer = this.sysReqAnswers.shift();
      if (answer) {
        setImmediate(() => this.send(framed(answer)));
      }
    }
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
  onError(): void {
    // Not used.
  }
  send(...chunks: Buffer[]): void {
    for (const chunk of chunks) {
      this.dataListener?.(chunk);
    }
  }
  close(): void {
    this.closeListener?.();
  }
}

const PASSWORD = "s3cretPw";
const sessions: GreenScreenSession[] = [];

interface Harness {
  agent: GreenScreenAgentSessions;
  tools: Map<string, McpTool>;
  hosts: FakeHost[];
  prompts: Array<{ user: string; system: string; device: string }>;
  opens: number;
  setEnabled(on: boolean): void;
  setPassword(value: string | undefined): void;
  setBlocked(list: readonly string[]): void;
  /** Every activity line, as "DEVICE: text". */
  logs: string[];
  /** The closers the tools gave the extension, by device. */
  closers: Map<string, (reason: string) => Promise<void>>;
}

function harness(
  options: {
    idleMs?: number;
    first?: Buffer;
    answers?: Buffer[];
    sysReqAnswers?: Buffer[];
    ask?: (signal: AbortSignal) => Promise<string | undefined>;
    environment?: AgentEnvironment;
  } = {}
): Harness {
  let enabled = true;
  let blocked: readonly string[] = DEFAULT_BLOCKED_COMMANDS;
  let password: string | undefined = PASSWORD;
  let slot = 0;
  const state: Harness = {
    agent: undefined as unknown as GreenScreenAgentSessions,
    tools: new Map(),
    hosts: [],
    prompts: [],
    opens: 0,
    setEnabled: (on) => (enabled = on),
    setPassword: (value) => (password = value),
    setBlocked: (list) => (blocked = list),
    logs: [],
    closers: new Map(),
  };
  const io: GreenScreenAgentIo = {
    enabled: () => enabled,
    setting: "ibmi-member-workspace.greenScreen.agentTools",
    open: () => {
      state.opens++;
      const host = new FakeHost();
      host.answers.push(...(options.answers ?? [MENU]));
      host.sysReqAnswers.push(...(options.sysReqAnswers ?? []));
      state.hosts.push(host);
      const session = new GreenScreenSession(host, {
        codec,
        terminalType: TERMINAL_TYPE_24X80,
        wide: false,
        deviceName: `IMWTEST${String(++slot).padStart(2, "0")}`,
      });
      sessions.push(session);
      setImmediate(() => host.send(HOST_NEGOTIATION, framed(options.first ?? SIGN_ON)));
      return Promise.resolve({
        session,
        user: "TESTER",
        system: "DEV400",
        setCloser: (close: (reason: string) => Promise<void>) => void state.closers.set(session.deviceName, close),
      });
    },
    askPassword: (request, abort) => {
      state.prompts.push(request);
      return options.ask ? options.ask(abort) : Promise.resolve(password);
    },
    blockedCommands: () => blocked,
    blockedSetting: "ibmi-member-workspace.greenScreen.agentBlockedCommands",
    activity: (device, text) => state.logs.push(`${device}: ${text}`),
    environment: () => options.environment ?? {
      mode: "profile",
      libraries: [],
      setupCommands: [],
      settings: { mode: "ibmi-member-workspace.greenScreen.agentEnvironment", setupCommands: "ibmi-member-workspace.greenScreen.agentSetupCommands" },
    },
  };
  state.agent = new GreenScreenAgentSessions(io, { settleMs: 5, idleMs: options.idleMs ?? 60_000, firstScreenMs: 2_000, signOffMs: 60 });
  for (const tool of state.agent.tools()) {
    state.tools.set(tool.name, tool);
  }
  return state;
}

const signal = () => new AbortController().signal;

/**
 * Calls a tool. A green_screen_send without a screenId gets the current screen's, as an agent that
 * just read the screen would; `raw: true` sends the arguments as they are.
 */
async function call(h: Harness, name: string, args: Record<string, unknown> = {}, raw = false): Promise<Record<string, unknown>> {
  if (name === "green_screen_send" && !raw && args.screenId === undefined) {
    const read = h.tools.get("green_screen_read")!.call({ session: args.session }, signal()) as Promise<Record<string, unknown>>;
    const screenId = await read.then((screen) => screen.screenId, () => 0);
    args = { ...args, screenId };
  }
  return h.tools.get(name)!.call(args, signal()) as Promise<Record<string, unknown>>;
}

afterEach(() => {
  for (const session of sessions.splice(0)) {
    session.end("test over");
  }
});

describe("green screen agent tools", () => {
  it("opens a session, signs on with the password the user typed, and never shows the password", async () => {
    const h = harness();
    const result = await call(h, "green_screen_open");
    assert.equal(result.session, "IMWTEST01");
    assert.deepEqual(h.prompts, [{ user: "TESTER", system: "DEV400", device: "IMWTEST01" }]);
    const [signOn] = h.hosts[0].aidRecords;
    assert.equal(signOn[12], AID.ENTER);
    assert.ok(signOn.includes(Buffer.from(ebcdic("TESTER"))), "the user name was sent");
    assert.ok(signOn.includes(Buffer.from(ebcdic(PASSWORD))), "the password was sent to the IBM i");
    assert.match(String(result.text), /MAIN MENU/);
    assert.equal(result.settled, true);
    assert.equal(result.keyboard, "ready");
    assert.ok(!JSON.stringify(result).includes(PASSWORD), "the password never reaches the agent");
    assert.ok(!h.logs.join("\n").includes(PASSWORD), "the password is never logged");
  });

  it("closes the session without typing anything when the user declines the password prompt", async () => {
    const h = harness();
    h.setPassword(undefined);
    await assert.rejects(call(h, "green_screen_open"), /didn't give a password/);
    assert.equal(h.hosts[0].aidRecords.length, 0);
    assert.ok(h.hosts[0].ended);
    assert.deepEqual(h.agent.names, []);
    await assert.rejects(call(h, "green_screen_read", { session: "IMWTEST01" }), /has ended: The user didn't give a password/);
  });

  it("doesn't ask for a password when told not to sign on, or when there is no sign-on screen", async () => {
    const h = harness();
    const plain = await call(h, "green_screen_open", { signOn: false });
    assert.match(String(plain.text), /SIGN ON/);
    const fields = plain.fields as Array<Record<string, unknown>>;
    assert.deepEqual(fields[1], { id: 2, row: 6, column: 10, length: 10, value: "*".repeat(10), hidden: true });
    const menuFirst = harness({ first: MENU });
    const result = await call(menuFirst, "green_screen_open");
    assert.match(String(result.note), /no sign-on fields/);
    assert.equal(h.prompts.length + menuFirst.prompts.length, 0);
  });

  it("sets fields by id or position, presses a key and waits for the IBM i's answer", async () => {
    const h = harness({ answers: [MENU, SIGN_ON] });
    await call(h, "green_screen_open");
    const result = await call(h, "green_screen_send", { session: "imwtest01", fields: [{ row: 20, column: 12, value: "WRKSPLF" }], key: "F4" });
    const record = h.hosts[0].aidRecords[1];
    assert.equal(record[12], AID.F4);
    assert.ok(record.includes(Buffer.from(ebcdic("WRKSPLF"))));
    assert.equal(result.settled, true);
    assert.match(String(result.text), /SIGN ON/);
  });

  it("shows an error line, refuses typing until RESET, then works again", async () => {
    const error = buildRecord(OPCODE.OUTPUT_ONLY, Buffer.from([ESC, COMMAND.WRITE_ERROR_CODE, 0x22, ...ebcdic("BAD COMMAND"), 0x27]));
    const h = harness({ answers: [MENU, error] });
    await call(h, "green_screen_open");
    const failed = await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "NOSUCHCMD" }], key: "ENTER" });
    assert.equal(failed.keyboard, "error");
    assert.equal(failed.errorLine, "BAD COMMAND");
    assert.equal(failed.settled, true, "an error line counts as the IBM i's answer");
    const sent = h.hosts[0].aidRecords.length;
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "X" }] }), /press Reset/);
    const reset = await call(h, "green_screen_send", { session: "IMWTEST01", key: "RESET" });
    assert.equal(reset.keyboard, "ready");
    assert.equal(h.hosts[0].aidRecords.length, sent, "Reset isn't sent to the IBM i");
  });

  it("asks for one password at a time when sessions open together", async () => {
    let asking = 0;
    let most = 0;
    const h = harness({
      ask: async () => {
        most = Math.max(most, ++asking);
        await new Promise((resolve) => setTimeout(resolve, 10));
        asking--;
        return PASSWORD;
      },
    });
    await Promise.all([call(h, "green_screen_open"), call(h, "green_screen_open")]);
    assert.equal(h.prompts.length, 2);
    assert.equal(most, 1);
  });

  it("closes the session without asking for a password when the agent stops waiting for it to open", async () => {
    const h = harness();
    const controller = new AbortController();
    const opening = h.tools.get("green_screen_open")!.call({}, controller.signal);
    controller.abort();
    await assert.rejects(opening, /stopped waiting for it to open/);
    assert.equal(h.prompts.length, 0);
    assert.ok(h.hosts[0].ended);
    assert.deepEqual(h.agent.names, []);
  });

  it("waits for the IBM i to answer Attn, which doesn't lock the keyboard", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    const result = await call(h, "green_screen_send", { session: "IMWTEST01", key: "ATTN", waitMs: 50 });
    assert.equal(result.settled, false, "no answer came, so the screen isn't settled");
  });

  it("returns settled false when the IBM i doesn't answer within the wait", async () => {
    const h = harness({ answers: [MENU] });
    await call(h, "green_screen_open");
    const result = await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "DSPJOB" }], key: "ENTER", waitMs: 30 });
    assert.equal(result.settled, false);
    assert.equal(result.keyboard, "locked");
  });

  it("refuses bad input without sending anything to the IBM i", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    const sent = h.hosts[0].aidRecords.length;
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ session: "IMWTEST01", key: "F99" }, /"key" must be one of/],
      [{ session: "IMWTEST01" }, /Give "fields", "cursor" or "key"/],
      [{ session: "IMWTEST01", fields: [{ row: 1, column: 1, value: "X" }], key: "ENTER" }, /no input field at row 1, column 1/],
      [{ session: "IMWTEST01", fields: [{ id: 1, value: "X".repeat(30) }], key: "ENTER" }, /holds 20 characters.*Nothing was sent/],
      [{ session: "IMWTEST01", fields: [{ id: 1, value: 5 }] }, /needs a "value"/],
      [{ session: "IMWTEST01", cursor: { row: 99, column: 1 }, key: "ENTER" }, /row must be a whole number from 1 to 24/],
      [{ session: "IMWTEST01", key: "ENTER", waitMs: 3_600_000 }, /"waitMs" must be/],
    ];
    for (const [args, message] of cases) {
      await assert.rejects(call(h, "green_screen_send", args), (err: Error) => err instanceof ToolInputError && message.test(err.message));
    }
    assert.equal(h.hosts[0].aidRecords.length, sent);
  });

  it("works only while the setting is on, and says which setting", async () => {
    const h = harness();
    h.setEnabled(false);
    await assert.rejects(call(h, "green_screen_open"), /ibmi-member-workspace\.greenScreen\.agentTools/);
    assert.equal(h.opens, 0, "nothing was opened");
    h.setEnabled(true);
    await call(h, "green_screen_open");
    h.setEnabled(false);
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", key: "ENTER" }), /green screen tools are off/);
    await assert.rejects(call(h, "green_screen_read", { session: "IMWTEST01" }), /green screen tools are off/);
    assert.equal(h.hosts[0].aidRecords.length, 1, "only the sign-on was sent");
  });

  it(`opens at most ${MAX_AGENT_SESSIONS} sessions at once`, async () => {
    const h = harness();
    for (let i = 0; i < MAX_AGENT_SESSIONS; i++) {
      await call(h, "green_screen_open", { signOn: false });
    }
    await assert.rejects(call(h, "green_screen_open"), /already open \(IMWTEST01, IMWTEST02, IMWTEST03, IMWTEST04\)/);
    assert.equal(h.opens, MAX_AGENT_SESSIONS);
    await call(h, "green_screen_close", { session: "IMWTEST02" });
    await call(h, "green_screen_open", { signOn: false });
    assert.equal(h.opens, MAX_AGENT_SESSIONS + 1);
  });

  it("counts opens still under way against the limit", async () => {
    const h = harness();
    const opening = Array.from({ length: MAX_AGENT_SESSIONS + 1 }, () => call(h, "green_screen_open", { signOn: false }));
    const results = await Promise.allSettled(opening);
    assert.equal(results.filter((result) => result.status === "rejected").length, 1);
    assert.equal(h.opens, MAX_AGENT_SESSIONS);
  });

  it("closes a session, then says it ended; names the open ones for an unknown name", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    await assert.rejects(call(h, "green_screen_read", { session: "NOPE" }), /no open green screen named "NOPE". Open sessions: IMWTEST01/);
    assert.equal((await call(h, "green_screen_close", { session: "IMWTEST01" })).closed, "IMWTEST01");
    assert.ok(h.hosts[0].ended);
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", key: "ENTER" }), /has ended: The AI agent closed it/);
  });

  it("ends sessions left unused, and all of them on endAll", async () => {
    const idle = harness({ idleMs: 20 });
    await call(idle, "green_screen_open", { signOn: false });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await assert.rejects(call(idle, "green_screen_read", { session: "IMWTEST01" }), /No tool used it for/);

    const h = harness();
    await call(h, "green_screen_open", { signOn: false });
    await call(h, "green_screen_open", { signOn: false });
    h.agent.endAll("The research tools stopped.");
    assert.deepEqual(h.agent.names, []);
    assert.ok(h.hosts.every((host) => host.ended));
  });

  it("reports an ended session instead of a screen when the IBM i closes it while opening", async () => {
    const h = harness();
    const opening = call(h, "green_screen_open");
    setImmediate(() => h.hosts[0].close());
    await assert.rejects(opening, /The green screen ended/);
  });

  it("tells clients which tools act on the IBM i", async () => {
    const h = harness();
    const response = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, [...h.tools.values()], { name: "t", version: "1", instructions: "" });
    const listed = (response as { result: { tools: Array<{ name: string; annotations: Record<string, boolean> }> } }).result.tools;
    const hints = Object.fromEntries(listed.map((tool) => [tool.name, tool.annotations]));
    assert.equal(hints.green_screen_send.readOnlyHint, false);
    assert.equal(hints.green_screen_send.destructiveHint, true);
    assert.equal(hints.green_screen_send.idempotentHint, false);
    assert.equal(hints.green_screen_read.readOnlyHint, true);
    assert.equal(hints.green_screen_read.destructiveHint, false);
  });
});

describe("green screen agent safety and visibility", () => {
  it("logs every step and the screens for the user, never the password", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "WRKACTJOB" }], key: "ENTER", waitMs: 30 });
    const log = h.logs.join("\n");
    assert.match(log, /IMWTEST01: opened on DEV400 by an AI agent; it signs on as TESTER/);
    assert.match(log, /IMWTEST01: asking you for the password to sign on as TESTER/);
    assert.match(log, /IMWTEST01: screen \(keyboard ready\):\n01 {2}SIGN ON/);
    assert.match(log, /MAIN MENU/);
    assert.match(log, /IMWTEST01: typed "WRKACTJOB" into field 1 \(row 20, column 7\)/);
    assert.match(log, /IMWTEST01: pressed ENTER/);
    assert.match(log, /still working after 30 ms/);
    assert.ok(!log.includes(PASSWORD), "the password is never in the activity log");
  });

  it("closes the session and says not to retry when sign-on fails", async () => {
    const h = harness({ answers: [SIGN_ON] });
    await assert.rejects(call(h, "green_screen_open"), /Sign-on as TESTER failed.*QMAXSIGN.*don't open another session/s);
    assert.ok(h.hosts[0].ended);
    assert.deepEqual(h.agent.names, []);
    assert.equal(h.prompts.length, 1, "asked once, never again by itself");
  });

  it("never types into hidden fields, so the agent can't send or guess a password", async () => {
    const pin = buildRecord(OPCODE.PUT_GET, Buffer.from([
      ESC, COMMAND.CLEAR_UNIT,
      ESC, COMMAND.WRITE_TO_DISPLAY, 0x00, CC2.UNLOCK,
      ORDER.SBA, 4, 2, ...ebcdic("PIN"),
      ORDER.SBA, 6, 9, ORDER.SF, 0x40, 0x00, 0x27, 0x00, 0x0a,
      ORDER.IC, 6, 10,
      ESC, COMMAND.READ_MDT_FIELDS, 0x00, 0x00,
    ]));
    const h = harness({ first: pin });
    await call(h, "green_screen_open");
    for (const args of [{ fields: [{ id: 1, value: "guess" }], key: "ENTER" }, { fields: [{ row: 6, column: 12, value: "guess" }] }]) {
      await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", ...args }), /Field 1 is hidden.*ask the user/);
    }
    assert.equal(h.hosts[0].aidRecords.length, 0, "nothing was sent");
    assert.ok(h.logs.some((line) => /refused: Field 1 is hidden/.test(line)), "the refusal is shown to the user");
  });

  it("types and sends nothing on a sign-on screen, so the agent can't sign on as anyone or use up sign-on attempts", async () => {
    const h = harness();
    const screen = await call(h, "green_screen_open", { signOn: false });
    assert.match(String(screen.note), /Not signed on, as asked/);
    for (const args of [{ fields: [{ id: 1, value: "DEVUSER" }] }, { key: "ENTER" }, { fields: [{ id: 1, value: "QSECOFR" }], key: "ENTER" }]) {
      await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", ...args }), /This is a sign-on screen.*nothing is typed or sent here/s);
    }
    assert.equal(h.hosts[0].aidRecords.length, 0);
    assert.equal(h.prompts.length, 0);
  });

  it("refuses to type into a screen that changed since the agent read it", async () => {
    const h = harness({ answers: [COMMAND_MENU] });
    const opened = await call(h, "green_screen_open");
    // A break message or the next program screen replaces the one the agent read.
    h.hosts[0].send(framed(TWO_FIELDS));
    await assert.rejects(
      call(h, "green_screen_send", { session: "IMWTEST01", screenId: opened.screenId, fields: [{ id: 1, value: "WRKACTJOB" }], key: "ENTER" }),
      /The screen changed since you read it.*Nothing was typed: read it again/s
    );
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "X" }] }, true), /Give "screenId"/);
    assert.equal(h.hosts[0].aidRecords.length, 1, "only the sign-on");
    assert.equal(h.agent.names.length, 1);
    await call(h, "green_screen_send", { session: "IMWTEST01", key: "RESET" }, true);
  });

  it("signs off and closes a signed-on session the agent stopped waiting for", async () => {
    const controller = new AbortController();
    const h = harness({
      answers: [MENU, SIGN_ON],
      sysReqAnswers: [SYSREQ_MENU],
      ask: () => {
        controller.abort();
        return Promise.resolve(PASSWORD);
      },
    });
    await assert.rejects(h.tools.get("green_screen_open")!.call({}, controller.signal), /stopped waiting, so the green screen was signed off and closed/);
    assert.equal(h.hosts[0].sysReqs, 1, "signed off");
    assert.ok(h.hosts[0].ended);
    assert.deepEqual(h.agent.names, []);
  });

  it("refuses blocked commands before typing anything, however they are written", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    const sent = h.hosts[0].aidRecords.length;
    for (const value of ["PWRDWNSYS OPTION(*IMMED)", "qsys/endsbs *all", "SBMJOB CMD(DLTLIB LIB(PROD))", "CALL QCMDEXC PARM('CLRLIB X')"]) {
      await assert.rejects(
        call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value }], key: "ENTER" }),
        /on the user's list of commands the agent may not type \(ibmi-member-workspace\.greenScreen\.agentBlockedCommands\)/
      );
    }
    assert.equal(h.hosts[0].aidRecords.length, sent, "nothing was sent");
    assert.equal(h.agent.names.length, 1);
    const typed = await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "WRKACTJOB" }] });
    assert.match(String(typed.text), /WRKACTJOB/);
    h.setBlocked([]);
    await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "ENDSBS QBATCH" }] });
  });

  it("signs off through System Request option 90 when closing", async () => {
    const h = harness({ answers: [MENU, SIGN_ON], sysReqAnswers: [SYSREQ_MENU] });
    await call(h, "green_screen_open");
    const result = await call(h, "green_screen_close", { session: "IMWTEST01" });
    assert.deepEqual(result, { closed: "IMWTEST01", signOff: "signed off" });
    assert.equal(h.hosts[0].sysReqs, 1);
    const option = h.hosts[0].aidRecords.at(-1)!;
    assert.equal(option[12], AID.ENTER);
    assert.ok(option.includes(Buffer.from(ebcdic("90"))));
    assert.ok(h.hosts[0].ended);
    assert.ok(h.logs.some((line) => /signing off: System Request, option 90/.test(line)));
  });

  it("types nothing when the screen after System Request isn't its menu, and still closes", async () => {
    const h = harness({ answers: [MENU], sysReqAnswers: [MENU] });
    await call(h, "green_screen_open");
    const sent = h.hosts[0].aidRecords.length;
    const result = await call(h, "green_screen_close", { session: "IMWTEST01" });
    assert.match(String(result.signOff), /couldn't sign off \(the screen after System Request isn't its menu.*QDEVRCYACN/);
    assert.equal(h.hosts[0].aidRecords.length, sent, "option 90 wasn't typed into another screen");
    assert.ok(h.hosts[0].ended);
  });

  it("closes without signing off when the System Request menu doesn't come or nobody signed on", async () => {
    const h = harness();
    await call(h, "green_screen_open");
    assert.match(String((await call(h, "green_screen_close", { session: "IMWTEST01" })).signOff), /System Request menu didn't come/);
    await call(h, "green_screen_open", { signOn: false });
    assert.equal((await call(h, "green_screen_close", { session: "IMWTEST02" })).signOff, "it wasn't signed on, so there was no job to end");
    assert.equal(h.hosts[1].sysReqs, 0);
  });

  it("lets the user close a session, which refuses the agent's calls from then on", async () => {
    const h = harness({ answers: [MENU, SIGN_ON], sysReqAnswers: [SYSREQ_MENU] });
    await call(h, "green_screen_open");
    const closing = h.closers.get("IMWTEST01")!("Closed by the user.");
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", key: "ENTER" }), /is closing/);
    await closing;
    await assert.rejects(call(h, "green_screen_read", { session: "IMWTEST01" }), /has ended: Closed by the user/);
    assert.ok(h.logs.some((line) => /IMWTEST01: signed off/.test(line)));
  });

  it("doesn't run a queued call once closing has started", async () => {
    const h = harness({ answers: [MENU, MENU, SIGN_ON], sysReqAnswers: [SYSREQ_MENU] });
    await call(h, "green_screen_open");
    const first = call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "DSPJOB" }], key: "ENTER", waitMs: 200 });
    const queued = assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "1" }], key: "ENTER" }), /is closing/);
    // The first call has typed and is waiting for the IBM i; the second waits behind it.
    await new Promise((resolve) => setImmediate(resolve));
    const closed = h.closers.get("IMWTEST01")!("Closed by the user.");
    await first;
    await queued;
    await closed;
    assert.ok(!h.hosts[0].aidRecords.some((record) => record.includes(Buffer.from([ORDER.SBA, 20, 7, ...ebcdic("1")]))), "the queued value was never typed");
  });

  it("signs off every session when the tools are turned off or the server stops", async () => {
    const h = harness({ answers: [MENU, SIGN_ON], sysReqAnswers: [SYSREQ_MENU] });
    await call(h, "green_screen_open");
    await h.agent.closeAll("The green screen tools were turned off.");
    assert.deepEqual(h.agent.names, []);
    assert.equal(h.hosts[0].sysReqs, 1);
    assert.ok(h.logs.some((line) => /ended: The green screen tools were turned off/.test(line)));
  });
});

describe("green screen agent environment", () => {
  const typed = (h: Harness) => h.hosts[0].aidRecords.map((record) => record.subarray(13));
  const sent = (h: Harness, text: string) => typed(h).some((data) => data.includes(Buffer.from(ebcdic(text))));

  it("types the setup commands, sets Code for IBM i's library list and checks it on DSPLIBL before the agent gets the session", async () => {
    const h = harness({
      environment: PROOF,
      answers: [COMMAND_MENU, COMMAND_MENU, COMMAND_MENU, LIBL_PAGE_1, LIBL_PAGE_2, LIBL_PAGE_2, COMMAND_MENU],
    });
    const result = await call(h, "green_screen_open");
    assert.ok(sent(h, "ENV PROOF"));
    assert.ok(sent(h, "CHGLIBL LIBL(DEVLIB QGPL QTEMP) CURLIB(PROOFLIB)"));
    assert.ok(sent(h, "DSPLIBL"));
    const order = ["ENV PROOF", "CHGLIBL", "DSPLIBL"].map((text) => typed(h).findIndex((data) => data.includes(Buffer.from(ebcdic(text)))));
    assert.deepEqual([...order].sort((a, b) => a - b), order, "setup commands, then CHGLIBL, then DSPLIBL");
    assert.match(String(result.note), /Set up with ENV PROOF and Code for IBM i's library list: PROOFLIB, DEVLIB, QGPL, QTEMP\./);
    assert.match(String(result.text), /MAIN MENU/, "the agent gets the menu back");
    assert.equal(h.agent.names.length, 1);
    assert.ok(h.logs.some((line) => /library list checked on DSPLIBL: PROOFLIB, DEVLIB, QGPL, QTEMP/.test(line)));
  });

  it("sets the environment up even when the first screen needs no sign-on and signOn is false", async () => {
    const h = harness({
      environment: PROOF,
      first: COMMAND_MENU,
      answers: [COMMAND_MENU, COMMAND_MENU, LIBL_PAGE_1, LIBL_PAGE_2, LIBL_PAGE_2, COMMAND_MENU],
    });
    const result = await call(h, "green_screen_open", { signOn: false });
    assert.match(String(result.note), /Code for IBM i's library list: PROOFLIB, DEVLIB, QGPL, QTEMP/);
    assert.ok(sent(h, "CHGLIBL"));
  });

  it("stops setting up as soon as a close starts, so the sign-off isn't typed over", async () => {
    const h = harness({ environment: PROOF, answers: [COMMAND_MENU, COMMAND_MENU, SIGN_ON], sysReqAnswers: [SYSREQ_MENU] });
    const opening = call(h, "green_screen_open");
    let closing: Promise<void> | undefined;
    await new Promise((resolve) => setImmediate(resolve));
    h.hosts[0].onAid = (count) => {
      if (count === 2) {
        // The user clicks Close It right after the setup command was sent.
        closing = h.closers.get("IMWTEST01")!("Closed by the user.");
      }
    };
    await assert.rejects(opening, /closed while it was being set up/);
    await closing;
    assert.ok(!sent(h, "CHGLIBL"), "setup typed nothing after the close started");
    assert.ok(h.logs.some((line) => /IMWTEST01: signed off/.test(line)), "the sign-off went through");
  });

  it("closes the session when DSPLIBL doesn't show Code for IBM i's library list", async () => {
    const wrong = libraryPage([["QSYS", "SYS"], ["PROOFLIB", "CUR"], ["QGPL", "USR"], ["PRODLIB", "USR"]]);
    const h = harness({ environment: PROOF, answers: [COMMAND_MENU, COMMAND_MENU, COMMAND_MENU, wrong, wrong, COMMAND_MENU] });
    await assert.rejects(call(h, "green_screen_open"), /never work in the wrong environment: the library list isn't Code for IBM i's\. Expected PROOFLIB, DEVLIB, QGPL, QTEMP.*PRODLIB/s);
    assert.ok(h.hosts[0].ended);
    assert.deepEqual(h.agent.names, []);
  });

  it("closes the session when there is no command line, or a setup command leaves an error", async () => {
    const noCommandLine = harness({ environment: PROOF, answers: [MENU] });
    await assert.rejects(call(noCommandLine, "green_screen_open"), /no command line \(===>\) to type "ENV PROOF" on.*INLMNU\(MAIN\)/s);
    assert.ok(noCommandLine.hosts[0].ended);

    const error = buildRecord(OPCODE.OUTPUT_ONLY, Buffer.from([ESC, COMMAND.WRITE_ERROR_CODE, 0x22, ...ebcdic("COMMAND ENV NOT FOUND"), 0x27]));
    const failing = harness({ environment: PROOF, answers: [COMMAND_MENU, error] });
    await assert.rejects(call(failing, "green_screen_open"), /"ENV PROOF" failed: COMMAND ENV NOT FOUND/);
    assert.equal(typed(failing).filter((data) => data.includes(Buffer.from(ebcdic("CHGLIBL")))).length, 0, "nothing after the failed command");
  });

  it("types nothing with the profile's environment, and refuses before opening without a Code for IBM i library list", async () => {
    const h = harness({ answers: [COMMAND_MENU] });
    const result = await call(h, "green_screen_open");
    assert.equal(h.hosts[0].aidRecords.length, 1, "only the sign-on");
    assert.doesNotMatch(String(result.note), /Set up/);

    const empty = harness({ environment: { ...PROOF, currentLibrary: undefined, libraries: [] } });
    await assert.rejects(call(empty, "green_screen_open"), /no current library or library list.*ibmi-member-workspace\.greenScreen\.agentEnvironment/s);
    assert.equal(empty.opens, 0);
  });

  it("splits a long library list into CHGLIBL and ADDLIBLE, leaving the current library out of the list", () => {
    assert.deepEqual(libraryListCommands("PROOFLIB", ["devlib", "PROOFLIB", "QGPL"], 80), ["CHGLIBL LIBL(DEVLIB QGPL) CURLIB(PROOFLIB)"]);
    assert.deepEqual(libraryListCommands(undefined, ["A1", "B2", "C3"], 36), [
      "CHGLIBL LIBL(A1 B2) CURLIB(*CRTDFT)",
      "ADDLIBLE LIB(C3) POSITION(*LAST)",
    ]);
    const long = libraryListCommands("CUR", Array.from({ length: 30 }, (_, i) => `LIBRARY${String(i).padStart(2, "0")}`), 153);
    assert.ok(long[0].startsWith("CHGLIBL LIBL(LIBRARY00 ") && long[0].length <= 153);
    assert.ok(long.slice(1).every((command) => /^ADDLIBLE LIB\(LIBRARY\d\d\) POSITION\(\*LAST\)$/.test(command)));
    assert.equal(long.length - 1 + long[0].match(/LIBRARY\d\d/g)!.length, 30, "every library once");
  });

  it("reads library names from DSPLIBL rows and checks their order", () => {
    const text = "01 Display Library List\n05 Library     Type\n07 QSYS        SYS     System library\n08 PROOFLIB    CUR\n09 DEVLIB      USR\n23 F3=Exit";
    const seen = librariesOnScreen(text);
    assert.deepEqual(seen.filter((name) => name !== "DISPLAY" && name !== "LIBRARY"), ["QSYS", "PROOFLIB", "DEVLIB"]);
    assert.equal(inOrder(seen, ["PROOFLIB", "DEVLIB"]), true);
    assert.equal(inOrder(seen, ["DEVLIB", "PROOFLIB"]), false);
    assert.equal(inOrder(seen, ["PROOFLIB", "QGPL"]), false);
  });

  it("finds the command line only right after ===>", () => {
    const field = (id: number, row: number, column: number) =>
      ({ id, row, column, length: 70, value: "", modified: false, bypass: false, nonDisplay: false, shift: "alphaShift", numericOnly: false,
        adjust: "none", mandatoryEnter: false, mandatoryFill: false, autoEnter: false, fieldExitRequired: false, monocase: false, dupEnable: false }) as const;
    const text = "01 MAIN MENU\n02 Selection or command\n03 ===> ";
    assert.equal(commandLineField([field(1, 2, 30), field(2, 3, 7)], text)?.id, 2);
    assert.equal(commandLineField([field(1, 2, 30)], text), undefined);
  });
});

describe("green screen agent block list and test profile", () => {
  it("refuses a command split across fields or typed over several calls, when the key is pressed", async () => {
    const h = harness({ first: TWO_FIELDS });
    await call(h, "green_screen_open", { signOn: false });
    await assert.rejects(
      call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "ENDS" }, { id: 2, value: "BS *ALL" }], key: "ENTER" }),
      /name ENDSBS.*ENTER wasn't pressed, so nothing was sent/s
    );
    await call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "PWRDWN" }, { id: 2, value: "" }] });
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 2, value: "SYS" }], key: "F4" }), /name PWRDWNSYS/);
    assert.equal(h.hosts[0].aidRecords.length, 0, "nothing was sent");
    assert.ok(h.logs.some((line) => /refused: The fields ENTER would send name ENDSBS/.test(line)));
  });

  it("blocks GO menus on the list, however they are written", async () => {
    for (const value of ["GO POWER", "go qsys/power", "GO MENU(POWER)"]) {
      assert.equal(blockedCommandIn(value, DEFAULT_BLOCKED_COMMANDS), "GO POWER", value);
    }
    for (const value of ["GO MAIN", "POWER SUPPLY", "DSPLIB POWER"]) {
      assert.equal(blockedCommandIn(value, DEFAULT_BLOCKED_COMMANDS), undefined, value);
    }
    const h = harness({ answers: [COMMAND_MENU] });
    await call(h, "green_screen_open");
    await assert.rejects(call(h, "green_screen_send", { session: "IMWTEST01", fields: [{ id: 1, value: "go power" }], key: "ENTER" }), /GO POWER is on the user's list/);
  });

  it("requires a test profile that isn't the connection's own user", () => {
    const setting = "ibmi-member-workspace.greenScreen.agentSignOnUser";
    assert.throws(() => testProfileFrom("", "DEVUSER", setting), /need a test profile.*agentSignOnUser/s);
    assert.throws(() => testProfileFrom(undefined, "DEVUSER", setting), /need a test profile/);
    assert.throws(() => testProfileFrom("not valid!", "DEVUSER", setting), /not a valid user profile name/);
    assert.throws(() => testProfileFrom(" devuser ", "DevUser", setting), /names the user's own profile \(DEVUSER\)/);
    assert.equal(testProfileFrom(" testusr ", "DEVUSER", setting), "TESTUSR");
  });
});

describe("green screen agent helpers", () => {
  const field = (id: number, nonDisplay: boolean, bypass = false) =>
    ({ id, row: id, column: 10, length: 10, value: "", modified: false, bypass, nonDisplay, shift: "alphaShift", numericOnly: false,
      adjust: "none", mandatoryEnter: false, mandatoryFill: false, autoEnter: false, fieldExitRequired: false, monocase: false, dupEnable: false }) as const;

  it("finds the user and password fields of a sign-on screen", () => {
    assert.deepEqual(signOnFields([field(1, false), field(2, true), field(3, false)])?.password.id, 2);
    assert.deepEqual(signOnFields([field(1, false), field(2, true, false)])?.user.id, 1);
    assert.equal(signOnFields([field(1, false, true), field(2, true)]), undefined, "a protected field isn't the user field");
    assert.equal(signOnFields([field(1, true)]), undefined);
    assert.equal(signOnFields([field(1, false)]), undefined);
  });

  it("stops waiting when the signal aborts", async () => {
    const host = new FakeHost();
    const session = new GreenScreenSession(host, { codec, terminalType: TERMINAL_TYPE_24X80, wide: false, deviceName: "IMWTEST09" });
    sessions.push(session);
    const controller = new AbortController();
    const waiting = waitForScreen(session, 10_000, 5, controller.signal);
    controller.abort();
    assert.equal(await waiting, false);
  });

  it("finds blocked commands as whole words only", () => {
    assert.equal(blockedCommandIn("DSPLIB MYLIB", DEFAULT_BLOCKED_COMMANDS), undefined);
    assert.equal(blockedCommandIn("ENDSBSX", DEFAULT_BLOCKED_COMMANDS), undefined, "a longer name isn't the command");
    assert.equal(blockedCommandIn("go endsbs", DEFAULT_BLOCKED_COMMANDS), "ENDSBS");
    assert.equal(blockedCommandIn("ENDSBS", ["  endsbs ", "not a name!"]), "ENDSBS");
    assert.equal(blockedCommandIn("PWRDWNSYS", []), undefined);
    assert.deepEqual(blockedCommandList(undefined), DEFAULT_BLOCKED_COMMANDS);
    assert.deepEqual(blockedCommandList(["DLTF", 3]), ["DLTF"]);
  });

  it("says in Connect dialogs when the tools can type into a green screen", () => {
    assert.equal(toolsReachNote("Codex", false), "The tools only read the IBM i.");
    assert.match(toolsReachNote("Codex", true), /Codex can sign on to a green screen as your test profile \(after you type its password\) and type into it/);
  });
});
