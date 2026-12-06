import * as vscode from "vscode";
import { connectionLibraries, ForwardedChannel, ForwardingUnsupportedError, getConnection, onConnectionChange, openIBMiChannel } from "../codeForIBMi";
import { deviceNamePrefix, freeDeviceName, GreenScreenSession, MAX_DEVICE_SLOTS, tunnelErrorDetail, tunnelFailureMessage } from "../greenScreenSession";
import { openGreenScreenView } from "../greenScreenView";
import { codecFor, DEVICE_CODE_PAGES } from "../tn5250/ebcdic";
import { TERMINAL_TYPE_24X80, TERMINAL_TYPE_27X132 } from "../tn5250/telnet";
import { errorMessage } from "../errors";
import { type AgentEnvironment, MAX_AGENT_SESSIONS, type OpenedSession, testProfileFrom } from "../greenScreenAgent";
import { CommandContext } from "./context";

/** The IBM i's Telnet server port, reached from the IBM i itself. */
const TELNET_PORT = 23;
/** How long the IBM i's SSH server has to open the connection to its Telnet server. */
const OPEN_TIMEOUT_MS = 30_000;
const SCREEN_CCSID = 37;

/**
 * Every open session of this window, in tabs and opened by AI agents: their device names take
 * distinct slots, and they all end when Code for IBM i disconnects or the extension stops.
 */
const sessions = new Set<GreenScreenSession>();

/** A session that couldn't open, with the message to show. */
class OpenError extends Error {}

/**
 * Opens a 5250 session on the connected IBM i, with its device name, logging and channel
 * handling. `progress` shows a notification while the IBM i opens the tunnel (for the tab, not
 * for an agent). Rejects with an `OpenError` whose message says what went wrong.
 */
async function openSession(
  ctx: CommandContext,
  connection: NonNullable<ReturnType<typeof getConnection>>,
  options: { progress: boolean; by?: string }
): Promise<GreenScreenSession> {
  const codec = codecFor(SCREEN_CCSID);
  if (!codec) {
    throw new OpenError(`CCSID ${SCREEN_CCSID} is not available for the green screen.`);
  }
  const settings = vscode.workspace.getConfiguration("ibmi-member-workspace");
  const wide = settings.get<string>("greenScreen.screenSize", "24x80") === "27x132";
  const capture = settings.get<boolean>("greenScreen.captureHostRecords", false);
  const system = connection.currentHost;

  let channel: ForwardedChannel;
  try {
    const open = () => openIBMiChannel(TELNET_PORT, OPEN_TIMEOUT_MS);
    channel = options.progress
      ? await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Opening a green screen on ${system}…` }, open)
      : await open();
  } catch (err) {
    const message = err instanceof ForwardingUnsupportedError ? err.message : tunnelFailureMessage(err);
    ctx.log.appendLine(`[5250] Could not open a green screen on ${system}: ${message}`);
    if (!(err instanceof ForwardingUnsupportedError)) {
      ctx.log.appendLine(`[5250] SSH error: ${tunnelErrorDetail(err)}`);
    }
    throw new OpenError(message);
  }
  if (getConnection() !== connection) {
    channel.destroy();
    throw new OpenError("Code for IBM i disconnected while the green screen was opening.");
  }
  const opened = channel;

  // Picked after the wait, and added to `sessions` before the next one, so two opens can't take the same slot.
  const deviceName = freeDeviceName(
    deviceNamePrefix(vscode.env.machineId, connection.currentUser, system),
    new Set([...sessions].map((session) => session.deviceName))
  );
  if (!deviceName) {
    opened.destroy();
    throw new OpenError(`${MAX_DEVICE_SLOTS} green screens are already open on ${system} in this window. Close one and try again.`);
  }
  const trace = (line: string) => ctx.log.appendLine(`[5250] ${deviceName}: ${line}`);
  // Which channel event ended the session, and an error that comes after it.
  let firstChannelEvent: string | undefined;
  let channelError: string | undefined;
  let ended = false;
  const channelEvent = (event: string, error?: Error) => {
    if (ended) {
      if (error) {
        trace(`channel error after the session ended: ${error.message}`);
      }
      return;
    }
    firstChannelEvent ??= event;
    channelError ??= error?.message;
  };
  const session = new GreenScreenSession(
    {
      write: (data) => void opened.write(data),
      end: () => void opened.destroy(),
      onData: (listener) => void opened.on("data", listener),
      onClose: (listener) => {
        opened.on("end", () => {
          channelEvent("end");
          listener();
        });
        opened.on("close", () => {
          channelEvent("close");
          listener();
        });
      },
      onError: (listener) => void opened.on("error", (error) => {
        channelEvent("error", error);
        listener(error);
      }),
    },
    {
      codec,
      terminalType: wide ? TERMINAL_TYPE_27X132 : TERMINAL_TYPE_24X80,
      wide,
      deviceName,
      codePage: DEVICE_CODE_PAGES.get(SCREEN_CCSID),
      onHostRecord: capture ? (record) => ctx.log.appendLine(`[5250 host] ${deviceName} ${record.toString("hex")}`) : undefined,
      trace,
      onRecordSummary: capture ? trace : undefined,
    }
  );
  sessions.add(session);
  ctx.log.appendLine(`[5250] Session started on ${system} as device ${deviceName} (${wide ? "27 x 132" : "24 x 80"})${options.by ? ` ${options.by}` : ""}.`);
  session.onDidChange((change) => {
    if (change.error) {
      ctx.log.appendLine(`[5250] ${deviceName}: the IBM i's data stream was rejected: ${change.error}`);
    }
  });
  session.onDidEnd((reason) => {
    ended = true;
    sessions.delete(session);
    if (firstChannelEvent) {
      trace(`channel ${firstChannelEvent} came first${channelError ? `: ${channelError}` : ""}`);
    }
    ctx.log.appendLine(`[5250] Session ${deviceName} on ${system} ended: ${reason}`);
  });
  return session;
}

