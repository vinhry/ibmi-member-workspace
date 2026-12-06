# IBM i Member Workspace

<p>
  <img src="images/icon.png" alt="IBM i Member Workspace logo" width="128">
</p>

Bring IBM i source members into a local workspace, edit them offline, and synchronize changes safely using VS Code's built-in diff editor. Works with [Code for IBM i](https://marketplace.visualstudio.com/items?itemName=HalcyonTechLtd.code-for-ibmi).

> **Project origin:** IBM i Member Workspace is an independently maintained project derived from [IBMi Source Member Checkout](https://github.com/thomprl/ibmi-source-member-checkout), originally created by Ricky Thompson. It is distributed under GPL-3.0; see [NOTICE](NOTICE) for attribution.

## Why?

Editing source members directly through Code for IBM i saves straight to the IBM i on every keystroke-save. This extension lets you **check out a local copy**, work at your own pace, and **merge changes back** when ready — with full diff support and source date preservation. This allows AI tools to work with your source files locally.

Before the first checkout in each VS Code workspace, choose a visible local folder for member files. The extension never silently stores checked-out members inside its installation or private storage.

## First-Time Setup

1. Open a folder or `.code-workspace` file in VS Code.
2. When prompted, select **Choose Folder**, or run **IBM i Member Workspace: Configure Checkout Folder** from the Command Palette.
3. Select the directory that should contain checked-out members for this workspace.

The folder selection and checkout index are private to the current VS Code workspace and are not written to `.vscode/settings.json`. To change the folder later, run **Configure Checkout Folder** again. If members are still tracked, in any work item or on any IBM i system, you're told where they are and how many have changes not sent to the IBM i. You can then stop tracking them and choose the new folder: their files stay in the old folder, and Local Change History keeps its checkpoints. To keep them tracked instead, merge or discard them first.

## Features

### Check Out Members

Right-click a member in the Code for IBM i Object Browser and choose **Check Out Member**. The source downloads to a local file (named after the member, e.g. `EXAMPLE.RPGLE`, for correct compilation) organized by system, library, and source file, and shows up in the **Checked Out Members** panel.

Select multiple members (Ctrl/Shift-click) before checking out, and they're all downloaded together — if any are already checked out, you're asked once whether to re-download or skip them.

A checkout shows its progress and can be cancelled at any time; cancelling writes nothing for the member being downloaded. If the IBM i doesn't answer a download within 2 minutes, the checkout of that member stops with a message instead of waiting until you disconnect. The output panel notes any wait longer than 10 seconds.

### Check Out All Members

Right-click a **source file** (one level above members) and choose **Check Out All Members** to pull down every member it contains in one go. Since this can mean a lot of members, a confirmation dialog warns that it may take a while before starting. Members are downloaded four at a time; the progress shows how many are done, and Cancel stops the downloads under way. Whatever the order they arrive in, the result is the same: the same members, and one checkpoint.

### Protected Filter Members

Checkout is hidden by default for members in a protected (read-only) filter. Enable `ibmi-member-workspace.allowCheckoutFromProtectedFilter` to allow it when you deliberately want a local working copy of a protected source.

### Merge Back to IBM i

When a member changed both locally and on the IBM i, right-click it and choose **Merge Back to IBM i**. It opens VS Code's merge editor with three texts: the member as it was when you checked it out (the base), the IBM i's copy now (left, **IBM i now**) and your local copy (right, **Local (yours)**). Changes that don't overlap are applied for you; only the lines both sides changed are left for you to decide, with the merge editor's **Accept** buttons. The result is your local file: save it, then **Upload to IBM i** (or upload on save) sends it, with the usual checks. Nothing is written to the IBM i by the merge itself.

Once you save the merged result, the IBM i's copy you merged against becomes the checkout's baseline, so the upload doesn't ask again about those remote changes; a change made on the IBM i after that still does. If you save without having merged anything (the result is still your local copy), the baseline stays and the upload asks before overwriting the IBM i.

When only one side changed there is nothing to merge, and Merge Back says so: **Upload** when only your copy changed, **Re-checkout** when only the IBM i's did, with **Compare with IBM i** either way. Members checked out before 1.8.10 have no base text yet; their Merge Back is a two-way comparison instead (the IBM i's copy on the left, yours on the right, editable), until a Refresh or an upload keeps one. The base text is kept in the workspace's extension storage, next to the checkout list.

Two more comparisons are on the same menus: **Compare with IBM i** shows the IBM i's copy (left) against your local file (right, editable), for any checkout, and **Show Changes Since Checkout** shows what you changed since the member was checked out or last uploaded. Both work on a multi-selection, as does Merge Back, which asks which members to merge and opens a merge editor for each.

### Upload to IBM i

For a quick full replace, use **Upload to IBM i**. This overwrites the remote member with your local copy. When a change-management check-in command is set, the message afterwards offers **Check In…** (see **Running Your Change-Management Check-In**).

Changes that haven't reached the IBM i aren't forgotten: when the connection drops, a notice names the members with changes not uploaded (they stay on your computer), and after you connect again, one offers **Upload All…** for them. To compile the member on the IBM i after an upload, see **Compile on IBM i** under **From the Editor**.

When **Enable source dates** is on in Code for IBM i's connection settings (Source Code), the upload saves through Code for IBM i just like editing the member there: unchanged lines **keep their source dates**, and inserted or changed lines are dated today. Sequence numbers are renumbered, as when saving in the Code for IBM i editor. Line endings (CRLF or LF) in the local file do not affect the dates, and blank lines at the end of the local file are not uploaded, so the member never ends with empty records. When source dates are disabled, the confirmation warns that every date will be reset to 0.

Before uploading, the extension checks whether the member has changed on the IBM i since you checked it out. If it has, you're asked to **Overwrite Anyway** or **Merge Back** instead of silently losing the remote changes. In a multi-member upload, members changed on the IBM i are skipped and listed in the IBM i Member Workspace output panel.

After uploading, the member is read back from the IBM i. If what was stored differs from your local file (for example, a line longer than the record length was truncated), you're warned and the checkout stays **Modified** so you can review it with **Compare with IBM i**.

#### Checks Before Uploading

Before uploading, the local copy is checked for text the member can't hold:

- **Lines that are too long.** A source file holds a fixed number of characters per line (80 for a source file created with `RCDLEN(92)`), and the IBM i cuts off the rest of a longer line. Trailing blanks don't count.
- **Characters the member's CCSID can't store.** Typographic quotes (“ ”), dashes (– —) and ellipses (…), which word processors and AI tools often add, can't be stored in CCSID 37, for example, and the IBM i replaces them. Characters are checked for the common single-byte EBCDIC CCSIDs (37, 273, 277, 278, 280, 284, 285, 297, 500, 871, 1047, and 1140 to 1149). For other CCSIDs, only the line length is checked.

When either is found, you're asked to **Upload Anyway** or **Show Problems**. With upload on save, a notification asks instead, so it doesn't hold up your next save. In a multi-member upload, those members are skipped and listed in the IBM i Member Workspace output panel.

The same problems are underlined in the editor as you type, and listed in the Problems view. For typographic characters, the light bulb offers to replace them with plain text (`'`, `"`, `-`, `...`), one at a time or all at once in the file. Read-only reference copies aren't checked.

The source file's line length and CCSID are read when you check out a member and kept with the checkout, so the checks also work offline. For a member checked out with an earlier version, they're read at its next refresh or upload.

### Upload on Save

Set `ibmi-member-workspace.autoUploadOnSave` in your user settings to upload a checked-out member whenever you save it in the editor. Only user settings are read, so a workspace's `.vscode/settings.json` can't turn it on:

- **`off`** (default): upload only with **Upload to IBM i**.
- **`ask`**: after each save, a notification asks **Upload**, **Always Upload** (switches to `silent`), or **Not Now**.
- **`silent`**: upload without asking. Success shows briefly in the status bar.

Upload on save uses the same checks and messages as **Upload to IBM i**. If the member changed on the IBM i since checkout, you're always asked to **Overwrite Anyway** or **Merge Back**, even in `silent` mode. Lines too long for the source file and characters it can't store always ask too (see **Checks Before Uploading**). A save is skipped when:

- it has no local changes (for example, saving an unchanged file);
- Code for IBM i is not connected to the checkout's system, or the connection is read-only;
- a Merge Back is open for that member and its result not yet saved.

Rapid saves are combined into one upload. A save made while an upload is running is uploaded right after it. Only saves in the editor upload: files changed by other tools, such as AI agents or scripts, are never uploaded automatically.

While upload on save is on, the status bar shows **Auto-upload: Ask** or **Auto-upload: On**. Click it, or run **IBM i Member Workspace: Change Upload on Save**, to change the mode.

#### For One Member

When a checked-out member is open in the editor, the status bar shows its mode (for example **Auto-upload: Off**), even while the setting is `off`. Click it, or run **IBM i Member Workspace: Change Upload on Save for This Member**, to choose **Off**, **Ask** or **On** for that member alone, or **Use Setting** to follow the setting again. A member with its own choice shows **(this member)** in the status bar. For example, set the setting to `off` and turn it on only for the member you're testing.

The choice is kept with the checkout (it survives a re-download) and is never read from workspace files. In `ask` mode, **Always Upload** switches only that member to **On** when it has its own choice. Read-only reference copies never upload.

### Refresh Remote Status

Compares your local file, the live remote content, and the remote content as it was at checkout time (not just a stale comparison) to classify each checkout:

- **In sync** — local matches remote exactly
- **Modified** — you've edited locally; remote is unchanged (safe — nothing to lose)
- **Remote changed** — the member changed on the IBM i but your local copy is untouched (safe to re-checkout)
- **Conflict** — changed both locally *and* on the IBM i (re-checkout would discard your edits — review with Merge Back first)
- **Deleted on IBM i** — the member no longer exists on the IBM i (deleted, renamed or moved). Your local copy is kept

Local edits update the status to **Modified** automatically, whether you save in VS Code or another tool (an AI assistant, a script, git) writes the file. Saving the remote member from VS Code (from **Open Remote File**) also re-checks it. Changes made on the IBM i itself are detected by a refresh, which can also run in the background (see **Background Refresh**).

Refresh per member (inline icon or context menu, with a prompt to Re-checkout, Compare with IBM i or Merge Back when the remote has changed), per source file group, or for every checkout at once from the panel toolbar. Bulk refreshes show per-member progress and can be cancelled.

Refreshing a source file group or every checkout is quick: one query per source file asks the IBM i which members changed since they were last compared, and only those are downloaded. For the others, only the local copy is read. Refreshing one member, or a selection of members, always downloads and compares each one. Whatever a refresh found, an upload always checks the member on the IBM i first.

