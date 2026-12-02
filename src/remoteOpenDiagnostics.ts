/**
 * Works out why Code for IBM i couldn't open a `member:` document, for the output channel.
 *
 * VS Code asks the `member` file system for `stat` before `readFile`. Code for IBM i 3.0.17
 * answers `stat` by calling the OBJ_ATTR function it installs in the connection's temporary
 * library, passing `/QSYS.LIB/...` (prefixed with the library's iASP), and reports "file not
 * found" when that returns no row. These checks repeat each step, so the log shows which one fails.
 */

/** What the diagnosis needs from VS Code and the IBM i, injected so it can be tested. */
export interface RemoteOpenProbe {
  /** The `member:` URI that failed, as a string. */
  uri: string;
  library: string;
  sourceFile: string;
  member: string;
  /** Code for IBM i's version, if installed. */
  codeForIBMiVersion?: string;
  /** Undefined while disconnected. */
  connection?: {
    name: string;
    tempLibrary: string;
    readOnly: boolean;
    sourceDates: boolean;
    getLibraryIAsp(library: string): Promise<string | undefined>;
    sysNameInAmerican(name: string): string;
    runSQL(sql: string, bindings?: string[]): Promise<Record<string, unknown>[]>;
  };
  /** `vscode.workspace.fs.stat` on the URI. */
  stat(): Promise<{ type: number; size: number; mtime: number }>;
  /** Downloads the member directly, without the `member` file system. */
  download(): Promise<string>;
}

/** Whether `name` is a plain IBM i object name, safe to place in SQL as an identifier. */
export function isQsysName(name: string): boolean {
  return /^[A-Z$#@][A-Z0-9$#@_.]{0,9}$/.test(name);
}

/** The `/QSYS.LIB` path Code for IBM i passes to OBJ_ATTR for a member. */
export function qsysMemberPath(library: string, sourceFile: string, member: string, asp?: string): string {
  return `${asp ? `/${asp}` : ""}/QSYS.LIB/${library}.LIB/${sourceFile}.FILE/${member}.MBR`;
}

/** An error's name, code and message on one line (file system errors carry a code such as FileNotFound). */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    const parts = [err.name, typeof code === "string" && code !== "" && code !== err.name ? `code=${code}` : undefined];
    return `${parts.filter(Boolean).join(" ")}: ${err.message}`;
  }
  return String(err);
}

/** Runs each check in turn and returns the log lines. Never throws. */
export async function diagnoseRemoteOpen(probe: RemoteOpenProbe): Promise<string[]> {
  const lines: string[] = [];
  const step = async (label: string, run: () => Promise<string>): Promise<void> => {
    try {
      lines.push(`  ${label}: ${await run()}`);
    } catch (err) {
      lines.push(`  ${label}: FAILED ${describeError(err)}`);
    }
  };

  lines.push(`Diagnosing ${probe.uri}`);
  lines.push(`  Code for IBM i version: ${probe.codeForIBMiVersion ?? "not installed or not active"}`);
  const connection = probe.connection;
  if (!connection) {
    lines.push("  Connection: not connected");
  } else {
    lines.push(
      `  Connection: ${connection.name}, temp library ${connection.tempLibrary}, ` +
        `read-only ${connection.readOnly ? "on" : "off"}, source dates ${connection.sourceDates ? "on" : "off"}`
    );
  }

  await step("VS Code stat", async () => {
    const stat = await probe.stat();
    return `ok (type ${stat.type}, size ${stat.size}, mtime ${stat.mtime})`;
  });
  await step("Direct download", async () => `ok (${(await probe.download()).length} characters)`);

  if (!connection) {
    return lines;
  }

  let asp: string | undefined;
  await step(`iASP of ${probe.library}`, async () => {
    asp = await connection.getLibraryIAsp(probe.library);
    return asp ?? "*SYSBAS";
  });

  const tempLibrary = connection.tempLibrary.toUpperCase();
  if (!isQsysName(tempLibrary)) {
    lines.push(`  OBJ_ATTR checks skipped: temp library "${connection.tempLibrary}" isn't a plain object name`);
    return lines;
  }

  await step(`OBJ_ATTR in ${tempLibrary}`, async () => {
    const rows = await connection.runSQL(
      "select cast(long_comment as varchar(200)) as LONG_COMMENT, routine_created " +
        "from qsys2.sysroutines where routine_type = 'FUNCTION' and routine_schema = ? and specific_name = 'OBJ_ATTR'",
      [tempLibrary]
    );
    const [row] = rows;
    if (!row) {
      return "not installed";
    }
    return `installed, comment "${String(row.LONG_COMMENT ?? "").trim()}", created ${String(row.ROUTINE_CREATED ?? "?")}`;
  });

  const paths = new Set([qsysMemberPath(probe.library, probe.sourceFile, probe.member, asp)]);
  paths.add(qsysMemberPath(probe.library, probe.sourceFile, probe.member));
  for (const path of paths) {
    await step(`OBJ_ATTR(${path})`, async () => {
      const rows = await connection.runSQL(
        "select data_size as DATA_SIZE, changed_date as CHANGED_DATE, data_changed_date as DATA_CHANGED_DATE " +
          `from table(${tempLibrary}.OBJ_ATTR(PATH_NAME => ?))`,
        [connection.sysNameInAmerican(path)]
      );
      const [row] = rows;
      return row
        ? `row found (data size ${String(row.DATA_SIZE)}, changed ${String(row.CHANGED_DATE)}, data changed ${String(row.DATA_CHANGED_DATE)})`
        : "NO ROW - Code for IBM i reports this as file not found";
    });
  }

  await step("Member in SYSPARTITIONSTAT", async () => {
    const rows = await connection.runSQL(
      "select source_type as SOURCE_TYPE from qsys2.syspartitionstat " +
        "where table_schema = ? and table_name = ? and table_partition = ?",
      [probe.library, probe.sourceFile, probe.member]
    );
    const [row] = rows;
    return row ? `exists, source type ${String(row.SOURCE_TYPE ?? "")}` : "not found";
  });

  return lines;
}
