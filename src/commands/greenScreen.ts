import * as vscode from "vscode";
import { ForwardedChannel, ForwardingUnsupportedError, getConnection, onConnectionChange, openIBMiChannel } from "../codeForIBMi";
import { deviceNamePrefix, freeDeviceName, GreenScreenSession, MAX_DEVICE_SLOTS, tunnelErrorDetail, tunnelFailureMessage } from "../greenScreenSession";
import { openGreenScreenView } from "../greenScreenView";
import { codecFor, DEVICE_CODE_PAGES } from "../tn5250/ebcdic";
import { TERMINAL_TYPE_24X80, TERMINAL_TYPE_27X132 } from "../tn5250/telnet";
import { CommandContext } from "./context";

/** The IBM i's Telnet server port, reached from the IBM i itself. */
const TELNET_PORT = 23;
/** How long the IBM i's SSH server has to open the connection to its Telnet server. */
const OPEN_TIMEOUT_MS = 30_000;
const SCREEN_CCSID = 37;

/** Open Green Screen: a 5250 session on the connected IBM i in an editor tab. */
export function registerGreenScreenCommands(ctx: CommandContext): void {
  const sessions = new Set<GreenScreenSession>();
  const endAll = (reason: string) => {
    for (const session of [...sessions]) {
      session.end(reason);
    }
  };

  onConnectionChange(ctx.context, (event) => {
    if (event === "disconnected") {
      endAll("Code for IBM i disconnected.");
    }
  });
  ctx.context.subscriptions.push(
    { dispose: () => endAll("The extension was stopped.") },
    vscode.commands.registerCommand("ibmi-member-workspace.openGreenScreen", async () => {
      const connection = getConnection();
      if (!connection) {
        vscode.window.showErrorMessage("Not connected to IBM i.");
        return;
      }
      const codec = codecFor(SCREEN_CCSID);
      if (!codec) {
        vscode.window.showErrorMessage(`CCSID ${SCREEN_CCSID} is not available for the green screen.`);
        return;
      }
      const settings = vscode.workspace.getConfiguration("ibmi-member-workspace");
      const wide = settings.get<string>("greenScreen.screenSize", "24x80") === "27x132";
      const capture = settings.get<boolean>("greenScreen.captureHostRecords", false);
      const system = connection.currentHost;
      const title = `Green Screen ${connection.currentConnectionName || system}`;

      let channel: ForwardedChannel;
      try {
        channel = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: `Opening a green screen on ${system}…` },
          () => openIBMiChannel(TELNET_PORT, OPEN_TIMEOUT_MS)
        );
      } catch (err) {
        const message = err instanceof ForwardingUnsupportedError ? err.message : tunnelFailureMessage(err);
        ctx.log.appendLine(`[5250] Could not open a green screen on ${system}: ${message}`);
        if (!(err instanceof ForwardingUnsupportedError)) {
          ctx.log.appendLine(`[5250] SSH error: ${tunnelErrorDetail(err)}`);
        }
        vscode.window.showErrorMessage(message);
        return;
      }
      if (getConnection() !== connection) {
        channel.destroy();
        vscode.window.showErrorMessage("Code for IBM i disconnected while the green screen was opening.");
        return;
      }
      const opened = channel;

      // Picked after the wait, and added to `sessions` before the next one, so two opens can't take the same slot.
      const deviceName = freeDeviceName(
        deviceNamePrefix(vscode.env.machineId, connection.currentUser, system),
        new Set([...sessions].map((session) => session.deviceName))
      );
      if (!deviceName) {
        opened.destroy();
        vscode.window.showErrorMessage(`${MAX_DEVICE_SLOTS} green screens are already open on ${system} in this window. Close one and try again.`);
        return;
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
      ctx.log.appendLine(`[5250] Session started on ${system} as device ${deviceName} (${wide ? "27 x 132" : "24 x 80"}).`);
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
      openGreenScreenView(session, title, (message) => trace(`view error: ${message}`));
    })
  );
}