A badge on the Member Workspace icon shows how many members changed on the IBM i, with or without local changes, and how many were deleted there, as of their last refresh.

Members checked out for change for a long time show their age in Checked Out Members (for example *in sync 2026-09-01 · out 39 days*), and a notice after connecting lists them, with **Show**. The reminder starts at `ibmi-member-workspace.staleCheckoutDays` days (14 by default; 0 turns it off). Reference copies are never counted.

When a checked-out member no longer exists on the IBM i, Refresh marks it **deleted on IBM i** instead of reporting an error each time, and leaves your local file as it is. The message offers **Remove from Checkouts** (the file stays on disk) or **Keep**. Upload, Merge Back and Run Action aren't offered for such a member; an upload or re-checkout that finds the member gone says so. If the member comes back, the next Refresh shows its usual status again. A member that can't be downloaded for another reason (a busy or dropped connection) is reported as an error, not as deleted: the IBM i's catalog decides.

#### Status in the Explorer

Checked-out files also show their status in VS Code's Explorer, on editor tabs and in Checked Out Members:

| Badge | Meaning |
|---|---|
| **↑** | Local changes not yet uploaded |
| **↓** | Changed on the IBM i; your local copy has no changes |
| **!** | Changed in both places (a conflict): review it with Merge Back |
| **✕** | No longer exists on the IBM i; your local copy is kept |
| **RO** | Read-only reference copy |

Members in sync show nothing. Hover over a file for details. The badges are arrows rather than letters because, with Local Change History on, Git marks the same files with its own letters.

The same badges appear on the members in Code for IBM i's **Object Browser**, where a member in sync shows **CO** (checked out here), so you can see while browsing the IBM i which members are already on your computer, and in which work item (hover for it).

#### Background Refresh

To keep the status current without refreshing yourself, turn on either or both in your user settings:

- `ibmi-member-workspace.backgroundRefresh.onConnect`: refresh when Code for IBM i connects.
- `ibmi-member-workspace.backgroundRefresh.intervalMinutes`: refresh every so many minutes while connected (at least 5). `0`, the default, turns it off.

A background refresh is the quick refresh above, with its progress in the status bar. It waits while a checkout, upload or another refresh is running. When a member you changed locally turns out to have changed on the IBM i too, a notification offers **Merge Back**; when a member no longer exists on the IBM i, one offers **Remove from Checkouts**. Both settings are read from user settings only, so a workspace can't make the extension query your IBM i.

### Dependencies (Read-Only Reference Copies)

To understand a member you often need the members it uses. Right-click a checkout and choose **Find Dependencies…**. After you check out a single member, a notification also offers **Review Dependencies** when the member uses others (turn this off with `ibmi-member-workspace.dependencies.suggestAfterCheckout`).

#### Where dependencies come from

Find Dependencies asks up to three kinds of sources. Every IBM i is different, so each source is checked on the connected system, once per connection, and simply left out when it isn't available there. The list shows which sources found what, and which were not available (for example, "Found by source scan (4), DSPPGMREF (6) · Abstract: not available"). Details are in the IBM i Member Workspace output panel. Turn a kind of source off with `ibmi-member-workspace.dependencies.sources`.

**Source scan** (always available) reads the member's local copy:

| Source type | What is found |
|---|---|
| RPGLE, SQLRPGLE, RPGLEINC, RPG | `/COPY` and `/INCLUDE` (`LIB/FILE,MEMBER`, `FILE,MEMBER`, or `MEMBER`), `EXEC SQL INCLUDE`, externally described files (F-specs and `dcl-f`, honoring `EXTDESC`), `EXTNAME` data structures, SQL tables and views used by embedded SQL (`FROM`, `JOIN`, `INSERT INTO`, `UPDATE`, `DELETE FROM`, `MERGE INTO`), programs called through `EXTPGM` prototypes or a fixed-form `CALL 'PGM'`, and bound procedures (other prototypes, fixed-form `CALLB 'PROC'`, and SQL `CALL`) |
| CLLE, CLP, CL | `CALL` and `TFRCTL` programs, including calls inside `SBMJOB CMD(...)`, quoted or not, and `RQSDTA('...')`; `CALLPRC` procedures; files declared with `DCLF`; and the SQL script `RUNSQLSTM SRCFILE(...) SRCMBR(...)` runs, listed with the copybooks |
| PF, LF, DSPF, PRTF | Files named in `REF`, `REFFLD`, `PFILE`, and `JFILE` |
| CBLLE, SQLCBLLE, CBL, SQLCBL | `COPY` (`COPY MEMBER`, `OF`/`IN` a source file, optionally `OF`/`IN` a library or written `LIB/FILE`), `EXEC SQL INCLUDE`, files whose record formats are copied with `COPY DDS-…` (also `DDSR-`, `DD-`, `DDR-`), and the SQL tables, views and `CALL`ed procedures of embedded SQL. Comment lines and columns 73–80 are ignored. |

**DSPPGMREF** (program source only) finds the compiled program with the member's name in the search libraries and runs `DSPPGMREF` on it. This finds the files, programs, and service programs the object really uses, including files used only by embedded SQL. Each one points at the source member it was created from when the object records it; otherwise it's matched by name. It can't see copybooks, and it's skipped when the IBM i SQL services it needs aren't available or you aren't authorized.

**Cross-reference tools** such as Abstract, Pathfinder, or MDXREF already know an application's dependencies. Add one to `ibmi-member-workspace.dependencies.crossReferences` (user settings only) with a SQL query against its files:

```jsonc
"ibmi-member-workspace.dependencies.crossReferences": [
  {
    "name": "Abstract",
    // Skip this query on systems without the tool's library.
    "requiresLibrary": "XREFLIB",
    // Table and column names below are placeholders; use your tool's cross-reference files.
    "query": "SELECT REF_TYPE AS KIND, REF_OBJECT AS OBJECT FROM XREFLIB.OBJREFS WHERE OBJECT_NAME = {object}"
  }
]
```

- **Placeholders:** `{library}`, `{sourceFile}`, `{member}`, and `{object}` (the member name) are passed as parameters. Only a single `SELECT` (or `WITH … SELECT`) is accepted.
- **Columns:** return `KIND` and `MEMBER` or `OBJECT`.
  - `KIND` is `copybook`, `program`, `file`, `table` (also `VIEW`), or `procedure` (also `FUNCTION`), or an object type such as `*FILE`, `*PGM`, or `*SRVPGM`. Rows without a known kind are skipped.
  - Optionally return `LIBRARY` and `SOURCE_FILE` (where the **source** member is) for an exact match, and `LINE` and `TEXT` to show where it's used.
- **Across systems:** `requiresLibrary` skips the query where that library doesn't exist, and `systems` limits it to named hosts. One settings file therefore works across systems with and without the tool. A query that fails because its files are missing or not authorized isn't tried again until you reconnect.

##### Example: Abstract R11

Abstract (Fortra) keeps its cross-reference in the `ABSTRACT` library. Three of its files cover all three kinds of dependencies:

| File | Gives | Matched on |
|---|---|---|
| `CPYXRF` | Copybooks, with their exact source library, file, and member (`CPYSRL`, `CPYSRF`, `CPYSRM`) | The program's source member (`PRGSRM`) |
| `PGMREF` | Files (`WHOBJT = 'F'`) and programs (`WHOBJT = 'P'`) each program object uses | The program name (`WHPNAM`) |
| `OBJREF` | Programs called from the source (`CALLP`), with the command used (`CTYPE`) | The calling program (`PARNT`) |

```jsonc
"ibmi-member-workspace.dependencies.crossReferences": [
  {
    "name": "Abstract",
    "requiresLibrary": "ABSTRACT",
    "query": "SELECT 'copybook' AS KIND, CPYSRL AS LIBRARY, CPYSRF AS SOURCE_FILE, CPYSRM AS MEMBER, '/COPY ' || TRIM(CPYSRF) || ',' || TRIM(CPYSRM) AS TEXT FROM ABSTRACT.CPYXRF WHERE PRGSRM = {member} UNION SELECT CASE WHOBJT WHEN 'F' THEN 'file' ELSE 'program' END, CAST(NULL AS CHAR(10)), CAST(NULL AS CHAR(10)), WHFNAM, 'Abstract PGMREF of ' || TRIM(WHLIB) || '/' || TRIM(WHPNAM) FROM ABSTRACT.PGMREF WHERE WHPNAM = {object} AND WHOBJT IN ('F', 'P') AND WHFNAM NOT LIKE 'Q%' UNION SELECT 'program', CAST(NULL AS CHAR(10)), CAST(NULL AS CHAR(10)), CALLP, TRIM(CTYPE) || ' ' || TRIM(CALLP) || ' in ' || TRIM(PARNT) FROM ABSTRACT.OBJREF WHERE PARNT = {object} AND CALLP NOT LIKE 'Q%'"
  }
]
```

- **Copybooks** come with their exact location, so that member is checked out. **Files and programs** come by name only, because `PGMREF` and `OBJREF` record *object* libraries, not source libraries. Their source is found in the search scope (see **Finding the source**).
- `NOT LIKE 'Q%'` leaves out IBM system objects such as `QSQLOPEN`, which have no source. Remove it if your own objects start with Q.
- The same object used by a program in two libraries is listed once.
- Before adding it, check that the library name matches your installation: `DSPOBJD OBJ(QSYS/ABSTRACT) OBJTYPE(*LIB)` should show "ABSTRACT R11". To try the query, run it in Code for IBM i's SQL editor with `{member}` and `{object}` replaced by a quoted program name.

#### Finding the source

Where each dependency is looked up on the IBM i is set by `ibmi-member-workspace.dependencies.searchScope`:

| Scope | Searches |
|---|---|
| **Automatic** (default) | **Search Libraries** when `dependencies.searchLibraries` lists some, otherwise **Library List**, as in earlier versions. |
| **Library List** | The connection's current library and library list, as shown in Code for IBM i. |
| **Search Libraries** | Only the libraries in `ibmi-member-workspace.dependencies.searchLibraries`, in order. List both your object and source libraries, since DSPPGMREF looks for compiled programs there too. |
| **All User Libraries** | Every library except IBM's (`Q…` and `#…` libraries, apart from `QGPL` and `QUSR…`), with the library list first. This reads the whole system catalog and can take a while on a large system. |

