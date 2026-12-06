# Change Log

## 1.8.17 - 2026-12-05

- **Green screen tests by AI agents, without taking over your screen.** An agent (IBM Bob's, Claude Code, Codex or GitHub Copilot) can drive a green screen with no tab, so a test of a program's screens runs while you keep working: no screenshots, and nothing types on your keyboard or moves your mouse. Turn on **Green Screen: Agent Tools** (`ibmi-member-workspace.greenScreen.agentTools`, off by default) and the research tools gain `green_screen_open`, `green_screen_read`, `green_screen_send` and `green_screen_close`. The green screen tab is unchanged; this is an additional option.
- **You see what the agent does.** A notification says when an agent opens a session (**Watch**, **Close It**), a status bar item counts the open sessions (click it to watch or close them; **Show AI Agent Green Screens** in the Command Palette does the same), and the **IBM i Green Screen Activity** output lists every step: signing on, each value typed and into which field, each key, refusals, the screen after each change, signing off and why the session ended. **Watch** shows a session live in a read-only tab beside your editor without taking the focus. Passwords are never logged.
- **A test profile is required.** Sessions sign on as **Green Screen: Agent Sign On User** (`greenScreen.agentSignOnUser`), which must be a profile other than your Code for IBM i user; its authority is the real limit on what the agent can do. VS Code asks you for its password once per session, and it goes straight into the sign-on screen: the agent never sees it. A failed sign-on closes the session, so the agent can't use up the profile's sign-on attempts (`QMAXSIGN`). The agent can't type into hidden fields or on a sign-on screen.
- **PROOF, not production.** Before the agent gets a session, the extension types your shop's **Agent Setup Commands** (`greenScreen.agentSetupCommands`, for example the command that switches to PROOF), sets Code for IBM i's current library and library list with `CHGLIBL` (and `ADDLIBLE` for what doesn't fit), and checks the result on `DSPLIBL`. Switch environments or add libraries such as DEV in Code for IBM i, and the next agent session follows. If anything doesn't check out, the session is signed off and closed. **Agent Environment** (`greenScreen.agentEnvironment`) set to `profile` keeps what the test profile sets up instead.
- **Blocked commands.** **Agent Blocked Commands** (`greenScreen.agentBlockedCommands`) lists commands the agent may not type: by default ending the system, subsystems and servers, clearing or deleting libraries, changing security, and the `GO POWER` menu. They are caught on their own, library-qualified, inside another command, split across fields or typed over several steps. This is a safety net, not a guarantee; other menu options and programs can do the same things.
- **Signing off.** Closing a session (the agent, **Close It**, turning the setting off, 30 idle minutes) signs off through System Request option 90, so no disconnected job is left holding locks. Agents can have 4 sessions open per VS Code window. All the new settings are user settings only. See **Green Screen** in the README.

## 1.8.16 - 2026-12-04

- **A 5250 green screen in an editor tab.** **Open Green Screen** (Command Palette, while connected) opens a 5250 session on the connected IBM i, so you can run a command line, a menu or a program's screens without leaving the editor; you sign on as usual. Each run opens a new tab, and closing the tab ends the session. The session goes through Code for IBM i's SSH connection to the IBM i's own Telnet server, so nothing crosses the network in clear text and no other port needs to be open. The IBM i needs its Telnet server running (`STRTCPSVR SERVER(*TELNET)`) and its SSH server allowing port forwarding (`AllowTcpForwarding`); the message says which is missing. Enter, Tab, the arrow keys, Page Up and Page Down, F1 to F12 (Shift for F13 to F24), paste and clicking to place the cursor do what the 5250 keys do (Backspace moves the cursor left; it doesn't delete), and the buttons above the screen cover Field Exit, Reset, Help, Attn, SysReq and the other keys. The IBM i's virtual devices are named `IMW` plus a slot from `01` to `99`, so the same names come back on every run and the IBM i reuses its devices. Only CCSID 37 (US English) is supported for now, and windows and selection lists arrive as plain fields.
- **Settings.** **Green Screen: Screen Size** (`ibmi-member-workspace.greenScreen.screenSize`) is 24 x 80 by default and can be 27 x 132. **Green Screen: Capture Host Records** (`ibmi-member-workspace.greenScreen.captureHostRecords`) is off by default and is for troubleshooting: it writes every record the IBM i sends, in hex, to the **IBM i Member Workspace** output panel, which VS Code also keeps in its log files on this computer. That holds screen contents, which can include values you typed when the IBM i displays them again; it never holds what you type. Both are user settings only and apply to the next session.
- **Privacy.** What you type, passwords included, is never logged. The output panel's `[5250]` lines (the Telnet negotiation, the time to the first screen, SSH errors, how the session ended) hold no screen data or typed input, so include them when you report a problem. See **Green Screen** in the README.

## 1.8.15 - 2026-12-01

- **Open Remote File says why it failed.** Since Code for IBM i 3.0.17, opening a member can fail with "file not found" even though the member is there. The message used to say only that the member "may no longer exist on the IBM i"; it now gives Code for IBM i's own reason and has **Show Log**. The first failure also runs a few checks and writes them to the **IBM i Member Workspace** output channel: the Code for IBM i version and connection, whether VS Code's file lookup and a direct download work, the library's iASP, which version of Code for IBM i's `OBJ_ATTR` helper is installed in the temporary library, what `OBJ_ATTR` returns for the member (with and without the iASP), and whether the member exists. The checks only read.

## 1.8.14 - 2026-11-01

- **Menus that went missing are back.** Right-click a member in Code for IBM i's Object Browser for **Investigate with AI** (and **Bob, Investigate** in IBM Bob), which VS Code had been leaving out. **Research on IBM i** now shows in Checked Out Members and Find Member as well as the Object Browser. VS Code accepts a submenu only once per right-click menu, dropped the extra ones, and listed warnings ("submenu was already contributed to the view/item/context menu") on the extension's page; those warnings are gone.

## 1.8.13 - 2026-10-11

- **Compile on IBM i, with the errors on your local file.** **Compile on IBM i…** (`Ctrl+Shift+Alt+B`, `Cmd+Shift+Alt+B` on macOS; the IBM i Member submenu, Checked Out Members, the Command Palette) offers to upload local changes first, runs one of Code for IBM i's member actions on the member's copy on the IBM i, then reads the compile's events file (EVFEVENT) and shows its errors, warnings and information on the local file in the Problems view, as **IBM i compile** messages. The notification sums it up and offers **Show Problems**, **Show Compile Listing** (the newest spooled file named after the member, as a read-only document) and **Show Job Log**. Messages in a checked-out copybook land on that copybook. **Run Action** keeps its meaning: Code for IBM i's local actions. See **Compile on IBM i** in the README.
- **Source dates, locally.** Checked-out members keep the IBM i's source dates (the date each line was last changed). Hover over a line for **Last changed on the IBM i: 2014-03-21**, or run **Toggle Source Dates in the Gutter** to see them next to every line, as in SEU. Lines you add or change locally have no date until they are uploaded, and the dates follow your edits (inserting lines above doesn't shift them). The dates are read with one extra query each time a member's text is downloaded (checkout, Refresh, upload); `ibmi-member-workspace.sourceDates` (user settings only) is `hover` by default, `gutter` or `off`. The research tools' `read_member_source` returns them with `includeDates`, so an agent can tell decades-old logic from last week's change. Members checked out earlier get their dates at their next Refresh, upload or re-checkout.
- **New Member… and Copy Member As…** add a source member on the IBM i (library, source file, name, source type, text) and check it out: `ADDPFM`, then `CPYSRCF` for a copy of a checked-out member's source, with the commands shown before they run. New Member is on the Checked Out Members title bar's **…** menu, on a source file in the Object Browser and in the Command Palette; Copy Member As is on a checked-out member.
- **Adopt a checkout folder, export and import a work item.** When the same checkout folder is opened from another workspace or computer, Checked Out Members is empty while the files are there. **Adopt Members Already in the Checkout Folder…** lists the files in the folder's layout that no checkout tracks, compares each with its copy on the IBM i, and tracks them in the current work item (in sync or with local changes; read-only files as reference copies; a member gone from the IBM i as deleted there), without changing any file. **Export Work Item…** writes the current work item's member list to a small JSON file (names only), and **Import Work Item…** checks those members out into the current work item on the same system. All three are on the title bar's **…** menu.
- **Who has the member open.** **Show Member Locks…** (the Research on IBM i submenu, or `LIBRARY/SOURCEFILE(MEMBER)` from the Command Palette) lists the jobs that hold a lock on a member or its file (`QSYS2.OBJECT_LOCK_INFO`), with each lock's state and status, this connection's own job marked. After a single-member checkout, a notice says when another job has the member open, since an upload would fail or overwrite what that person is editing.
- **Checkout badges in the Object Browser.** Members you have checked out show the same badges as in the Explorer (↑ ↓ ! ✕ RO) on Code for IBM i's Object Browser, and **CO** when in sync, with the work item in the tooltip, so you see while browsing the IBM i what is already on your computer.
- **Find All Dependencies as a diagram.** The list's title bar has **Show as Diagram**, which opens the walk as a Markdown document with a Mermaid graph (dashed arrows to members whose source wasn't found) and the same tree as text. With the *Markdown Preview Mermaid Support* extension installed, the preview opens with the picture. **Show Dependency Diagram** shows the last walk again.
- **Reminders.** Members checked out for change for 14 days or longer (`ibmi-member-workspace.staleCheckoutDays`; 0 turns it off) show their age in Checked Out Members, and a notice after connecting lists them. When the connection drops with changes not uploaded, a notice names the members (they stay on your computer); after you connect again, one offers **Upload All…** for them.
- **Three more research tools for Bob, Claude Code, Codex and GitHub Copilot**, all read-only: `list_objects` (what a library holds, by type or generic name, with each object's text, size, last use and source member), `find_field_usage` (the files and tables defining a field, and the source members using it, with the matching lines), and `list_member_locks` (who has a member open). `describe_object` now also describes a command, data area, data queue or job description (`objectType` `*CMD`, `*DTAARA`, `*DTAQ`, `*JOBD`), with a data area's value, and a job description's request data, only while `researchTools.allowDataSamples` is on. **Find Field Usage…** is on the Research on IBM i submenu too. The rules files written for the agents mention the new tools; a folder you connected gets the update when the extension starts.
- Internal: a smoke test starts a real VS Code with the bundled extension and a stub standing in for Code for IBM i, checks that it activates and that every command the manifest promises is registered (`npm run test:smoke`; CI runs it on Linux). One subscription to Code for IBM i's connect and disconnect events serves every listener, and one report document provider serves every research result. Nothing changes in how the extension works.

## 1.8.12 - 2026-10-09

- **Faster refresh.** Refreshing a selection of members, a source file or every checkout now compares members four at a time, as batch checkouts download them, so a refresh of many members takes a fraction of the time. Cancel lets the members under way finish. Find Member, Find Dependencies and the research tools now look for a program in all the search libraries with one query instead of one per library.
- **Uploads can't hang.** An upload the IBM i never answers now gives up after 2 minutes with a message, as downloads have since 1.8.0, so upload on save can't be stuck until a disconnect.
- Internal: the extension ships as one bundled file (`dist/extension.js`), so it loads faster and the VSIX is smaller; CI builds the VSIX on every push and keeps it as an artifact. Linting now uses type information (no dropped promises in extension code). The refresh runner and the checkout path are tested modules. Nothing changes in how the extension works.

## 1.8.11 - 2026-10-09

- **Research on IBM i, for you.** The questions the AI research tools answer are on the menus too: right-click a member in Checked Out Members, Find Member, the Object Browser, the editor or the Explorer for **Find Where Used…** (with **Bring for Reference** for the programs found), **Describe File…**, **Describe Program…**, **Service Program Exports…** and **Show Job Log…**. From the Command Palette each asks for a name, suggesting the member open in the editor. Results open as read-only documents you can search and copy. See **Research on IBM i** in the README.
- **Two more research tools for Bob, Claude Code, Codex and GitHub Copilot.** `sql_query` runs one read-only SQL statement (SELECT, WITH or VALUES) and returns its rows; it refuses anything that changes data or objects, CALL, SET and functions that run commands or reach other systems, adds a row limit, and, like `sample_file_data`, works only while `ibmi-member-workspace.researchTools.allowDataSamples` is on. `read_spool_file` reads a spooled file, by default the newest one of a name for your user profile (a compile listing is named after its program), so an agent can read why a compile failed; it can also list the matching spooled files. The rules files written for the agents mention both.

## 1.8.10 - 2026-10-09

- **Merge Back is a real three-way merge.** For a member changed both locally and on the IBM i, **Merge Back to IBM i** now opens VS Code's merge editor with the member as it was at checkout, the IBM i's copy now (**IBM i now**) and yours (**Local (yours)**). Changes that don't overlap are applied for you; only the lines both sides changed are left to decide. The result is your local file: save it, then Upload (or upload on save) sends it through the usual checks. The merge itself no longer writes to the IBM i, so the line-length and CCSID checks always apply. Once the result is saved, the IBM i's copy you merged against becomes the baseline, so the upload doesn't ask again about those remote changes. When only one side changed, Merge Back offers **Upload** or **Re-checkout** instead, since there is nothing to merge.
- **Compare with IBM i** and **Show Changes Since Checkout**, on the same menus (Checked Out Members, the editor, the Explorer and the Command Palette): the IBM i's copy, or the member as it was at checkout, on the left, your local file on the right and editable. **Merge Back**, **Compare with IBM i** and **Show Changes Since Checkout** work on a multi-selection; Merge Back asks which members to merge. Upload's prompt about a member changed on the IBM i now offers **Merge Back**, and the warning after an upload the IBM i altered offers **Compare with IBM i**.
- The member's text at checkout is kept in the workspace's extension storage (next to the checkout list) from this version on, and dropped when the checkout is discarded. Members checked out earlier get it at their next Refresh or upload, while one side is still unchanged; until then their Merge Back is a two-way comparison, as before.

## 1.8.9 - 2026-10-09

- **Work on the open member without the side bar.** A checked-out member's editor now has **Upload to IBM i**, **Merge Back to IBM i** and **Refresh Remote Status** buttons in its title bar, and an **IBM i Member** submenu in the editor's and the Explorer's right-click menus with Upload, Merge Back, Refresh, Run Action, Check In Through Change Management, Open Remote File, Find Dependencies, Find All Dependencies, Compare With, Copy Member Path and Reveal in File Explorer. **Bob, Investigate** and **Investigate with AI** are in the editor's menu too. The same commands are in the Command Palette while a checked-out member is the active editor, and `Ctrl+Alt+U` (`Cmd+Alt+U` on macOS) uploads it, `Ctrl+Alt+M` opens Merge Back, `Ctrl+Alt+R` refreshes it and `Ctrl+Alt+K` checks it in. Actions that write to the IBM i aren't offered for reference copies or members deleted on the IBM i. See **From the Editor** in the README.

## 1.8.8 - 2026-10-07

- **Find Dependencies reads more CL and fixed-form RPG.** In CL it now finds the files `DCLF` declares, the SQL script `RUNSQLSTM` runs (listed with the copybooks), and `CALL`s inside a quoted `SBMJOB CMD('…')`, `ADDJOBSCDE CMD('…')` or `RQSDTA('…')`. In fixed-form RPG it finds `CALL 'PGM'` and `CALLB 'PROC'` in C-specs, in RPG IV and RPG III columns. Calls through a field are still skipped, since the name is only known at run time.
- The README's Settings table is grouped by task: checkout and sync, uploads, dependencies, change management, AI agents and IBM Bob, and Local Change History.
- Internal: the sorting, filtering, descriptions and icons of Checked Out Members and Find Member moved into modules with unit tests. Nothing changes on screen.

## 1.8.7 - 2026-10-07

- Internal: Local Change History's work-item handling (setting up the repository, switching and moving between work items, saving checkpoints) moved into its own module with unit tests. Nothing changes in how it works.

## 1.8.6 - 2026-10-06

- **Four more research tools for Bob, Claude Code, Codex and GitHub Copilot**, all read-only:
  - `compare_checkout` shows how a checked-out member differs from its copy on the IBM i, as a line-by-line diff, with its sync status.
  - `describe_object` describes a program or service program: ILE or OPM, text, owner, when it was created and last used, the source it was compiled from, its activation group, adopted authority, entry module, and the modules and service programs bound into it.
  - `read_job_log` reads the recent messages of the job the extension runs commands in, or of a job you name (for example your interactive job), so an agent can see why a command or compile failed.
  - `sample_file_data` returns the first rows of a file or table (10 by default, at most 100) so an agent can see what the data looks like. Rows can hold business data, so it stays off until you turn on `ibmi-member-workspace.researchTools.allowDataSamples` (user settings only).
  
  The rules files written for Bob and the agents mention the new tools; a folder you connected gets the update when the extension starts.

## 1.8.5 - 2026-10-06

- **Check Out All Members, and checkouts of several members, are faster.** Members are now downloaded four at a time instead of one after another, so a source file of a few hundred members takes a fraction of the time. The progress shows how many are done, Cancel still stops the downloads under way, and the result is the same: the same members and one checkpoint. Reference copies brought by Find Dependencies and the AI research tools are downloaded the same way.

## 1.8.4 - 2026-10-06

- **Members deleted on the IBM i are shown as such.** When a checked-out member no longer exists on the IBM i (deleted, renamed or moved), Refresh now marks it **deleted on IBM i**, with a ✕ badge in the Explorer and in Checked Out Members, instead of reporting an error every time. Your local copy is left as it is. The message offers **Remove from Checkouts** (the file stays on disk) or **Keep**. Upload, Merge Back, Run Action and Check In aren't offered for such a member, and an upload or re-checkout that finds the member gone says so; upload on save skips it. If the member comes back, the next Refresh shows its usual status again. The refresh summary, background refresh and the Member Workspace badge count these members. A member that can't be downloaded for another reason (a busy or dropped connection) is still reported as an error, not as deleted: the IBM i's catalog decides.

## 1.8.3 - 2026-10-06

- **Check in through change management.** Set `ibmi-member-workspace.changeManagement.checkinCommand` (user settings only) to the CL command that checks a member in to your change-management system, for example Rocket LMI's `ACMSLIB/ACMSCHKIN OBJ((&OPENSPF (&OPENMBR))) PROJECT(&PROJECT) DVP(&USER) REL(&RELEASE)`. Then right-click checked-out members for **Check In Through Change Management…**, or choose **Check In…** on the message after an upload. The exact commands are shown before they run. The project and release are suggested from the checkout when it was made with **Check Out Through Change Management…** here, otherwise the last ones you used. A member with changes not yet uploaded is refused with an **Upload to IBM i** button, and reference copies are never checked in. After a successful check-in you're asked whether to **Discard Checkout** (delete the local copy and stop tracking it) or **Keep** it. The command can use `&DEVLIB` (the library the member is checked out in), `&OPENSPF`, `&OPENMBR`, `&EXT`, `&OPENLIB` (the library it was checked out from, asked when it isn't known), `&PROJECT`, `&RELEASE` and `&USER`. See **Running Your Change-Management Check-In** in the README.
- The README's Settings table now lists the change-management settings.

## 1.8.2 - 2026-10-06

- Fix: **Find Member** treated `_` in a name as "any one character", so `ORD_HDR` also found `ORD1HDR`, and `%` or `_` typed in a member-text search matched anything. Both are now looked for literally. `*` (and `%`) in a name still stand for any characters.
- Fix: a research-tools request larger than 1 MB closed the connection without an answer, which the agent saw as a reset. It's now answered with a "request too large" error, and the next request is served as before.

## 1.8.1 - 2026-10-02

- Fix: **Configure Checkout Folder** refused to change the folder while members were tracked, even when Checked Out Members showed none. They were in another work item (such as members checked out without one), or on another IBM i system. It now says where they are and how many have unsent changes, and offers **Stop Tracking and Change Folder**. Their files stay where they are.

## 1.8.0 - 2026-10-02

- **The change-management checkout command can name the project and the developer.** `ibmi-member-workspace.changeManagement.checkoutCommand` now accepts `&PROJECT`, the project (task) you name each time, with the last one filled in, and `&USER`, the user profile Code for IBM i is connected with. For example, Rocket LMI's `ACMSLIB/ACMSCHKOUT OBJ((&OPENSPF (&OPENMBR))) PROJECT(&PROJECT) DVP(&USER) REL(...)` now runs without editing the setting for each change. Only valid IBM i names are filled in. The README also explains why to call the change-management command directly rather than through a wrapper program.
- **Find a program and check it out through change management, without a 5250 session.** The new **Find Member** panel below Checked Out Members finds source members by name or pattern in your search scope, or in other libraries from its title bar. It also finds the member a program was compiled from, and offers to search member text when nothing has that name. The results stay in the panel, and **Recent Searches** runs a search again. Right-click results for **Check Out Through Change Management…**, which runs your checkout command (for example Rocket LMI's `ACMSCHKOUT`) and then checks out the development library's copy here, ready to change, or for **Bring for Reference** or **Check Out for Change Here**. **Check Out Through Change Management…** is also on the right-click menu of Object Browser members and of Checked Out Members.
- **Claude Code and Codex in IBM Bob.** In Bob, the **AI Research Tools** section and **Investigate with AI** now offer Claude Code and Codex too, next to Bob's own agent, which works as before. Each keeps its own server and token, so disconnecting one never disconnects Bob. GitHub Copilot stays VS Code only.
- **A usual release you can change per checkout.** The change-management checkout command can use `&RELEASE`, filled in from the new `ibmi-member-workspace.changeManagement.release` setting (for example `MYGROUP/MYAPP/BASE`). At each checkout the release is shown, already filled in, so you can change it for that checkout, and a different release you used can become the default with **Make Default**.
- In Settings, the change-management checkout command now has a full-width box that wraps, so you can review the whole command. Line breaks you add are joined with spaces when it runs.
- Fix: a checkout could hang at "Checking out…" until you disconnected, when the IBM i didn't answer a request (a busy or stuck connection, or a locked member). Every download now stops with a message after 2 minutes, and **Cancel** stops the member being downloaded at once, without writing anything. Checking out a single member now shows its progress, with Cancel. A wait of more than 10 seconds is noted in the output panel, and a change-management command that runs more than 5 minutes stops with a hint to look for a job waiting for a reply.
- Fix: when the change-management checkout command failed, only its last three messages were shown, which for Rocket LMI are just "ACMSCHKOUT ended ABNORMALLY" (CMS9913) and SQL0443. The message that says why is now shown first, including messages the command left in the job log.

## 1.7.13 - 2026-10-02

- **Claude Code, Codex and GitHub Copilot can research your IBM i programs**, as IBM Bob's agent does in Bob. In VS Code, a new **AI Research Tools** section above Checked Out Members connects an agent to the same read-only research tools: what a program uses, what uses it, file layouts, and the source behind them. Claude Code gets the server in the workspace's `.mcp.json`, Codex in `.codex/config.toml`, and Copilot through VS Code's chat (VS Code 1.101 or later), with no file. Connect lets Claude Code and Codex use the tools without asking, and can add the same rules Bob gets. The token is kept out of Git, a committed `.mcp.json` is never given it, and Disconnect replaces it. Nothing runs until you connect an agent. See **Using with Claude Code, Codex and GitHub Copilot** in the README.
- **Investigate with AI.** Right-click members for **Analyze Relationships**, **Explain Program** or **Deep Dive**, the same prompts as **Bob, Investigate**. The prompt opens in Claude Code, Copilot Chat or Codex, ready for you to review and send.
- In IBM Bob, everything works as before.

## 1.7.12 - 2026-10-02

- **Status in the Explorer.** Checked-out files now show their sync status in VS Code's Explorer, on editor tabs and in Checked Out Members: **↑** for local changes not yet uploaded, **↓** for a member changed on the IBM i, **!** for a conflict, and **RO** for a read-only reference copy. Members in sync show nothing. Hover over a file for details.

## 1.7.11 - 2026-10-02

- **Quicker refresh.** **Refresh All Remote Status** and refreshing a source file group now ask the IBM i, with one query per source file, which members changed since they were last compared, and download only those. The others only have their local copy read, so refreshing hundreds of unchanged members takes seconds. Refreshing one member, or a selection, still downloads and compares each one, and an upload still always checks the member on the IBM i first.
- **Background refresh, if you want it.** Two new user settings refresh your checkouts' status quietly: `ibmi-member-workspace.backgroundRefresh.onConnect` when Code for IBM i connects, and `ibmi-member-workspace.backgroundRefresh.intervalMinutes` every so many minutes (at least 5). Both are off by default. When a member you changed locally turns out to have changed on the IBM i too, a notification offers **Merge Back**.
- A badge on the Member Workspace icon shows how many members changed on the IBM i, with or without local changes.

## 1.7.10 - 2026-10-02

- **Checks before uploading.** Upload to IBM i and upload on save now check the local copy for lines longer than the source file holds, and for characters the member's CCSID can't store, such as the typographic quotes, dashes and ellipses that word processors and AI tools add. Until now the IBM i cut these lines off or replaced these characters, and you found out only afterwards. You're now asked to **Upload Anyway** or **Show Problems** first, even when upload on save is `silent`. A multi-member upload skips those members and lists them in the output panel.
- The same problems are underlined in the editor as you type and listed in the Problems view. A quick fix replaces typographic characters with plain text, one at a time or all at once. The line length and CCSID are read when you check out a member and kept with the checkout, so the checks also work offline. For members checked out with an earlier version, they're read at the next refresh or upload.

## 1.7.9 - 2026-09-30

- Fix: **Re-checkout** from a Refresh notification could overwrite local edits. The notification that says your local copy has no changes (or that the local file no longer exists) can stay open while you keep working, so edits saved in the meantime were replaced without a warning. Re-checkout now checks the local copy again first, and if it has changes that aren't on the IBM i, asks before discarding them and suggests Merge Back instead.

## 1.7.8 - 2026-09-30

- In Settings, **Dependencies: Search Scope** now shows **Automatic** as its default instead of an empty choice, and names each scope: **Automatic** (Search Libraries when `dependencies.searchLibraries` lists some, otherwise Library List), **Library List**, **Search Libraries** and **All User Libraries**. Nothing changes in how dependencies are searched.

## 1.7.7 - 2026-09-30

- **Choose where Find Dependencies looks.** The new `ibmi-member-workspace.dependencies.searchScope` setting searches your **library list** (as shown in Code for IBM i), only your **specific** search libraries (`dependencies.searchLibraries`), or **everywhere**: every library except IBM's, with your library list first. Everywhere reads the whole system catalog, so it can take a while on a large system. When the setting isn't set, nothing changes: your search libraries if you listed some, otherwise your library list. To search somewhere else once, click the library button in the dependency list's title bar. When sources aren't found, the warning offers **Search All User Libraries**.
- Fix: Find Dependencies searched libraries outside your library list or search libraries whenever a dependency named one, for example the library DSPPGMREF says a program was compiled from, a cross-reference row, or `/COPY OTHERLIB/QCPYSRC,X`. With the library list or specific libraries, it now looks for that member by name inside them instead, and the output panel lists the libraries it skipped.

## 1.7.6 - 2026-09-30

- **Run your change-management checkout from Find Dependencies.** Set `ibmi-member-workspace.changeManagement.checkoutCommand` (user settings only) to the CL command that checks a member out in your change-management system, such as Rocket LMI. **I Need to Change Some…** then asks for the development library, shows the exact command for each member, runs them on the IBM i when you choose **Run**, and offers **Check Out from DEVLIB** to check out the development copies here. The command can use `&OPENLIB`, `&OPENSPF`, `&OPENMBR`, `&EXT` and `&DEVLIB`. A failed member is reported with the IBM i's message and doesn't stop the others, and nothing runs while a different IBM i is connected. Without the setting, the steps are explained as before. See **Running Your Change-Management Checkout** in the README.

## 1.7.5 - 2026-09-30

- **Find Dependencies reads COBOL.** For CBLLE, SQLCBLLE, CBL and SQLCBL members, the source scan finds copybooks from `COPY` (with or without `OF`/`IN` a source file and library), `EXEC SQL INCLUDE`, the files whose record formats `COPY DDS-…` copies, and the tables, views and procedures of embedded SQL. Comment lines and columns 73–80 are ignored. A copybook named without a source file is looked for in `QCBLLESRC` first. Find All Dependencies reads a COBOL member's copybooks as COBOL, whatever their source type, so nested `COPY` statements are found too.

## 1.7.4 - 2026-09-30

- **Upload on save for one member.** When a checked-out member is open, the status bar shows its upload-on-save mode, even while `autoUploadOnSave` is `off`. Click it, or run **Change Upload on Save for This Member**, to choose **Off**, **Ask** or **On** for that member alone, or **Use Setting** to follow the setting again. For example, keep the setting `off` and turn it on only for the member you're testing. The choice is kept with the checkout, survives a re-download, and is never read from workspace files. In `ask` mode, **Always Upload** switches only that member when it has its own choice. Reference copies never upload, and a change made on the IBM i still always asks.

## 1.7.3 - 2026-09-30

- Internal: the checkout index is loaded and saved by its own module, now covered by unit tests. Checkouts are stored exactly as before, and nothing changes in how the extension works.

## 1.7.2 - 2026-09-29

- **Find All Dependencies.** A new right-click command in Checked Out Members, just below **Find Dependencies…**, finds what a member uses, what those members use, and so on: nested copybooks, a called program's own programs and files, and a file's field-reference file. Each member's source is read from the IBM i as it goes, and nothing is written until you choose. Each member in the list says how it was reached (*via ORD200 → ORDHDR*). The search looks into each member once, and it stops to ask **Keep going?** after `dependencies.transitive.maxDepth` levels (3 by default) or `dependencies.transitive.maxMembers` members (50 by default). You can cancel it and still choose from what was found. Find Dependencies is unchanged and still finds direct dependencies only.
- Fix: if you switched Code for IBM i to another system while an upload, refresh, checkout or Bob's reference copies were running, the rest of the work went to the system you had just connected. An upload could overwrite a member there that matched your checkout, and a batch checkout with **Discard Local Changes** could overwrite that system's unsent local edits. Those members are now refused (*Connected to X, not Y*) and counted as errors.
- Fix: a checkout that finished just as the connection dropped wrote its file but was left out of Checked Out Members.
- Fix: **Disconnect Bob from IBM i Research Tools** could keep the old token if the research tools restarted at the same moment.

## 1.7.1 - 2026-09-29

- In Checked Out Members, **Find Dependencies…** is now at the top of the right-click menu, just below **Bob, Investigate** in IBM Bob.

## 1.7.0 - 2026-09-29

- **Bob Research Tools section.** In IBM Bob, the Member Workspace side bar has a **Bob Research Tools** section above Checked Out Members. Until a folder is connected it shows a **Connect Bob to IBM i Research Tools** button, so you don't need the Command Palette. Once connected, it shows which workspace folders are connected (or turned off in Bob's MCP settings), whether the research tools are running, and which IBM i they read. Click a folder that isn't connected to connect it, and right-click a connected one to disconnect it. With `ibmi-member-workspace.bob.researchTools` off, the section says so and links to the setting. The section opens small, and its header shows the status in one line (for example *Connected · PUB400* or *Not connected*), so you can collapse it to just the header and still see the status; the side bar doesn't let an open section get shorter than about five rows. VS Code is unchanged.

## 1.6.0 - 2026-09-28

- **IBM i research tools for IBM Bob.** In IBM Bob, Bob's agent can find what a member uses, what uses a program or file (`find_where_used`), file and table layouts, service program exports, and member source. Run **Connect Bob to IBM i Research Tools** to add them to a folder's `.bob/mcp.json`. The tools run in a local server that only accepts requests from this computer with a token. None of them changes the IBM i: every member Bob looks at is brought as a **read-only reference copy**, and a member you checked out for change is never overwritten. VS Code is unchanged: no server, no commands, no files. See **Using with IBM Bob** in the README. Turn the tools off with `ibmi-member-workspace.bob.researchTools`. `ibmi-member-workspace.bob.whereUsedMaxLibraries` sets how many search libraries `find_where_used` reads when Bob names none (10 by default, up to 25). A call reads at most 25 libraries, and the result lists any that were left out. Each library's DSPPGMREF snapshot is indexed and reused for 15 minutes (at most 10 are kept), so repeated searches are fast, and IBM system libraries are never read. **Bob, Investigate** on the right-click menu (Checked Out Members, the Object Browser, and checked-out files in the Explorer) puts a ready-made **Analyze Relationships** or **Explain Program** prompt for the selected members into Bob's chat. You review it and press Enter.
- Fix: two DSPPGMREF or DSPDBR lookups running at the same time (for example Find Dependencies while Bob researches) could read each other's QTEMP results. They now run one at a time.
- **Find Dependencies finds SQL tables and procedures.** The source scan now also reads the tables and views embedded SQL uses (`FROM`, `JOIN`, `INSERT INTO`, `UPDATE`, `DELETE FROM`, `MERGE INTO`, skipping CTE names and `SESSION`/`QTEMP` tables), programs called through `EXTPGM` prototypes, and bound procedures from prototypes, SQL `CALL`, and CL `CALLPRC`. Tables are offered in a new **SQL tables and views** group. Procedures are counted, but not offered, since they have no member of their own.
- Faster batches: checking out, refreshing or bringing many members at once asked Git for the work item twice per member, starting thousands of Git processes for a large source file. The views and the work-item status bar now update at most four times a second during a batch, and the status bar asks Git once at a time.
- Faster dependency lookups: the source of the files and programs DSPPGMREF finds is looked up 25 objects per SQL statement instead of one statement each. If a statement fails, its objects are looked up one at a time as before.
- Fix: when a `find_where_used` refresh failed partway, later searches could reuse the half-written snapshot and miss callers. A snapshot being taken again is no longer reused. Failed snapshots also no longer leave extra files in QTEMP: at most 10 are ever made.
- Fix: the research tools read a checkout through a link. A link put in a checkout's place could hand Bob any file on the computer without Bob asking. Find Dependencies (which `find_member_dependencies` uses) read it the same way. Reading through a link below the checkout folder is now refused, as checkouts already do.
- Fix: **Connect Bob to IBM i Research Tools** kept every field of an existing `ibmi-member-workspace` entry in `.bob/mcp.json`, so a cloned project's `command` or `type` survived next to your token. Only your own `disabled`, `timeout` and `disabledTools` are kept now.
- In folders you connected, `.bob/mcp.json` now also gets the tools a new version adds (a tool you took out of `alwaysAllow` stays out), and `.bob/rules/ibmi-member-workspace.md` is updated when the extension starts. A rules file you edited is left alone: delete its first line to keep your own. Before, the rules file was never updated, and `.bob/mcp.json` only when the port or token changed.
- **Bob, Investigate → Deep Dive**: one walkthrough of a program or file for a developer new to it (callers, inputs and outputs, main logic with line numbers, business rules, error handling, non-obvious parts, change risks; for a file its layout, keys and the programs that use it). Bob writes it to `docs/DEEP_DIVE_<MEMBER>.md`, or for several members to a name it picks from their purpose, and never overwrites an existing document. Each member in a Bob, Investigate prompt now shows its source type.
- Fix: **Bob, Investigate** sometimes pasted the prompt into the open editor (then undid it) instead of Bob's chat, and could close and reopen a chat that was already open. It now opens Bob's chat view the way VS Code does, which never closes it, gives a hidden chat time to load, and tries a missed paste once more. A missed paste always lands in an editor, where it is undone, and never in the terminal. When Bob's chat was already open but another part of the window had the focus, the prompt didn't reach the chat box; it now does.
- Fix: `.bob/mcp.json` was kept out of Git only when the folder was the top of its repository. It is now also excluded in a folder further down. In a worktree or submodule, Connect warns you to add it to `.gitignore`.
- A research tool call names at most 250 libraries, and the log shortens long tool names.
- Cross-reference queries may return `KIND` values `table`, `view`, `procedure`, and `function`. **Changed:** `TABLE` and `VIEW` rows are now SQL tables rather than files. They are still matched to file source members.

## 1.5.3 - 2026-09-27

- Fix: on Windows, the generated `.gitignore` of a new system repository could still be written through a link to a missing file (1.5.2 fixed this on macOS and Linux only).

## 1.5.2 - 2026-09-27

Security fixes from a review of the extension. The ones you may notice are marked **Changed**.

- Fix: Git run by Local Change History could run programs from the checkout folder: a folder laid out as a bare repository (for example inside a cloned project) was used as the system repository and its `core.fsmonitor` command ran, and repository hooks such as `post-commit` ran despite checkpoints skipping hooks. The extension's Git commands now never run hooks or fsmonitor and never use a bare repository found there. **Changed:** hooks you installed in a checkout repository no longer run for the extension's commits.
- **Changed:** before its first Git write to a repository in a system folder that it didn't create, Local Change History asks whether to use it. Repositories you already use are kept without asking.
- **Changed:** a workspace's `.vscode/settings.json` turns Local Change History on only after you agree once for that workspace. **Set Up Local Change History** and user settings work as before, and workspaces already using it are not asked.
- **Changed:** `autoUploadOnSave` is read from user settings only, so a workspace can't turn on uploads. A value in workspace settings is ignored; set it in your user settings instead.
- Fix: a checkout could write outside the checkout folder when a library, file, member or source type held "..", "/" or "\". **Changed:** checking out a member whose names aren't valid IBM i system names now fails with a message instead.
- Fix: commands acted on the checkout details passed to them, so a `command:` link could upload or delete an arbitrary local file. They now act only on stored checkouts.
- Fix: checkouts, uploads, Merge Back, moves and discards followed symbolic links inside the checkout folder, so a planted link could redirect them to a file outside it. **Changed:** a member path through a link or junction below the checkout folder is refused; the checkout folder itself may still be a link.
- Fix: the dependency scan could freeze the extension host for minutes on a DDS line of repeated `REF(` or on a long run of CL continuation lines.
- The message for a checkout folder that Git says another account owns recommends a folder you own, and warns before suggesting `safe.directory`.
- Internal handoff notes (`HANDOFF.md`), included by mistake in the 1.4.0 to 1.5.1 packages, are no longer packaged.
- The generated `.gitignore` is never written through a link, and work-item names and start points can't be read as Git options.
- The extension declares that it doesn't run in untrusted workspaces (unchanged behavior). CI uses a read-only token and actions pinned to commits.

## 1.5.1 - 2026-09-27

- README: a ready-made `dependencies.crossReferences` entry for **Abstract R11** (`ABSTRACT` library). It finds copybooks from `CPYXRF` (with their exact source location), files and programs from `PGMREF`, and calls from `OBJREF`, and is skipped on systems without Abstract.

## 1.5.0 - 2026-09-25

- **Find Dependencies asks more sources, and only those the connected IBM i has.** Each source is checked on the system once per connection and left out when it isn't available. The list says which sources found each dependency and which weren't available.
  - **Source scan** now also finds the files an RPG program declares (F-specs and `dcl-f`, honoring `EXTDESC`) and `EXTNAME` data structures.
  - **DSPPGMREF** runs on the member's compiled program in the search libraries and finds the files, programs, and service programs it uses, pointing at the source each was created from.
  - **Cross-reference tools** such as Abstract, Pathfinder, or MDXREF plug in through `dependencies.crossReferences`: a SQL query per tool, optionally limited to systems where its library exists.
- `dependencies.sources` turns a kind of source off. `dependencies.searchLibraries` is now also where compiled programs are looked for.

## 1.4.0 - 2026-09-25

- **Find Dependencies.** Right-click a checkout, or follow the prompt after a single checkout, to see the copybooks (`/COPY`, `/INCLUDE`, `EXEC SQL INCLUDE`), called programs (CL `CALL`, `TFRCTL`), and referenced files (DDS `REF`, `REFFLD`, `PFILE`, `JFILE`) a member uses. Their source is looked up in the libraries set in `dependencies.searchLibraries`, or the library list.
- **Read-only reference copies.** Chosen dependencies are downloaded as reference copies: read-only on disk, shown with a lock icon, and never uploaded or merged back. Refresh offers **Update Reference Copy**. To change one, the extension points you to your change-management system (for example, Rocket LMI) and can copy the member paths.
- Dependencies whose source can't be found are listed with the line that refers to them.

## 1.3.0 - 2026-09-25

- **Upload on Save.** The new `ibmi-member-workspace.autoUploadOnSave` setting (`off`, `ask`, or `silent`) uploads a checked-out member when you save it in the editor. Saves without local changes are skipped. A member changed on the IBM i since checkout always asks before it is overwritten, and files changed by other tools are never uploaded automatically.
- A status-bar item shows the upload-on-save mode while it is on. Click it, or run **Change Upload on Save**, to switch modes.
- **Upload to IBM i** and upload on save share one code path, so they handle remote changes and truncated lines the same way.

## 1.2.4 - 2026-09-25

- Fix: Local Change History could fail with "write EPIPE" when a Git command finished before the extension had finished sending it input (seen on Linux, introduced in 1.2.3).

## 1.2.3 - 2026-09-25

- Fix: checking out or uploading many members at once (for example, **Check Out All Members** on a source file with about 1,000 members) no longer fails to save its checkpoint on Windows because the Git command line was too long.
- Fix: automatic checkpoints no longer hang or fail when your global Git config signs commits (`commit.gpgsign`) or runs hooks.
- Fix: switching to a work item whose name matches a folder in the checkout folder can no longer discard local edits in that folder.
- Fix: the repair of a misplaced checkout repository refuses to run when Git could not list the repository's contents, instead of treating it as empty and safe.
- A checked-out file deleted outside VS Code shows as **local file missing** in Checked Out Members right away. Refresh offers **Re-checkout** or **Remove from Checkouts**.
- Local Change History now requires Git 2.25 or later, and says so if an older Git is found.

## 1.2.2 - 2026-09-25

- Fix: a local file saved with a byte-order mark (BOM), for example by Windows PowerShell 5.1 or some AI tools, no longer shows as **Modified**, and no longer triggers the "IBM i copy differs" warning after upload.
- Fix: changing VS Code's `files.trimTrailingWhitespace` setting no longer turns members into **Modified** or **Conflict**. Trailing blanks on a line are never significant in source members.
- Existing checkouts are upgraded automatically the next time they are saved, refreshed, or uploaded. A member that was changed on both sides before the upgrade still shows as **Conflict** until you Merge Back.

## 1.2.1 - 2026-09-24

- Fix: **Upload to IBM i** no longer resets every source date (SRCDAT) to `000000`. When source dates are enabled in Code for IBM i, uploads save through Code for IBM i like an edit in its editor: unchanged lines keep their dates and changed lines are dated today. CRLF line endings in the local file no longer affect the dates.
- Fix: blank lines at the end of the local file are no longer uploaded as empty records, which broke compiles. Re-uploading a member removes an empty last record left by an earlier upload.

## 1.2.0 - 2026-09-23

- **Every checkout belongs to a work item.** While no work item is selected, checking out asks you to start or choose one; the first checkout of each session confirms the active work item. Members from different tickets no longer end up in the same work item by accident.
- **New work items start empty** instead of inheriting the current work item's files and members. You can still copy the current members, or move members that were checked out without a work item into the new one.
- **Move to Work Item…** moves checked-out members (including unsent local edits and sync status) to another work item. Members are saved in the target before they are removed from the source.
- The status bar and the Checked Out Members header show the active work item, and highlight **No Work Item**.
- Multi-member checkouts and uploads save one checkpoint for the batch, and prepare the repository once instead of once per member.
- Work items cannot be changed while a checkout, upload, or Merge Back is running, so a batch never lands in two work items.
- New work-item names are checked before anything changes, including names that differ only by case.
- Fix: a history repository that Git fails to open is no longer re-initialized. Re-initializing moved the current work item's files onto the default work item.
- Fix: checkpoints are no longer saved on a detached commit, where they would be lost.
- Fix: the status bar no longer shows the branch of an enclosing project repository before Local Change History is set up.
- Upgrading: members checked out on the default work item (`workspace`) stay there. The next checkout asks for a work item; choose **Start New Work Item**, then **Move current members** to turn them into a ticket. See **Local Change History → Work Items** in the README for diagrams of the new flow.

## 1.1.2 - 2026-09-23

- Fix: on Windows, **Switch Work Item** and Local Change History setup no longer fail with "Could not create an isolated history repository in the checkout folder".
- When Git rejects a checkout folder owned by another account (common on network drives), the error explains how to trust it with `safe.directory`.

## 1.1.1 - 2026-09-22

- Fix: whenever local and remote match (for example after a Merge Back or an identical edit on the IBM i), that content becomes the new baseline, so later local edits show as **local changes** instead of a false **conflict**, and **Upload** is no longer blocked.
- Fix: **Upload** and **Refresh** offer to save unsaved edits to checked-out files first, instead of using the stale copy on disk.
- Fix: re-downloading a member with local changes that were not sent to the IBM i now asks before discarding them. Multi-member re-downloads can keep those members instead.
- Fix: checkout ids no longer collide for names containing underscores (e.g. `MY_LIB/SRC` vs `MY/LIB_SRC`). Existing checkout indexes are converted automatically.
- **Discard Checkout** warns when members have local changes that were not sent to the IBM i.
- Saving a checked-out file updates its status to **local changes** right away, without contacting the IBM i.
- Refreshing a member whose local file was deleted offers **Re-checkout** or **Remove from Checkouts**.
- The Checked Out Members view explains how to check out a member when it is empty.
- A failed index save at the end of a batch is reported instead of hiding the batch summary.
- Edits made outside VS Code (AI tools, scripts, git) update a checkout's status to **local changes** automatically.
- Saving a checked-out member on the IBM i from VS Code outside **Merge Back** (e.g. from **Show Diff** or **Open Remote File**) refreshes its status right away, without a manual Refresh.
- **Re-download** and **Discard Checkout** now also warn about unsaved edits in an open editor, not just changes saved to disk.
- Fix: after **Upload**, the member is re-read from the IBM i and used as the new baseline. If the IBM i stored something different (e.g. lines longer than the record length were truncated), you're warned and the member shows **local changes**, instead of a later Refresh falsely reporting **remote changed**.
- Development: split command handlers out of `extension.ts` into `src/commands/`.

## 1.1.0 - 2026-09-22

- **Local Change History** — opt-in Git history stored at each system working directory (`checkout/<system>`), with guided author setup and actionable errors. This corrects the initial 1.1.0 layout, which could place `.git` at the checkout container.
- **Work items** — create or switch ticket-specific work items safely; checkout state and remote baselines are stored separately for each work item.
- **Automatic checkpoints** after checkout, upload, re-checkout, merge-back, and discard operations.
- **Save Checkpoint** and **View Local History** commands for manual recovery points and history access.
- Work-item switching protects unsaved and uncheckpointed changes instead of discarding them.
- Existing system repositories are adopted without changing their history or remotes. A recoverable migration restores legacy work-item branches and can archive, never delete, misplaced parent metadata after confirmation.

## 1.0.1 - 2026-09-21

- Require a visible, user-selected checkout folder before downloading any member.
- Store the selected folder and checkout index per VS Code workspace without changing project settings.
- Add first-run guidance and a **Configure Checkout Folder** command.
- Require an open folder or workspace for checkout operations.

# 1.0.0 - IBM i Member Workspace

- First release under the independent **IBM i Member Workspace** product identity.
- Uses separate Marketplace, command, settings, view, context-key, and storage identities so it can coexist with the original extension.
- Starts a new repository history while retaining GPL-3.0 licensing and attribution for the project from which it was derived.

- New **Remote changed** status: a member edited only on the IBM i is no longer reported as a conflict, and can be re-checked out safely. **Conflict** now means changed on both sides.
- **Upload to IBM i** now checks for changes made on the IBM i since checkout and asks before overwriting them. Multi-member uploads skip those members and list them in the output panel.
- Refresh All / source file / multi-select refreshes show per-member progress and can be cancelled. Refresh errors are logged to the output panel.
- The checkout index is written once per batch operation and saved atomically. An unreadable index is backed up and reported instead of being silently reset.
- Uses the current Code for IBM i API (`IBMi.getContent()` and `instance.subscribe()`) instead of deprecated calls.
- Requires VS Code 1.90 or later (the minimum for Code for IBM i 3.x).
- Development: upgraded to ESLint 10 (flat config), typescript-eslint 8 and TypeScript 6, which removes all deprecated packages and audit warnings. Added unit tests (`npm test`).
