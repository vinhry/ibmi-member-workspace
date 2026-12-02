import * as vscode from "vscode";
import { memberUri, remoteOpenProbe } from "../codeForIBMi";
import { errorMessage } from "../errors";
import { resolveMember, resolveMemberSelections } from "../prompts";
import { describeError, diagnoseRemoteOpen } from "../remoteOpenDiagnostics";
import { TreeItemType, formatMemberPath } from "../types";
import { CommandContext } from "./context";

export function registerViewCommands(ctx: CommandContext): void {
  const { context, service, treeProvider, treeView, log } = ctx;

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "ibmi-member-workspace.openLocalFile",
      async (item: TreeItemType, allSelections?: TreeItemType[]) => {
        const selections = resolveMemberSelections(service, item, allSelections);
        if (selections.length === 0) {
          return;
        }

        if (selections.length > 1) {
          const confirm = await vscode.window.showWarningMessage(
            `Open ${selections.length} local files in the editor?`,
            { modal: true },
            "Open"
          );
          if (confirm !== "Open") {
            return;
          }
        }

        const options: vscode.TextDocumentShowOptions | undefined =
          selections.length > 1 ? { preview: false } : undefined;

        for (const sel of selections) {
          try {
            const doc = await vscode.workspace.openTextDocument(
              vscode.Uri.file(sel.entry.localPath)
            );
            await vscode.window.showTextDocument(doc, options);
          } catch (err) {
            vscode.window.showErrorMessage(
              `Could not open ${formatMemberPath(sel.entry)}: ${errorMessage(err)}`
            );
          }
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "ibmi-member-workspace.openRemoteFile",
      async (item: TreeItemType, allSelections?: TreeItemType[]) => {
        const selections = resolveMemberSelections(service, item, allSelections);
        if (selections.length === 0) {
          return;
        }

        if (selections.length > 1) {
          const confirm = await vscode.window.showWarningMessage(
            `Open ${selections.length} remote files in the editor? This will contact the IBM i for each file.`,
            { modal: true },
            "Open"
          );
          if (confirm !== "Open") {
            return;
          }
        }

        const options: vscode.TextDocumentShowOptions | undefined =
          selections.length > 1 ? { preview: false } : undefined;

        let diagnosed = false;
        for (const sel of selections) {
          const entry = sel.entry;
          const uri = memberUri(entry);
          log.appendLine(`[remote] Opening ${formatMemberPath(entry)} as ${uri.toString()}`);
          try {
            const doc = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(doc, options);
            log.appendLine(`[remote] Opened ${formatMemberPath(entry)}`);
          } catch (err) {
            log.appendLine(`[remote] Could not open ${formatMemberPath(entry)}: ${describeError(err)}`);
            // Check the first failure step by step, so the log shows whether Code for IBM i's
            // member lookup, the download or the connection is at fault. Later ones repeat it.
            if (!diagnosed) {
              diagnosed = true;
              const lines = await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Window, title: `Checking why ${entry.memberName} didn't open` },
                () => diagnoseRemoteOpen(remoteOpenProbe(entry, uri))
              );
              for (const line of lines) {
                log.appendLine(`[remote] ${line}`);
              }
            }
            void vscode.window
              .showErrorMessage(`Could not open remote member ${formatMemberPath(entry)}: ${errorMessage(err)}`, "Show Log")
              .then((choice) => {
                if (choice === "Show Log") {
                  log.show(true);
                }
              });
          }
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "ibmi-member-workspace.runAction",
      async (item: TreeItemType, allSelections?: TreeItemType[]) => {
        const selections = resolveMemberSelections(service, item, allSelections);
        if (selections.length === 0) {
          return;
        }

        if (selections.length > 1) {
          const confirm = await vscode.window.showWarningMessage(
            `Run action against ${selections.length} selected members?`,
            { modal: true },
            "Run"
          );
          if (confirm !== "Run") {
            return;
          }
        }

        for (const sel of selections) {
          const localUri = vscode.Uri.file(sel.entry.localPath);
          await vscode.commands.executeCommand(
            "code-for-ibmi.runAction",
            localUri
          );
        }
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "ibmi-member-workspace.revealInExplorer",
      async (item: TreeItemType) => {
        const entry = resolveMember(service, item);
        if (!entry) {
          return;
        }
        await vscode.commands.executeCommand(
          "revealFileInOS",
          vscode.Uri.file(entry.localPath)
        );
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "ibmi-member-workspace.copyMemberPath",
      async (item: TreeItemType) => {
        const entry = resolveMember(service, item);
        if (!entry) {
          return;
        }
        const path = formatMemberPath(entry);
        await vscode.env.clipboard.writeText(path);
        vscode.window.showInformationMessage(`Copied: ${path}`);
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("ibmi-member-workspace.refreshView", () => {
      treeProvider.refresh();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("ibmi-member-workspace.expandAll", async () => {
      const roots = treeProvider.getChildren();
      for (const root of roots) {
        await treeView.reveal(root, { expand: true, select: false, focus: false });
      }
    })
  );

  const updateSearchState = () => {
    const term = treeProvider.getSearchTerm();
    vscode.commands.executeCommand(
      "setContext",
      "ibmi-member-workspace:searchActive",
      term.length > 0
    );
    if (term) {
      const count = treeProvider.getFilteredCount();
      treeView.message = `Filtering by "${term}" — ${count} match${count === 1 ? "" : "es"}`;
    } else {
      treeView.message = undefined;
    }
  };

  const applySearchTerm = async (value: string) => {
    treeProvider.setSearchTerm(value);
    updateSearchState();

    // TreeItem.collapsibleState only sets a node's state the first time it
    // renders — VS Code caches expand/collapse per node after that, so
    // toggling collapsibleState alone won't reopen a node that was already
    // collapsed once. Force matching groups open explicitly instead.
    if (value) {
      const roots = treeProvider.getChildren();
      for (const root of roots) {
        await treeView.reveal(root, { expand: true, select: false, focus: false });
      }
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("ibmi-member-workspace.search", () => {
      const previousTerm = treeProvider.getSearchTerm();
      let accepted = false;

      const input = vscode.window.createInputBox();
      input.title = "Search Checked Out Members";
      input.placeholder = "Filter by member name";
      input.value = previousTerm;

      input.onDidChangeValue((value) => {
        void applySearchTerm(value);
      });

      input.onDidAccept(() => {
        accepted = true;
        input.hide();
      });

      input.onDidHide(() => {
        if (!accepted) {
          void applySearchTerm(previousTerm);
        }
        input.dispose();
      });

      input.show();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("ibmi-member-workspace.clearSearch", () => {
      treeProvider.setSearchTerm("");
      updateSearchState();
    })
  );
}