/** What the user sees of a session an AI agent opened, and how to close it. */
interface AgentSessionInfo {
  system: string;
  user: string;
  /** Signs off and ends it, as the agent's close does; set once the tools track it. */
  close?: (reason: string) => Promise<void>;
  /** Set by the user's first Close: a second one ends the session at once. */
  closing?: boolean;
  watch?: vscode.WebviewPanel;
}

/** Sessions opened for AI agents in this window, for the status bar item, watching and closing. */
const agentSessions = new Map<GreenScreenSession, AgentSessionInfo>();
let activityChannel: vscode.OutputChannel | undefined;
let statusItem: vscode.StatusBarItem | undefined;

/** The setting naming the user profile agents' green screens sign on as. */
const SIGN_ON_USER_SETTING = "greenScreen.agentSignOnUser";

/** Writes a line of what an agent did in session `device` to the activity output, for the user to follow. */
export function greenScreenActivity(device: string, text: string): void {
  const time = new Date().toTimeString().slice(0, 8);
  const [first, ...rest] = text.split("\n");
  activityChannel?.appendLine([`[${time}] ${device}: ${first}`, ...rest.map((line) => `    ${line}`)].join("\n"));
}

function updateStatus(): void {
  if (!statusItem) {
    return;
  }
  const count = agentSessions.size;
  if (count === 0) {
    statusItem.hide();
    return;
  }
  statusItem.text = `$(robot) ${count} AI green screen${count === 1 ? "" : "s"}`;
  statusItem.tooltip = `An AI agent has ${count === 1 ? "a green screen" : `${count} green screens`} open: ` +
    [...agentSessions].map(([session, info]) => `${session.deviceName} (${info.user} on ${info.system})`).join(", ") +
    ". Click to watch or close.";
  statusItem.show();
}

/** The test profile an agent's green screen signs on as; never the connection's own user. */
function agentSignOnUser(connectionUser: string): string {
  return testProfileFrom(
    vscode.workspace.getConfiguration("ibmi-member-workspace").get<unknown>(SIGN_ON_USER_SETTING),
    connectionUser,
    `ibmi-member-workspace.${SIGN_ON_USER_SETTING}`
  );
}