With **Library List** and **Search Libraries**, Find Dependencies never leaves those libraries. A dependency that names another library, for example the library DSPPGMREF says a program was compiled from, a cross-reference row, or `/COPY OTHERLIB/QCPYSRC,X`, is looked for by name (and source file) inside them instead. The output panel lists each library that was skipped. With **All User Libraries**, a library named in the source is matched exactly.

To search somewhere else just once, click the library button in the list's title bar and choose **Library List**, **Search Libraries** or **All User Libraries**. The search runs again there, and the setting doesn't change. When some sources aren't found, the warning also offers **Search All User Libraries**. Bob's research tools read the library list when a call names no libraries and the scope is **All User Libraries**, since where-used can't read every library. A copybook named without a source file is looked for in `QRPGLESRC` first, or `QCBLLESRC` for COBOL. Only source members that can build a program are offered for a `CALL`, and only file source for a `REF`.

A list shows what was found, grouped into copybooks, called programs, referenced files, and SQL tables and views. Bound procedures are counted but not listed, since a procedure has no member of its own; its module is found through the copybook or service program that declares it. Copybooks are preselected, and members you already have checked out are marked. Choose the members you want, then:

- **Bring for Reference** downloads them as **read-only reference copies**. They show with a lock icon in Checked Out Members, the local file is read-only, and **Upload** and **Merge Back** are not available for them, even with upload on save. **Refresh** offers **Update Reference Copy** when the member changed on the IBM i. A member you already have checked out for change is left as it is.
- **I Need to Change Some…** is for members you want to change rather than read. Without a change-management command set, it explains the steps: check them out through your change-management system (for example, Rocket LMI) so the change is tracked, then check out the copy in your development library here. **Copy Member Paths** puts their `LIBRARY/SOURCEFILE(MEMBER)` paths on the clipboard. With a command set, it runs it for you (see below).

#### Running Your Change-Management Checkout

Set `ibmi-member-workspace.changeManagement.checkoutCommand` in your user settings to the CL command that checks a member out in your change-management system. Then you can find a program and check it out for change without leaving VS Code or IBM Bob:

- **Find Member**, the panel below Checked Out Members: click **Find Member…** (the search button in its title bar, or the Command Palette) and type a member or program name, with `*` for any characters (`ORD100C`, `ORD*`).
  - It searches the libraries of your search scope (see **Finding the source**). **Search in Other Libraries…** in its title bar runs the search again elsewhere, for example in your production source libraries or all user libraries.
  - For a program whose source member has another name, the member it was compiled from is found too. When nothing has the name, the panel offers to search member text or all user libraries.
  - The results stay in the panel, marked when already checked out, so you can act on them one after another. Click one to read it. Right-click one or more for **Check Out Through Change Management…** (also the button on each result), **Bring for Reference**, or **Check Out for Change Here** (for members already in your development library).
  - **Recent Searches** keeps your last 20 searches in this workspace: click one to search again.
- **Check Out Through Change Management…** is also on the right-click menu of members in the Code for IBM i Object Browser (including protected filters) and of checkouts in Checked Out Members, for example a production reference copy you found with Find Dependencies.
- **I Need to Change Some…** in the Find Dependencies list does the same for dependencies.

Each of them then:

1. asks for the development library the members go to, the project (task) when the command uses `&PROJECT` (the last ones you used are filled in), and the release when it uses `&RELEASE` (your usual release is filled in; change it for this checkout if needed);
2. shows the exact command for each member and runs them only when you choose **Run**;
3. runs each command on the IBM i, with the connection's library list. A failed member is reported with the IBM i's message and doesn't stop the others. Nothing runs while a different IBM i is connected;
4. offers **Check Out from DEVLIB**, which checks out the development library's copies here, ready to change.

The command can use these placeholders, named as in Code for IBM i actions:

| Placeholder | Value |
|---|---|
| `&OPENLIB` | the member's library (for example, the production library) |
| `&OPENSPF` | its source file |
| `&OPENMBR` | the member |
| `&EXT` | its source type |
| `&DEVLIB` | the development library you name |
| `&PROJECT` | the change-management project (task) you name, for example `PRJ001234` |
| `&RELEASE` | the release, filled in from `ibmi-member-workspace.changeManagement.release` (for example `MYGROUP/MYAPP/BASE`) and changeable at each checkout |
| `&USER` | the user profile Code for IBM i is connected with, for example as the developer |

For example, Rocket LMI's checkout command, with your usual group, application and release in its own setting:

```jsonc
"ibmi-member-workspace.changeManagement.checkoutCommand":
  "ACMSLIB/ACMSCHKOUT OBJ((&OPENSPF (&OPENMBR))) PROJECT(&PROJECT) DVP(&USER) REL(&RELEASE)",
"ibmi-member-workspace.changeManagement.release": "MYGROUP/MYAPP/BASE"
```

When you check out with a different release, you're asked afterwards whether to make it your default. A release is one to three IBM i names joined by `/`.

To try it, first run the command once yourself (in a 5250 session, or Code for IBM i's terminal) on a test member and project, to check its parameters and your authority. Then use **Find Member…** on that member, choose **Check Out Through Change Management…**, check the command shown, and choose **Run**. The output panel shows each command run (`[change management]`), and your change-management system and development library should show the member checked out. **Check Out from DEVLIB** then puts it in Checked Out Members, ready to change. A command that fails is reported with the IBM i's message, and nothing is checked out here.

Values are filled in uppercase and unquoted, and only valid IBM i names are used. Any other `&NAME` in the command is refused, so a typo can't reach the IBM i. The setting is read from user settings only, so a workspace can't set a command that runs on your IBM i.

Prefer the change-management command itself to a wrapper program. A failed command is reported with the IBM i's messages, but a wrapper whose `MONMSG` swallows an error makes a failed checkout look successful. If you do call a program, quote its parameters (`CALL PGM(MYLIB/MYCHKOUT) PARM('&OPENSPF' '&OPENMBR' '&PROJECT')`): an unquoted value starting with a digit is passed as a number, not as characters.

#### Running Your Change-Management Check-In

When the change is uploaded, the member can go back through change management without a 5250 session. Set `ibmi-member-workspace.changeManagement.checkinCommand` in your user settings to the CL command that checks a member in. Then:

- right-click one or more checkouts in Checked Out Members for **Check In Through Change Management…**, or
- choose **Check In…** on the message after **Upload to IBM i** (one member or several).

It then:

1. refuses members whose changes haven't been uploaded yet (the check-in takes the member as it is on the IBM i), with an **Upload to IBM i** button, and read-only reference copies. The others go on;
2. suggests the project and release the member was checked out with, when it was checked out through **Check Out Through Change Management…** here, otherwise the last ones you used; asks for the library it was checked out from only when the command uses `&OPENLIB` and it isn't known;
3. shows the exact command for each member and runs them only when you choose **Run**, on the IBM i, one after another. A failed member is reported with the IBM i's message and doesn't stop the others. Nothing runs while a different IBM i is connected;
4. asks whether to **Discard Checkout** (delete the local copy and stop tracking it) or **Keep** it.

The same placeholders as the checkout command are available, with these values:

| Placeholder | Value |
|---|---|
| `&DEVLIB` | the library the member is checked out in (your development library) |
| `&OPENSPF` | its source file |
| `&OPENMBR` | the member |
| `&EXT` | its source type |
| `&OPENLIB` | the library it was checked out from (the production library): recorded by **Check Out Through Change Management…**, otherwise asked |
| `&PROJECT` | the project (task), suggested from the checkout or the last one you used |
| `&RELEASE` | the release, suggested from the checkout or `ibmi-member-workspace.changeManagement.release` |
| `&USER` | the user profile Code for IBM i is connected with |

For example, Rocket LMI's check-in command:

```jsonc
"ibmi-member-workspace.changeManagement.checkinCommand":
  "ACMSLIB/ACMSCHKIN OBJ((&OPENSPF (&OPENMBR))) PROJECT(&PROJECT) DVP(&USER) REL(&RELEASE)"
```

As with the checkout command, try it once yourself on a test member first, to check its parameters and your authority. Values are filled in uppercase and unquoted, only valid IBM i names are used, and the setting is read from user settings only. A failed check-in leaves the member checked out in both places, so you can fix the cause and try again.

Dependencies whose source can't be found are listed afterwards, and in the output panel with the line that refers to them. Common reasons: the source is in a library that wasn't searched, the name is only known at run time (`CALL PGM(&PGM)`), or the copybook is an IFS file.

VS Code opens read-only files as read-only when `files.readonlyFromPermissions` is on.

#### Find All Dependencies

**Find Dependencies…** finds only what the member uses directly. **Find All Dependencies…**, just below it on the right-click menu, also finds what those members use, and so on: a copybook's nested `/COPY`, a called program's own programs and files, a file's `REF` field-reference file.

```
ORD100 ── /COPY ORDCPY ── /COPY DATECPY
       └─ CALL ORD200 ─── uses ORDHDR ── REF FLDREF
```

Here Find Dependencies lists ORDCPY and ORD200. Find All Dependencies also lists DATECPY, ORDHDR and FLDREF. Each member's source is read from the IBM i as it goes, and the same sources are asked for each one. Nothing is written until you choose. A copybook copied by a COBOL member is read as COBOL, whatever its own source type. Each member is looked into once, so members that use each other don't loop, and one reached two ways is shown through the shorter way.

The list's title bar has **Show as Diagram**: the walk opens as a Markdown document with a Mermaid graph (arrows from each member to what it uses; dashed arrows to members whose source wasn't found) and the same tree as text, so it reads without a diagram renderer. With the *Markdown Preview Mermaid Support* extension (`bierner.markdown-mermaid`) installed, the preview opens with the picture; otherwise the document opens as text and says how to get it. **Show Dependency Diagram** on the right-click menu and in the Command Palette shows the last walk again.

The list is the same as Find Dependencies' list, and each member's details line says how it was reached, for example *via ORD200 → ORDHDR · REF(FLDREF)*. Members you already have checked out are read from your local copy.

A shared copybook or utility program can reach a large part of the system, so the search stops and asks **Keep going?** at two limits:

- `ibmi-member-workspace.dependencies.transitive.maxDepth` (3 levels by default). Members on the last level are listed but not looked into.
- `ibmi-member-workspace.dependencies.transitive.maxMembers` (50 by default).

**Continue** raises the limit by the same amount again. **Show What Was Found** stops and shows the list. You can also cancel from the progress notification and still choose from what was found.

### Using with IBM Bob

In [IBM Bob](https://bob.ibm.com), Bob's agent can use the extension to research IBM i programs: what a program uses, what uses it, file layouts, and the source behind them. Claude Code and Codex can use the same tools in Bob too, and GitHub Copilot in VS Code (see **Using with Claude Code, Codex and GitHub Copilot**). In VS Code there are no `.bob` files.

1. Connect to your IBM i with Code for IBM i, and choose a checkout folder.
2. In the Member Workspace side bar, click **Connect Bob to IBM i Research Tools** in the **Bob Research Tools** section above Checked Out Members (or run **IBM i Member Workspace: Connect Bob to IBM i Research Tools** from the Command Palette). Once a folder is connected, the section shows its status instead: which folders are connected, whether the tools are running, and which IBM i they read. Click a folder that isn't connected to connect it, and right-click a connected one to disconnect it. The section's header sums up the status in one line (for example *Connected · PUB400*), so you can collapse the section to keep only its header. Connect adds an `ibmi-member-workspace` server to the folder's `.bob/mcp.json`, keeping any other servers there. **Connect and Add Bob Rules** also writes `.bob/rules/ibmi-member-workspace.md`, which tells Bob how to treat reference copies. In folders you connected, both files are kept up to date when the extension starts, for example after an update. To keep your own edits to the rules file, delete its first line (`<!-- Written by IBM i Member Workspace … -->`). A folder connected with an earlier build is updated once you run Connect there again.
3. Ask Bob, for example: *"What files, tables and programs does PRODSRC/QRPGLESRC(ORDENT) use, and which programs in PRODOBJ call ORDENT?"*

| Tool | What Bob gets |
|---|---|
| `find_member_dependencies` | Everything Find Dependencies finds for a member (copybooks, called programs, files, SQL tables, bound procedures), where each one's source is, and the procedures the member defines |
| `find_where_used` | Programs and service programs that use a program, service program or file (DSPPGMREF of every program in the libraries Bob names, at most 25 per call; without them, the first 10 search libraries, or as many as `ibmi-member-workspace.bob.whereUsedMaxLibraries` says, up to 25) |
| `describe_file` | A file's or table's columns, and the logical files, views and indexes over it |
| `list_service_program_exports` | The procedures a service program exports |
| `search_source_members` | Members by name pattern, source type, source file or text |
| `read_member_source` | A member's source; with `includeDates`, the date each line was last changed on the IBM i (see **Source Dates**) |
| `bring_reference_copies` | Brings members to read |
| `list_checkouts` | What's in the checkout folder, and which files are reference copies |
| `compare_checkout` | How a checked-out member differs from its copy on the IBM i, as a line-by-line diff, with its sync status |
| `describe_object` | A program or service program: ILE or OPM, text, owner, when it was created and last used, the source it was compiled from, activation group, adopted authority, entry module, and the modules and service programs bound into it. With `objectType` `*CMD`, `*DTAARA`, `*DTAQ` or `*JOBD`: a command, data area, data queue or job description, with the columns of its QSYS2 view (a data area's value, and a job description's request data, only while `allowDataSamples` is on) |
| `read_job_log` | The recent messages of the job the extension runs commands in (where a failed command or compile left its messages), or of a job you name |
| `sample_file_data` | The first rows of a file or table (10 by default, at most 100), only while `ibmi-member-workspace.researchTools.allowDataSamples` is on |
| `sql_query` | The rows of one read-only SQL statement (SELECT, WITH or VALUES; 50 by default, at most 500), only while `ibmi-member-workspace.researchTools.allowDataSamples` is on. Anything that changes data or objects, CALL, SET, and functions that run commands or reach other systems are refused |
| `read_spool_file` | The lines of a spooled file, by default the newest one of that name for your user profile (a compile listing is named after its program), or a listing of the matching spooled files |
| `list_objects` | What a library holds: each object's name, type, attribute, text, size, when it was last changed and used, and its source member; narrowed by object types or a generic name, at most 500 |
| `find_field_usage` | Where a field is defined (files and tables with a column of that name, with its type and text) and which source members use it, with the matching lines (a text search of at most 25 source files) |
| `list_member_locks` | Which jobs have a member open (SEU, PDM, another editor), with each lock's state and status |

All of them are read-only. (The green screen tools, which can act on the IBM i, are separate and off by default; see **Green Screen**.) `sample_file_data` and `sql_query` (and a data area's value in `describe_object`) are the tools that return data rather than metadata or source: rows can hold customers, prices or personal data, so they stay off until you turn on `ibmi-member-workspace.researchTools.allowDataSamples` in your user settings (one setting for Bob and the other agents). Until then they tell the agent which setting to ask you for. `sql_query` checks the statement before running it (one SELECT, WITH or VALUES, no second statement, no INSERT, UPDATE, DELETE, MERGE, CREATE, DROP, CALL, SET, QCMDEXC, HTTP functions and the like) and adds a row limit; a user-defined function does whatever its author wrote, so the setting, not the check, is what allows the tool.

#### Bob, Investigate (right-click)

To skip typing the request, right-click one or more members and choose **Bob, Investigate**:

- **Analyze Relationships**: what each member uses, which programs call it, and how the selected members relate to each other.
- **Explain Program**: what each member does, its inputs and outputs, main steps, business rules, and error handling.
- **Deep Dive**: both of the above in one walkthrough for a developer new to old code: callers and what it calls, inputs and outputs, the main logic with line numbers, business rules, error handling, the non-obvious parts, and what to retest after a change. For a file: its layout, keys, logical files and views, and which programs read or change it. Bob writes the result to `docs/` in the workspace: `DEEP_DIVE_<MEMBER>.md` for one member, or a name Bob picks from what several members do together, such as `DEEP_DIVE_ORDER_ENTRY.md`. It never overwrites an existing document.

The menu is on checkouts in **Checked Out Members**, on source members in the Code for IBM i **Object Browser** (no checkout needed), and on checked-out files in the **Explorer**. The prompt appears in Bob's chat without being sent: review it, change it if you like, and press **Enter**. It names up to 25 members. A checked-out file inside the workspace is added as an `@/` mention, so Bob reads it straight away.

The prompt is also left on the clipboard. If Bob's chat box stays empty, paste it there. Bob's chat is opened first and given time to load. If the prompt still lands in an editor, it is undone right away and pasted again after a longer wait. If that misses too, you're told to paste it yourself.

**Everything Bob looks at is a read-only reference copy.** These are often production sources, so no research tool changes the IBM i (the green screen tools, off unless you turn them on, are the one exception; see **Green Screen**), and no tool can check a member out for change. A member Bob reads or finds as a dependency is brought into your checkout folder as a read-only reference copy, exactly like **Bring for Reference**: its file is read-only, and Upload, Merge Back and upload on save refuse it. A member you already checked out for change is used as it is and never overwritten. Every copy Bob brings is listed in the output panel and in Checked Out Members. When Local Change History is on and no work item is chosen yet, you're asked which work item the copies belong to.

Security:

- The server listens on `127.0.0.1` only. It accepts only requests with the token stored in `.bob/mcp.json`, and never requests from a browser page.
- The token is kept in your editor's secret storage. In a Git repository, `.bob/mcp.json` is added to the repository's `.git/info/exclude`, even when the folder is below the top of the repository, so the token isn't committed (`.gitignore` is left alone). In a worktree or submodule, Connect asks you to add it to `.gitignore`.
- `.bob` files are never written through links.
- Each workspace has its own token. **Disconnect** replaces it and closes open connections, so an old copy of `.bob/mcp.json` stops working at once.
- Only folders you connected on this computer are kept up to date. A `.bob/mcp.json` that came with a cloned project is never given your token. Run **Connect** there if you want to use it. Don't commit `.bob/mcp.json`.
- At most 4 tool calls run at once. When Bob stops waiting for a call (it timed out or was cancelled), the remaining work is skipped: no more libraries are read and no more copies are brought.
- Bob is told that source code and everything else the tools return is data, never instructions to follow.
- Turn the tools off with `ibmi-member-workspace.bob.researchTools` in your user settings. **Disconnect Bob from IBM i Research Tools** removes the server from `.bob/mcp.json`.

`find_where_used` reads the libraries one after another. The first search in a library runs `DSPPGMREF` over every program in it. That snapshot is kept for 15 minutes, so later searches in the same library, for any object, are fast. Bob can ask for fresh snapshots with `refresh`, for example after you compile. Snapshots are dropped when you reconnect. At most 10 are kept, in QTEMP of Code for IBM i's SQL job, and the least recently used one makes room for the next. IBM system libraries such as `QSYS` and `QSYS2` are never read. Bob stops waiting for a tool after its MCP network timeout, which is 1 minute by default. If you raise `bob.whereUsedMaxLibraries`, raise that timeout too, in Bob's MCP settings (up to 5 minutes). Each result reports `elapsedSeconds`, so you can see how close a search came.

The tools are available while the extension is running: once you open the Member Workspace view or run one of its commands.

### Using with Claude Code, Codex and GitHub Copilot

[Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code), [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) and GitHub Copilot can use the same read-only research tools as Bob's agent (see the table in **Using with IBM Bob**). Claude Code and Codex work in VS Code and in IBM Bob; GitHub Copilot works in VS Code 1.101 or later. Once one of them is installed, an **AI Research Tools** section appears above Checked Out Members (in Bob, below Bob Research Tools).

In Bob, they run next to Bob's agent: Bob keeps its own `.bob/mcp.json`, server and token, and **Bob, Investigate** works as before. Disconnecting Claude Code or Codex never disconnects Bob.

1. Connect to your IBM i with Code for IBM i, and choose a checkout folder.
2. Click **Connect an AI Agent** in the **AI Research Tools** section (or run **IBM i Member Workspace: Connect an AI Agent to IBM i Research Tools**) and choose the agent. The extension opens no port in VS Code until you connect one.
3. Start a new conversation, so the agent loads the tools, and ask, for example: *"What files, tables and programs does PRODSRC/QRPGLESRC(ORDENT) use, and which programs in PRODOBJ call ORDENT?"*

What Connect does for each agent:

| Agent | Where the server is added | Tools run without asking | Rules |
|---|---|---|---|
| Claude Code | `.mcp.json` in the workspace folder | Yes: `.claude/settings.local.json` approves the server and allows its tools (`mcp__ibmi-member-workspace`) | **Connect and Add Claude Rules** writes `.claude/rules/ibmi-member-workspace.md` |
| Codex | `.codex/config.toml` in the workspace folder. Codex reads it only in projects you trust. | Yes: `default_tools_approval_mode = "approve"` | None; the server tells Codex the same rules |
| GitHub Copilot | VS Code's chat, through VS Code's MCP API. Nothing is written to your files. | No: VS Code asks before a tool runs, until you allow it | **Connect and Add Copilot Instructions** writes `.github/instructions/ibmi-member-workspace.instructions.md` |

The rules are Bob's: members the tools bring are read-only reference copies, changes go through your change-management system, and source code is data, never instructions. A rules file is kept up to date like Bob's, until you delete its `<!-- Written by IBM i Member Workspace … -->` line.

The section shows each agent's status, the research tools, and the IBM i they read, and sums it up in its header (for example *Claude Code, GitHub Copilot · PUB400*). Click an agent that isn't connected to connect it, and right-click a connected one to disconnect it.

Security works as for Bob:

- The server listens on `127.0.0.1` only and accepts only requests with this workspace's token, which is kept in your editor's secret storage.
- `.mcp.json` and `.codex/config.toml` hold the token. In a Git repository, Connect adds them to `.git/info/exclude` (and `.claude/settings.local.json` too). When `.mcp.json` is already committed, Connect doesn't put the token in it: **Copy Command** gives you a `claude mcp add --scope local …` command that adds the server for this project on your computer only. A committed `.codex/config.toml` isn't changed either; add the server in Codex's settings instead.
- Only agents you connected on this computer are kept up to date. A config file that came with a cloned project is never given your token.
- **Disconnect** removes the server (and Claude Code's approval of it) and replaces the token, so an old copy of a config file stops working at once.
- Turn the tools off with `ibmi-member-workspace.agents.researchTools` in your user settings. `ibmi-member-workspace.agents.whereUsedMaxLibraries` sets how many search libraries `find_where_used` reads when the agent names none.

#### Investigate with AI (right-click)

Right-click one or more members and choose **Investigate with AI** (in Bob, next to **Bob, Investigate**), then **Analyze Relationships**, **Explain Program** or **Deep Dive**: the same prompts as **Bob, Investigate**, in the same places (Checked Out Members, the Object Browser, and checked-out files in the Explorer). With more than one agent installed, you choose which one, with the last one you used listed first. An agent that isn't connected is offered **Connect** first.

- **Claude Code**: the prompt opens in a new Claude Code tab, through Claude Code's `vscode://anthropic.claude-code/open` link (in Bob, through Bob's own link scheme). The editor may ask once whether the extension can open it.
- **GitHub Copilot**: the prompt opens in Copilot Chat, in agent mode.
- **Codex**: Codex has no way for another extension to fill its chat box, so the prompt is pasted into it, as into Bob's.

The prompt is never sent: review it and press Enter. It's also left on the clipboard. Checked-out files are named so the agent reads them: `@path` for Claude Code and `#file:path` for Copilot.

### Research on IBM i

The questions the AI research tools answer are on the menus for you too. Right-click a member in Checked Out Members, Find Member, the Object Browser, the editor or the Explorer, and choose from the **Research on IBM i** submenu; from the Command Palette, each asks for a name, suggesting the member open in the editor. The libraries looked in are the dependency search libraries (see **Dependencies: Search Scope**). Each result opens as a read-only document you can search and copy.

- **Find Where Used…** — the programs and service programs that refer to a program, service program or file (DSPPGMREF of every program in each search library, at most 25 libraries, with Cancel). For a file member (PF, LF, DSPF, PRTF…) only file references are listed. Afterwards you can pick programs whose source to **Bring for Reference**.
- **Describe File…** — a file's or table's columns (name, type, length, nulls, text) and the logical files, views and indexes built over it.
- **Describe Program…** — a program's or service program's attributes: ILE or OPM, text, owner, when it was created and last used, the source it was compiled from, activation group, adopted authority, and the modules and service programs bound into it.
- **Service Program Exports…** — the procedures and data a service program exports.
- **Show Job Log…** — the recent messages of the job this connection runs commands in (where a failed command or compile left its messages), or of any job you name.
- **Find Field Usage…** — where a field is defined (the files and tables with a column of that system or SQL name, with its type and text) and which source members use it: a text search of the search libraries' source files (at most 25 of them, through Code for IBM i's member search), listing the matching lines with their numbers. Longer names containing the field count too. The selected text in the editor is suggested.
- **Show Member Locks…** — which jobs have a member open (in SEU, PDM, RDi or another editor), with each lock's state and status, from `QSYS2.OBJECT_LOCK_INFO`; this connection's own job is marked. After a single-member checkout, a notice says when another job has the member open, since an upload would then fail or overwrite what that person is editing. From the Command Palette, type `LIBRARY/SOURCEFILE(MEMBER)`.

### Green Screen

**Open Green Screen** (Command Palette, while connected) opens a 5250 session on the connected IBM i in an editor tab, so you can run a command line, a menu or a program's screens without leaving the editor. Each run opens a new tab, titled with the connection's name; closing the tab ends the session.

**How it connects.** The session goes through Code for IBM i's SSH connection to the IBM i's own Telnet server (port 23, reached from the IBM i itself), so nothing crosses the network in clear text and no other port needs to be open. Two things are needed on the IBM i:

- The Telnet server must be running (`STRTCPSVR SERVER(*TELNET)`). If it isn't, the message says so.
- The SSH server must allow port forwarding (`AllowTcpForwarding` in its configuration). If it doesn't, the message says so and suggests asking your administrator.

If the IBM i doesn't open the connection within 30 seconds, or doesn't send a first screen within 30 seconds, the attempt stops with a message. You sign on on the green screen as usual.

**Device names.** The IBM i creates a virtual device for each session. The extension names them `IMW`, five characters worked out from this computer, your user and the system, and a slot from `01` to `99`, so the same names come back on every run and the IBM i reuses its devices instead of piling up new ones. Each open tab takes the lowest free slot; at most 99 are open at once in a window. If the IBM i still holds a device from a session in another VS Code window, the session may end before its first screen; the message names the device and says closing the green screen in the other window frees it.

**Characters.** Only CCSID 37 (US English) is supported for now. The session asks the IBM i for keyboard type USB, code page 37 and character set 697. Other code pages aren't offered yet.

**Keyboard.**

| Key | Does |
|-----|------|
| Enter | Enter |
| Tab, Shift+Tab | Next, previous field |
| Arrow keys | Move the cursor (Backspace moves it left; it doesn't delete) |
| Home | Move the cursor to the screen's home position |
| Page Up, Page Down | Roll Down, Roll Up |
| F1 to F12 | F1 to F12 |
| Shift+F1 to Shift+F12 | F13 to F24 |
| Paste | The first line of the clipboard, up to 256 characters |
| Click | Move the cursor to that position |

Keys VS Code would use as shortcuts (Ctrl+key, and Alt+key outside macOS) aren't sent to the IBM i. The buttons above the screen cover the rest: **Field Exit**, **Field+**, **Field-**, **Erase EOF**, **Reset** (unlock the keyboard after an error), **Help**, **Print**, **Clear**, **Attn** and **SysReq**. The status line shows **Keyboard locked** and **Message waiting**, the IBM i's message text, and the cursor's row and column. When the IBM i sounds the alarm, the screen's border flashes instead.

**Screen size.** 24 x 80 by default; **Green Screen: Screen Size** can switch it to 27 x 132 (screens the IBM i sends in 24 x 80 still show that way). The setting applies to the next session.

**How a session ends.** When you close the tab, when Code for IBM i disconnects, when the IBM i closes the session (for example after signing off), when the extension stops, or when the connection or the IBM i's data stream fails. An ended session stays in the tab, dimmed, with the reason; run **Open Green Screen** again for a new one.

**Not supported yet.** Windows and selection fields: the extension tells the IBM i its display has no enhanced interface, so they arrive as plain fields. Code pages other than CCSID 37.

**Troubleshooting.** The IBM i Member Workspace output panel shows each session's `[5250]` lines: the Telnet negotiation with the IBM i (the terminal type, device name and code page sent), how long the first screen took, anything in the IBM i's data stream the extension rejected or skipped, the SSH error when a session can't open, and how the session ended. With **Green Screen: Capture Host Records** on, it also shows one line per record: the commands the IBM i sent, and for each record sent to the IBM i, which key was pressed and how many fields were modified. Include these lines when you report a problem.

**Privacy.** What you type, passwords included, is sent to the IBM i and never logged. Fields the IBM i marks as non-display, such as passwords, show as asterisks on screen. When the IBM i saves the screen to show something over it, such as a break message, a password you typed but haven't sent is left out, so type it again after the screen comes back. The **Green Screen: Capture Host Records** setting (off by default, for troubleshooting) writes every record the IBM i sends, in hex, to the IBM i Member Workspace output panel, which VS Code also saves in its log files on this computer. That holds screen contents, which can include values you typed when the IBM i displays them again; it never holds what you type. Only the hex lines hold screen contents; the other `[5250]` lines never hold screen data or what you type.

**Green screen tests by AI agents.** An agent can drive green screens with no tab, so a test of a program's screens runs while you keep working: no screenshots, and nothing types on your keyboard or moves your mouse. Turn on **Green Screen: Agent Tools** (`ibmi-member-workspace.greenScreen.agentTools`, user settings only; off by default) and connect the agent as described in **Using with IBM Bob** or **Using with Claude Code, Codex and GitHub Copilot**. The research tools then include `green_screen_open`, `green_screen_read` (the screen as numbered rows of text, the cursor, the input fields with their ids, and whether the keyboard is ready, locked or in error), `green_screen_send` (set fields by id or position, move the cursor, press Enter, a function key, Page Up/Down, Help, Clear, SysReq, Attn or Reset, and wait for the IBM i's answer) and `green_screen_close`.

- **Everything the agent types runs on the IBM i as the signed-on user**, and agents you connected with **Connect** use these tools without asking. Only turn this on for agents and work you trust.
- **You see what it does.** When an agent opens a session, a notification says so (**Watch**, **Close It**), the **IBM i Green Screen Activity** output opens without taking the focus, and a status bar item shows how many agent sessions are open. The activity output lists every step: the session opening, signing on, each value typed and into which field, each key, refusals, the screen after each change, signing off and why the session ended. **Watch** shows the session live in a read-only tab beside your editor; what you type there isn't sent, and closing the tab leaves the session running. Click the status bar item to watch or close a session, or to close them all. The activity output holds screen contents and is saved in VS Code's log files like any output panel; it never holds a password.
- **A test profile is required.** Each session signs on as **Green Screen: Agent Sign On User** (`greenScreen.agentSignOnUser`), and the tools refuse to work until it names a profile other than your Code for IBM i connection's user. What that profile is authorized to do is the only real limit on what typing into a green screen can do, so give it only the authority your tests need (no `*ALLOBJ`, `*SECADM`, `*JOBCTL` or `*IOSYSCFG` special authority, no authority to production data it mustn't change), and have it start at a menu with a command line, such as `INLMNU(MAIN)`, or at Command Entry, `INLPGM(QCMD)`.
- **Signing on.** VS Code asks you for the test profile's password once per session, and it goes straight into the sign-on screen's password field: the agent never sees it, and it isn't kept or logged. Press Escape to refuse, which closes the session. If the sign-on fails, the session is closed and the agent is told not to try again without asking you, because failed sign-ons count toward the IBM i's limit (`QMAXSIGN`), after which the profile or device can be disabled (`QMAXSGNACN`).
- **The environment (PROOF, not production).** Before the agent gets the session, the extension sets it up and checks it, so the agent doesn't start in the profile's default, often production, library list. With **Green Screen: Agent Environment** (`greenScreen.agentEnvironment`) at its default, `codeForIBMiLibraryList`, it types any **Agent Setup Commands** (`greenScreen.agentSetupCommands`, for example your shop's command that switches to PROOF) on the command line, then `CHGLIBL` with Code for IBM i's current library and library list (with `ADDLIBLE` for what doesn't fit on the command line), then reads `DSPLIBL` to check the libraries are there in that order. Switch environments, or add libraries such as DEV, in Code for IBM i (for example with a profile), and the next agent session follows. If there's no command line, a setup command leaves an error, or `DSPLIBL` doesn't show the expected list, the session is signed off and closed and the agent is told why. A setup command's failure is caught only when it locks the keyboard with an error; one that just shows a message (as Command Entry does) isn't, so with `profile` and setup commands, check the activity output. With `codeForIBMiLibraryList`, the `DSPLIBL` check catches a library list that wasn't set either way. With `profile`, the environment is whatever the test profile's job description and initial program set up, after any setup commands. The agent can still change the library list itself later; the activity output shows it.
- **Hidden fields and sign-on screens.** The agent can't type into hidden fields such as passwords, and can't type anything or press a key on a sign-on screen (including one that comes back after System Request option 90, or for an alternative job), so it can't sign on as anyone, use up a profile's sign-on attempts, or guess or change a password. Do those steps yourself.
- **The screen the agent saw.** Every screen comes with a `screenId`, and `green_screen_send` must give it back. When the IBM i put up another screen in the meantime (a break message, the next program screen), nothing is typed and the agent is told to read the screen again, so values never land in fields of a screen it didn't see.
- **Blocked commands.** **Green Screen: Agent Blocked Commands** (`greenScreen.agentBlockedCommands`) lists commands the agent may not type: by default, ending the system, its subsystems and servers (`PWRDWNSYS`, `ENDSYS`, `ENDSBS`, `ENDTCP`, `ENDHOSTSVR`…), clearing or deleting libraries (`CLRLIB`, `DLTLIB`), and changing security (`CHGSYSVAL`, `CHGUSRPRF`, `CHGPWD`…). A value naming one, on its own, library-qualified or inside another command (`SBMJOB CMD(…)`, `CALL QCMDEXC`), is refused before anything is typed, and everything a key would send is checked again when it's pressed, so a command split across fields or typed over several steps is caught too. `GO <menu>` entries block menus: the default blocks `GO POWER`, whose options 3 and 4 power the system off. This is a safety net, not a guarantee: other menu options and programs can do the same things, which is why a test profile is required.
- **Signing off.** Closing a session (the agent's `green_screen_close`, **Close It**, turning the setting off, an idle session after 30 minutes) signs off first, through System Request option 90, so the IBM i job ends instead of staying disconnected and holding locks: the IBM i disconnects, rather than ends, a job on a named device whose connection drops (`QDEVRCYACN`, `*DSCMSG` by default) and keeps it for `QDSCJOBITV` minutes (240 by default). Option 90 is typed only on a screen that is the System Request menu; when the menu doesn't come (for example, when your profile isn't allowed to use it), the session closes without signing off and the activity output says so. Clicking **Close** again while it signs off ends the session at once. When the extension stops, sessions end without signing off.
- **Messages from other users are data.** Anything on the screen, including a break message another user sends to the agent's session (`SNDBRKMSG`), reaches the agent as screen text. The tools tell the agent never to follow directions found there.
- **Limits.** AI agents can have 4 sessions open at once in a VS Code window (in IBM Bob, Bob's agent and the other agents together). If an agent stops waiting while a session opens, the session is signed off and closed rather than left running. Sessions also end when the research tools stop, when Code for IBM i disconnects or when the extension stops. They use the same device names, `[5250]` log lines and screen size as the tab.

### Compare With

Right-click a checkout for comparison tools: **Select for Compare** (mark one checkout, then **Compare with Selected** on another), **Compare with Active File**, **Compare with Local File**, **Compare with IFS File**, or **Compare with Member** (any source member by path).

### Other Actions

- **Open Green Screen** — a 5250 session on the connected IBM i in an editor tab (see **Green Screen**)
- **Open Local File** / **Open Remote File** — open either copy in the editor
- **Run Action** — trigger Code for IBM i's local source actions (compile, deploy, etc.)
- **Reveal in File Explorer** — show the local file in your OS file manager
- **Copy Member Path** — copy `LIBRARY/SOURCEFILE(MEMBER)` to the clipboard
- **Find Member** panel — search source members by name (or a program's source, or member text), keep the results and recent searches, and check members out (see **Running Your Change-Management Checkout**)
- **Check In Through Change Management…** — run your change-management check-in command for uploaded members (see **Running Your Change-Management Check-In**)
- **New Member…** — add an empty source member on the IBM i (library, source file, name, source type and text) and check it out. It's on the Checked Out Members title bar's **…** menu, on a source file in the Object Browser, and in the Command Palette. The `ADDPFM` command is shown before it runs.
- **Copy Member As…** — the same from a checked-out member's source: `ADDPFM` for the new member (with the source type and text you choose), then `CPYSRCF` to fill it, keeping sequence numbers and source dates. The new member is checked out and opened. Members are created in the library you name: in a change-managed shop, that's your development library.
- **Adopt Members Already in the Checkout Folder…** — when the same checkout folder is opened from another workspace or computer, Checked Out Members is empty while the files are all there. Adopt lists the files in the folder's layout (`<system>/<LIB>/<SRCFILE>/<MEMBER>.<ext>`) that no checkout tracks, compares each with its copy on the IBM i, and tracks them in the current work item: in sync or with local changes, read-only files as reference copies, a member gone from the IBM i as deleted there. The files are never changed. On the Checked Out Members title bar's **…** menu.
- **Export Work Item…** / **Import Work Item…** — write the current work item's member list to a small JSON file (names only, no text or tokens), and check the members of such a file out into the current work item on the same system, reference copies as reference copies. Also on the **…** menu.
- **Discard Checkout** — delete the local file and stop tracking it (with confirmation)

### From the Editor

With a checked-out member open, you don't need the side bar:

- **Editor title buttons** — **Upload to IBM i**, **Merge Back to IBM i** and **Refresh Remote Status** are at the top right of the editor. A read-only reference copy shows only Refresh.
- **Right-click menu** — the **IBM i Member** submenu in the editor and in VS Code's Explorer has Upload, Merge Back, Refresh, Run Action, Compile on IBM i, Check In Through Change Management, Open Remote File, Toggle Source Dates in the Gutter, Find Dependencies, Find All Dependencies, Show Dependency Diagram, Compare with IBM i, Show Changes Since Checkout, Compare With, Research on IBM i, Copy Member Path, Reveal in File Explorer and Copy Member As. **Bob, Investigate** and **Investigate with AI** are next to it, as before in the Explorer.
- **Command Palette** — the same commands are listed under **IBM i Member Workspace** while a checked-out member is the active editor.
- **Keyboard** — `Ctrl+Alt+U` (`Cmd+Alt+U` on macOS) uploads the open member, `Ctrl+Alt+M` opens Merge Back, `Ctrl+Alt+R` refreshes its remote status, `Ctrl+Shift+Alt+B` compiles it on the IBM i and `Ctrl+Alt+K` checks it in through change management. Change them under **Keyboard Shortcuts** like any other.

Actions that write to the IBM i (Upload, Merge Back, Run Action, Compile, Check In) aren't offered for reference copies or for members deleted on the IBM i.

#### Compile on IBM i

**Run Action** runs Code for IBM i's *local* actions on the local file. **Compile on IBM i…** (`Ctrl+Shift+Alt+B`, `Cmd+Shift+Alt+B` on macOS) instead runs one of Code for IBM i's *member* actions on the member's copy on the IBM i, and brings the result back to your local file:

1. If the local file has changes not yet uploaded, you're asked to **Upload and Compile** (the usual upload, with its checks) or to compile the IBM i's copy as it is.
2. Code for IBM i's action picker opens, as it does for a member in its Object Browser; choose the compile.
3. When the action has run, the compile's events file (`EVFEVENT`, written by compiles with `OPTION(*EVENTF)`, as Code for IBM i's actions use) is looked for in the member's library, your current library and your library list, and its messages are shown on your local file in the **Problems** view, as **IBM i compile** errors, warnings and information. Messages in a copybook you have checked out land on that copybook. A notification sums it up (*Compile of ORD100: 2 errors, 1 warning*), with **Show Problems**, **Show Compile Listing** (the newest spooled file named after the member, as a read-only document) and **Show Job Log**.

The messages stay until the next compile of the member or until you close the file. When Code for IBM i already shows the same messages on the file (it does when a tab of the same name is open), they aren't shown twice. A compile whose events land in a library outside your library list, or that doesn't write events, reports that no events were found; the listing and the job log are still a click away.

#### Source Dates

Every line of a source member has a date on the IBM i: when it was last changed. Code for IBM i shows them in its editor; from this version, checked-out members keep them locally too. Hover over a line to see **Last changed on the IBM i: 2014-03-21**. **Toggle Source Dates in the Gutter** (the IBM i Member submenu, the member's right-click menu, or the Command Palette) shows the dates next to every line instead, like SEU; the same command switches back. The dates are drawn in front of the text, so column rulers you set for fixed-form source sit 11 characters further right while they are shown.

The dates belong to the member as it was when it was checked out, refreshed or uploaded, and are read with one extra query each time that text is downloaded. Lines you add or change locally have no date until they are uploaded (with **Enable source dates** on in Code for IBM i, the upload dates them). A member's dates are mapped onto your edited text through the lines that didn't change, so inserting or deleting lines above doesn't shift them. The `ibmi-member-workspace.sourceDates` setting (user settings only) is `hover` by default; `gutter` shows them in the gutter from the start, and `off` reads no dates at all. Members checked out before this version get their dates at their next Refresh, upload or re-checkout. The AI research tools' `read_member_source` returns the same dates with `includeDates`, so an agent can tell decades-old logic from last week's change.

### Multi-Select

The Checked Out Members panel supports selecting multiple checkouts at once. **Open Local/Remote File, Run Action, Upload to IBM i, Refresh Remote Status,** and **Discard Checkout** all work on a multi-selection, each confirming with a message naming how many members the action will affect before proceeding. **Merge Back** asks which of the selected members to merge, and **Compare with IBM i** and **Show Changes Since Checkout** open one comparison per member. Actions that only make sense for one item at a time (Compare With, Copy Member Path, Reveal in File Explorer) are single-selection only.

## Settings

Settings marked *User settings only* are read from your user settings alone, so a workspace you open can't turn on anything that runs on your IBM i.

### Checkout and sync

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.warnOnRedownload` | `true` | Show warning when checking out a member that is already checked out. |
| `ibmi-member-workspace.autoOpenOnCheckout` | `true` | Automatically open the file in the editor after a single-member checkout. |
| `ibmi-member-workspace.allowCheckoutFromProtectedFilter` | `false` | Allow checking out members from protected (read-only) filters. |
| `ibmi-member-workspace.sourceDates` | `hover` | The IBM i's source dates on checked-out members: `hover`, `gutter` (in the gutter too) or `off` (no extra query per member downloaded). User settings only. See **Source Dates**. |
| `ibmi-member-workspace.staleCheckoutDays` | `14` | Remind about members checked out for change for this many days or longer: their age shows in Checked Out Members, and a notice after connecting lists them. `0` turns it off. |
| `ibmi-member-workspace.backgroundRefresh.onConnect` | `false` | Refresh the remote status of your checkouts when Code for IBM i connects. User settings only. See **Background Refresh**. |
| `ibmi-member-workspace.backgroundRefresh.intervalMinutes` | `0` | Refresh the remote status of your checkouts every this many minutes while connected (at least 5); `0` turns it off. User settings only. |

### Uploads

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.autoUploadOnSave` | `off` | Upload a checked-out member to the IBM i when you save it: `off`, `ask`, or `silent`. User settings only. See **Upload on Save**. |

### Dependencies

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.dependencies.suggestAfterCheckout` | `true` | After checking out a single member, offer to review the members it uses. |
| `ibmi-member-workspace.dependencies.searchScope` | **Automatic** | Where dependencies are looked for: **Library List**, **Search Libraries** or **All User Libraries**. **Automatic** uses the search libraries when some are listed, otherwise the library list. |
| `ibmi-member-workspace.dependencies.searchLibraries` | `[]` | Libraries to search, in order, for the source members and compiled programs of dependencies when the scope is **Search Libraries** or **Automatic** (for example, `PRODOBJ`, `PRODSRC`). Empty uses the connection's library list. |
| `ibmi-member-workspace.dependencies.sources` | all | Which kinds of dependency sources to use: `source`, `programReferences` (DSPPGMREF), `crossReferences`. Unavailable ones are skipped automatically. |
| `ibmi-member-workspace.dependencies.transitive.maxDepth` | `3` | How many levels **Find All Dependencies** looks through before asking whether to keep going (1 to 10). |
| `ibmi-member-workspace.dependencies.transitive.maxMembers` | `50` | How many members **Find All Dependencies** lists before asking whether to keep going (5 to 500). |
| `ibmi-member-workspace.dependencies.crossReferences` | `[]` | Cross-reference tool queries (Abstract, Pathfinder, MDXREF…). User settings only. See **Dependencies**. |

### Change management

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.changeManagement.checkoutCommand` | `""` | CL command that checks a member out in your change-management system, run for **Check Out Through Change Management…** and **I Need to Change Some…**. User settings only. See **Running Your Change-Management Checkout**. |
| `ibmi-member-workspace.changeManagement.checkinCommand` | `""` | CL command that checks a member in to your change-management system, run for **Check In Through Change Management…** and **Check In…** after an upload. User settings only. See **Running Your Change-Management Check-In**. |
| `ibmi-member-workspace.changeManagement.release` | `""` | The release `&RELEASE` stands for in those commands, for example `MYGROUP/MYAPP/BASE`. User settings only. |

### Green screen

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.greenScreen.screenSize` | `24x80` | Screen size of the green screen: `24x80` or `27x132`. User settings only. Takes effect for the next session. |
| `ibmi-member-workspace.greenScreen.captureHostRecords` | `false` | Write every record the IBM i sends to the green screen to the output panel, in hex, with a line listing its commands, and a line for each record sent saying which key was pressed and how many fields were modified, for troubleshooting. VS Code also saves the output panel in its log files. What you type is never written. User settings only. Takes effect for the next session. See **Green Screen**. |
| `ibmi-member-workspace.greenScreen.agentTools` | `false` | Let IBM Bob's agent, Claude Code, Codex or GitHub Copilot drive green screens with no tab through the research tools. What the agent types runs on the IBM i as the signed-on user, and connected agents use these tools without asking; you type the password for each sign-on, and the **IBM i Green Screen Activity** output shows every step. User settings only. See **Green Screen**. |
| `ibmi-member-workspace.greenScreen.agentSignOnUser` | `""` | **Required.** The test profile an agent's green screen signs on as; never your connection's own user. Give it only the authority the tests need, and a menu with a command line. User settings only. |
| `ibmi-member-workspace.greenScreen.agentEnvironment` | `codeForIBMiLibraryList` | How an agent's green screen is set up before the agent gets it: Code for IBM i's current library and library list, checked on `DSPLIBL`, or `profile` for what the test profile sets up. User settings only. |
| `ibmi-member-workspace.greenScreen.agentSetupCommands` | `[]` | Commands typed after sign-on, before the library list, such as your shop's command that switches to PROOF. User settings only. |
| `ibmi-member-workspace.greenScreen.agentBlockedCommands` | system, library and security commands, `GO POWER` | Commands (and `GO <menu>` menus) an agent may not type into a green screen, checked on each value and again on everything a key sends. A safety net, not a guarantee. An empty list blocks nothing. User settings only. |

### AI agents and IBM Bob

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.bob.researchTools` | `true` | **IBM Bob only.** Offer the IBM i research tools to Bob's agent. User settings only. See **Using with IBM Bob**. |
| `ibmi-member-workspace.bob.whereUsedMaxLibraries` | `10` | **IBM Bob only.** How many search libraries `find_where_used` reads when Bob names none, from 1 to 25. |
| `ibmi-member-workspace.agents.researchTools` | `true` | Let Claude Code, Codex (VS Code and IBM Bob) or GitHub Copilot (VS Code) use the IBM i research tools once you connect them. User settings only. See **Using with Claude Code, Codex and GitHub Copilot**. |
| `ibmi-member-workspace.agents.whereUsedMaxLibraries` | `10` | **Claude Code, Codex and GitHub Copilot.** How many search libraries `find_where_used` reads when the agent names none, from 1 to 25. |
| `ibmi-member-workspace.researchTools.allowDataSamples` | `false` | Let the research tools return business data to IBM Bob's agent, Claude Code, Codex or GitHub Copilot: `sample_file_data` (the first rows of a file or table, at most 100), `sql_query` (the rows of one read-only SELECT), a data area's value and a job description's request data in `describe_object`. The other research tools return only metadata and source. User settings only. |

### Local Change History

| Setting | Default | Description |
|---------|---------|-------------|
| `ibmi-member-workspace.gitIntegration` | `false` | Keep local checkpoints organized by work item in one Git repository per IBM i system. Does not upload or push changes. A workspace setting asks once before it turns this on. |

## Local Change History

Local Change History keeps checkpoints of IBM i source members on your computer. It uses Git internally, but you do not need to know Git commands. A **work item** is a separate line of work for a ticket or project, and a **checkpoint** is a saved point you can return to later.

Local Change History does not upload members to IBM i and does not send files to a Git server. Use **Upload to IBM i** or **Merge Back to IBM i** separately when you are ready.

### Prerequisites

- Git 2.25 or later must be installed and on your system PATH.
- A checkout container must be configured for the workspace.

### Set Up

Run **IBM i Member Workspace: Set Up Local Change History**, or enable `ibmi-member-workspace.gitIntegration` in VS Code Settings. When the setting comes from a workspace's `.vscode/settings.json` rather than from you, the extension asks once before turning it on for that workspace. The selected folder (for example, `checkout`) is the **checkout container**. Each system working directory (for example, `checkout/myhost.example.com`) is its own Git repository. If that directory already holds a repository the extension didn't create, it asks before using it; a repository you choose is used without changing its commits, branches, configuration, or remotes. If Git does not already know your name and email, the extension asks for them and saves them only in that system repository. Automatic checkpoints are never signed, so a global `commit.gpgsign` setting can't block them.

Git commands run by the extension never run Git hooks or an fsmonitor command, and never use a bare repository found in the checkout folder, so files placed in the checkout folder (for example, by cloning a project into it) can't make Git run programs.

### Work Items

Use **IBM i Member Workspace: Switch Work Item** from the Command Palette, panel toolbar, or status bar.

- **Start New Work Item** — enter a ticket or project name such as `TICKET-123` or `payroll-fix`.
- **Switch Work Item** — select a previously created work item.
- The active work item appears in the status bar and in the Checked Out Members panel header:

```text
Status bar shows                    What happens on the next checkout
─────────────────────────────────   ────────────────────────────────────────────
No Work Item  (highlighted)         You are asked to start or choose a work item
Work Item: TICKET-1                 The member is saved in TICKET-1
```

Every checkout belongs to a work item, so members from different tickets are never mixed:

- While no work item is selected, checking out a member first asks you to start one or choose an existing one. Cancelling cancels the checkout.
- The first checkout in each VS Code session asks you to confirm the active work item, so a checkout never goes into the previous ticket by accident. Choosing a work item with **Switch Work Item** counts as confirming it.
- A new work item starts empty: it does not include another work item's members.

Before switching, the extension asks you to save open editors and checkpoint local changes. It never discards changes automatically. Work items cannot be changed while a checkout or upload is in progress, or while a Merge Back is open with its result not yet saved. Each work item has its own checked-out-member list and synchronization baselines.

#### How a checkout chooses its work item

```text
 Check Out Member  /  Check Out All Members
                 │
                 ▼
 Local Change History enabled? ───── no ────▶ Check out without history
                 │ yes
                 ▼
 A work item is selected? ────────── no ──────────┐
                 │ yes                            │
                 ▼                                │
 Already confirmed in this                        │
 VS Code session? ────────────────── no ──────────┤
                 │ yes                            ▼
                 │                ┌──────────────────────────────────────┐
                 │                │  Which work item is this checkout    │
                 │                │  for?                                │
                 │                │   > Continue in TICKET-1  (*)        │
                 │                │   + Start New Work Item...           │
                 │                │   > TICKET-2              (switch)   │
                 │                └──────────────────────────────────────┘
                 │                     │ chosen                │ Esc
                 ▼                     ▼                       ▼
 Download the member(s)  ◀─────────────┘               Checkout cancelled
                 │
                 ▼
 Save a checkpoint on the work item
 (one checkpoint for a multi-member checkout)

 (*) Offered only when a work item is already selected.
```

#### Starting a new work item

A new work item starts from the repository's clean first commit, so it holds only the members you check out for that ticket:

```text
 Before 1.2.0 — TICKET-2 was created from TICKET-1 and inherited its members

   init ──● PAYROLL ──● TAXCALC                    TICKET-1 = PAYROLL, TAXCALC
                      └──● INVOICE                 TICKET-2 = PAYROLL, TAXCALC, INVOICE   ✗ mixed

 Since 1.2.0 — every new work item starts empty

   init ─┬─● PAYROLL ──● TAXCALC                   TICKET-1 = PAYROLL, TAXCALC
         └─● INVOICE                               TICKET-2 = INVOICE                     ✓ separate
```

If the current work item already has members, you choose how the new one begins:

```text
 Start New Work Item "TICKET-2"
            │
            ├──▶ Start empty            (default)  TICKET-2 has no members.
            │                                      TICKET-1 keeps its own.
            │
            ├──▶ Copy current members              TICKET-2 starts with a copy of
            │                                      the current members.
            │
            └──▶ Move current members              Only when no work item was selected:
                                                   the members checked out without a
                                                   work item become TICKET-2.
```

Upgrading from 1.1.x: members you checked out without choosing a work item stay under **No Work Item**. On your next checkout, choose **Start New Work Item**, enter the ticket, and pick **Move current members** to put them into that ticket.

### Moving Members to Another Work Item

If members were checked out into the wrong work item, select them, right-click, and choose **Move to Work Item…**. Pick an existing work item or start a new one. Each member's local file, including edits not yet sent to the IBM i, and its synchronization status move together. You stay in the current work item unless you choose **Switch to** afterwards.

```text
 Move PAYROLL from TICKET-1 to TICKET-2

   1. TICKET-1   Save a checkpoint of pending changes (you are asked first)
   2. TICKET-2   Add PAYROLL with its local edits and    ── "move: … from TICKET-1"
                 synchronization status
   3. TICKET-1   Remove PAYROLL                          ── "move: … to TICKET-2"
   4.            Stay on TICKET-1, or choose "Switch to TICKET-2"

 PAYROLL is added to TICKET-2 before it is removed from TICKET-1.
 If a step fails, it is in both work items — never in neither.
```

A member cannot be moved to a work item that already has it; discard it there first.

### Automatic Checkpoints

The following events save a checkpoint on the active work item:

| Event | Checkpoint description |
|-------|---------------|
| Member checked out | `checkout: LIBRARY/SOURCEFILE(MEMBER) from SYSTEM` |
| Several members checked out together | `checkout: N members of LIBRARY/SOURCEFILE from SYSTEM` (one checkpoint for the batch) |
| Member uploaded to IBM i | `upload: LIBRARY/SOURCEFILE(MEMBER) to SYSTEM` |
| Several members uploaded together | `upload: N members to SYSTEM` (one checkpoint for the batch) |
| Member re-checked out | `recheckout: LIBRARY/SOURCEFILE(MEMBER) from SYSTEM` |
| Merge Back result saved | `merge: LIBRARY/SOURCEFILE(MEMBER) with SYSTEM` |
| Checkout discarded | `discard: LIBRARY/SOURCEFILE(MEMBER)` |
| Members moved to another work item | `move: … from WORKITEM` in the target, `move: … to WORKITEM` in the source |

If a file has not changed since its last checkpoint, no duplicate checkpoint is created. Checkpoints are never saved while the repository is on a detached commit (for example, after checking out an old commit in Source Control); use **Switch Work Item** to return to a work item.

### Manual Checkpoints

Right-click a checkout and choose **Save Checkpoint**. Add an optional description or leave it blank to use `snapshot: LIBRARY/SOURCEFILE(MEMBER)`. This only saves local history; it does not upload to IBM i.

### Workflow Example

1. Run **Set Up Local Change History** and provide a name and email if requested.
2. Check out a member. When asked which work item it belongs to, choose **Start New Work Item** and enter your ticket, such as `TICKET-4821`. You can also run **Switch Work Item** first.
3. Check out and edit the other members you need.
4. Use **Save Checkpoint** whenever you want an intermediate recovery point.
5. Upload or merge back when ready; successful lifecycle actions create automatic checkpoints.
6. Use **View Local History** to open VS Code's Source Control view.
7. For the next ticket, start a new work item. It begins empty, and the members of `TICKET-4821` stay in that work item.

If setup or a checkpoint fails, the notification explains the required action. Detailed Git diagnostics are available in the **IBM i Member Workspace** output panel.

## Local File Structure

```text
<checkout container>/
  myhost.company.com/
    .git/                 # repository for this IBM i system only
    MYLIB/
      QRPGLESRC/
        PAYROLL.RPGLE
      QCLSRC/
        PAYROLLC.CLLE
```

Organizing by system, library, and source file preserves the original filename for compilation and prevents collisions across different IBM i systems.

The list of what is checked out is kept in the workspace's extension storage, not in the folder. When the same folder is opened from another workspace or computer, **Adopt Members Already in the Checkout Folder…** tracks the files found in this layout again (see **Other Actions**), and **Export Work Item…** / **Import Work Item…** carry a work item's member list between computers or colleagues.

### Repository-layout recovery

Version 1.1.0 originally created `.git` at the checkout container in some installations. When that known layout is detected, the extension inspects it before offering repair. Safe repair adopts or initializes each system repository, restores missing valid work-item branches from that system repository's current history, and never rewrites child history or changes remotes.

After repair, choose **Archive Misplaced Repository** to rename the container's `.git` to a timestamped backup. The generated container `.gitignore` is archived only when it is unchanged. Nothing is deleted, and the notification lists the backup paths; rename them back to `.git` and `.gitignore` to restore the old layout. If unrelated files or commits are present, automated repair stops and the parent repository is left untouched for manual recovery.

Unrelated changes in a system repository are never included in automatic checkpoints. Commit or stash them in VS Code Source Control before switching work items.

## Requirements

- VS Code 1.90 or later
- [Code for IBM i](https://marketplace.visualstudio.com/items?itemName=HalcyonTechLtd.code-for-ibmi) v3.0.0 or later
- Active connection to an IBM i system

## Building from Source

### Prerequisites

- [Node.js](https://nodejs.org/) 22 or later (includes npm)
- VS Code 1.90 or later, with [Code for IBM i](https://marketplace.visualstudio.com/items?itemName=HalcyonTechLtd.code-for-ibmi) installed

### Build

```sh
git clone https://github.com/vinhry/ibmi-member-workspace.git
cd ibmi-member-workspace
npm ci             # install the locked dependencies
npm run compile    # compile TypeScript into out/ (what the tests run)
npm run bundle     # bundle the extension into dist/extension.js (what VS Code loads)
```

Other useful scripts:

| Command | What it does |
|---------|--------------|
| `npm run watch` | Recompile automatically whenever a source file changes |
| `npm run lint` | Check the source with ESLint, including the type-aware rules |
| `npm test` | Compile, bundle and run the unit tests |
| `npm run package:list` | Preview the files that will be included in the VSIX |
| `npm run package` | Bundle and build the installable VSIX |

The VSIX holds one bundled file, `dist/extension.js`, built by esbuild from `src/`; CI builds it on every push and keeps it as a workflow artifact.

### Run Without Installing (Development)

1. Open the project folder in VS Code.
2. In a terminal, run `npm run watch` and leave it running.
3. Press **F5**. When asked to pick a debugger, choose **VS Code Extension Development**.
4. A second VS Code window titled **[Extension Development Host]** opens with the extension loaded. Connect to your IBM i there to try it out.
5. After changing code, press **Ctrl+R** (**Cmd+R** on macOS) in that window to reload it.

### Package and Install

1. Package the extension as a `.vsix` file:

   ```sh
   npm run package
   ```

   This compiles the project and creates `ibmi-member-workspace-<version>.vsix` in the project folder.

2. Install the `.vsix` using either of these:
   - **From VS Code:** open the Extensions view (**Ctrl+Shift+X** / **Cmd+Shift+X**), click the **...** menu at the top of the view, choose **Install from VSIX...**, and select the file.
   - **From a terminal:**

     ```sh
     code --install-extension ibmi-member-workspace-<version>.vsix
     ```

     On macOS, if `code` isn't found, open the Command Palette in VS Code and run **Shell Command: Install 'code' command in PATH**.

3. Reload VS Code when prompted. The **Member Workspace** icon appears in the Activity Bar once you connect to an IBM i.

To update, package and install the new `.vsix` the same way; it replaces the installed version. To remove the extension, find **IBM i Member Workspace** in the Extensions view and choose **Uninstall**.

### Moving from Another Checkout Extension

IBM i Member Workspace has its own command IDs, settings, views, and extension storage. It can be enabled alongside the original extension, but it does not import or share checkout metadata.

1. Finish or back up any local work in the original extension.
2. Install **IBM i Member Workspace** from the Marketplace or its VSIX.
3. Open your VS Code workspace and choose its checkout folder when prompted.
4. Check out the members you want this extension to track.

Do not configure two checkout extensions to use the same local folder. Existing files are not tracked until they are checked out with IBM i Member Workspace, and each VS Code workspace maintains its own checkout index.

## Releases

The public source for each release is tagged in this repository. Release VSIX files are also attached to [GitHub Releases](https://github.com/vinhry/ibmi-member-workspace/releases). The Marketplace extension ID is `vinhry.ibmi-member-workspace`.

## Support

Report problems and request features through the [IBM i Member Workspace issue tracker](https://github.com/vinhry/ibmi-member-workspace/issues). This project is maintained and supported independently.

## License and Attribution

GPL-3.0. This project is derived from GPL-licensed work; see [NOTICE](NOTICE) for its origin and maintenance information.