/** How an agent's green screen is set up after signing on, from the user's settings and Code for IBM i. */
export function agentEnvironment(): AgentEnvironment {
  const settings = vscode.workspace.getConfiguration("ibmi-member-workspace");
  const commands = settings.get<unknown>("greenScreen.agentSetupCommands");
  const { currentLibrary, libraryList } = connectionLibraries();
  return {
    mode: settings.get<string>("greenScreen.agentEnvironment") === "profile" ? "profile" : "codeForIBMiLibraryList",
    currentLibrary,
    libraries: libraryList,
    setupCommands: Array.isArray(commands) ? commands.filter((command): command is string => typeof command === "string") : [],
    settings: {
      mode: "ibmi-member-workspace.greenScreen.agentEnvironment",
      setupCommands: "ibmi-member-workspace.greenScreen.agentSetupCommands",
    },
  };
}

/** Opens a session with no tab for an AI agent's green screen tools, and shows the user that it did. */
export async function openAgentGreenScreen(ctx: CommandContext): Promise<OpenedSession> {
  const connection = getConnection();
  if (!connection) {
    throw new Error("Not connected to IBM i. Ask the user to connect with Code for IBM i.");
  }
  const user = agentSignOnUser(connection.currentUser);
  // One limit for the window: in IBM Bob, Bob's agent and the other agents each have a research server.
  if (agentSessions.size >= MAX_AGENT_SESSIONS) {
    throw new Error(`${MAX_AGENT_SESSIONS} AI agent green screens are already open in this window. Close one with green_screen_close first.`);
  }
  const session = await openSession(ctx, connection, { progress: false, by: "for an AI agent" });
  const info: AgentSessionInfo = { system: connection.currentHost, user };
  agentSessions.set(session, info);
  session.onDidEnd(() => {
    agentSessions.delete(session);
    updateStatus();
  });
  updateStatus();
  activityChannel?.show(true);
  void vscode.window.showInformationMessage(
    `An AI agent opened a green screen (${session.deviceName}) on ${info.system} and signs on as ${user}. ` +
    "Everything it does is listed in the Green Screen Activity output.",
    "Watch",
    "Close It"
  ).then((choice) => {
    if (choice === "Watch") {
      watchAgentSession(ctx, session);
    } else if (choice === "Close It") {
      void closeAgentSession(session, "Closed by the user.");
    }
  });
  return {
    session,
    user,
    system: info.system,
    setCloser: (close) => {
      info.close = close;
    },
  };
}

/** Shows an agent's session in a read-only tab, without taking the focus. */
function watchAgentSession(ctx: CommandContext, session: GreenScreenSession): void {
  const info = agentSessions.get(session);
  if (!info) {
    void vscode.window.showInformationMessage(`The green screen ${session.deviceName} has ended.`);
    return;
  }
  if (info.watch) {
    info.watch.reveal(undefined, true);
    return;
  }
  const panel = openGreenScreenView(
    session,
    `Watching ${session.deviceName} (AI agent)`,
    (message) => ctx.log.appendLine(`[5250] ${session.deviceName}: view error: ${message}`),
    { watchOnly: true }
  );
  info.watch = panel;
  panel.onDidDispose(() => {
    if (info.watch === panel) {
      info.watch = undefined;
    }
  });
}

/** Signs off and ends an agent's session, as the agent's close does; a second Close ends it at once. */
async function closeAgentSession(session: GreenScreenSession, reason: string): Promise<void> {
  const info = agentSessions.get(session);
  if (!info) {
    return;
  }
  if (info.closing) {
    session.end(`${reason} It was ended without waiting for the sign-off.`);
    return;
  }
  info.closing = true;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: `Signing off ${session.deviceName}…` },
    () => info.close ? info.close(reason) : Promise.resolve(session.end(reason))
  );
}

/**
 * Asks the user for the password an agent's green screen signs on with. It goes into the sign-on
 * screen only: it isn't kept, logged or returned to the agent. Gone when `signal` aborts.
 */
export async function askGreenScreenPassword(
  request: { user: string; system: string; device: string },
  signal: AbortSignal
): Promise<string | undefined> {
  if (signal.aborted) {
    return undefined;
  }
  const cancel = new vscode.CancellationTokenSource();
  const onAbort = () => cancel.cancel();
  signal.addEventListener("abort", onAbort);
  try {
    const password = await vscode.window.showInputBox(
      {
        title: `AI agent green screen on ${request.system}`,
        prompt: `An AI agent opened a green screen (${request.device}) and asks to sign on as ${request.user}. ` +
          "Type that user's IBM i password to let it, or press Escape to close the session. The agent never sees the password. " +
          "A wrong password counts toward the IBM i's limit of failed sign-ons (QMAXSIGN).",
        password: true,
        ignoreFocusOut: true,
      },
      cancel.token
    );
    return signal.aborted || !password ? undefined : password;
  } finally {
    signal.removeEventListener("abort", onAbort);
    cancel.dispose();
  }
}

/** Open Green Screen: a 5250 session on the connected IBM i in an editor tab. */
export function registerGreenScreenCommands(ctx: CommandContext): void {
  const endAll = (reason: string) => {
    for (const session of [...sessions]) {
      session.end(reason);
    }
  };

  activityChannel = vscode.window.createOutputChannel("IBM i Green Screen Activity");
  statusItem = vscode.window.createStatusBarItem("ibmi-member-workspace.agentGreenScreens", vscode.StatusBarAlignment.Left, 50);
  statusItem.name = "AI Agent Green Screens";
  statusItem.command = "ibmi-member-workspace.showAgentGreenScreens";
  statusItem.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");

  onConnectionChange(ctx.context, (event) => {
    if (event === "disconnected") {
      endAll("Code for IBM i disconnected.");
    }
  });
  ctx.context.subscriptions.push(
    { dispose: () => endAll("The extension was stopped.") },
    activityChannel,
    statusItem,
    vscode.commands.registerCommand("ibmi-member-workspace.openGreenScreen", async () => {
      const connection = getConnection();
      if (!connection) {
        vscode.window.showErrorMessage("Not connected to IBM i.");
        return;
      }
      const title = `Green Screen ${connection.currentConnectionName || connection.currentHost}`;
      let session: GreenScreenSession;
      try {
        session = await openSession(ctx, connection, { progress: true });
      } catch (err) {
        void vscode.window.showErrorMessage(err instanceof OpenError ? err.message : errorMessage(err));
        return;
      }
      openGreenScreenView(session, title, (message) => ctx.log.appendLine(`[5250] ${session.deviceName}: view error: ${message}`));
    }),
    vscode.commands.registerCommand("ibmi-member-workspace.showAgentGreenScreens", async () => {
      type Item = vscode.QuickPickItem & { run?: () => void };
      const items: Item[] = [];
      for (const [session, info] of agentSessions) {
        items.push(
          { label: `$(eye) Watch ${session.deviceName}`, description: `${info.user} on ${info.system}, read-only`, run: () => watchAgentSession(ctx, session) },
          { label: `$(close) Close ${session.deviceName}`, description: "Sign off and end the session", run: () => void closeAgentSession(session, "Closed by the user.") }
        );
      }
      if (agentSessions.size > 1) {
        items.push({
          label: "$(close-all) Close All",
          description: "Sign off and end every AI agent green screen",
          run: () => [...agentSessions.keys()].forEach((session) => void closeAgentSession(session, "Closed by the user.")),
        });
      }
      items.push({ label: "$(output) Show Activity", description: "What the agents did, step by step", run: () => activityChannel?.show() });
      const picked = await vscode.window.showQuickPick(items, {
        title: agentSessions.size > 0 ? "AI Agent Green Screens" : "No AI agent green screens are open",
        placeHolder: "Watch or close a green screen an AI agent opened",
      });
      picked?.run?.();
    })
  );
}
