import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  RemoteOpenProbe,
  describeError,
  diagnoseRemoteOpen,
  isQsysName,
  qsysMemberPath,
} from "../remoteOpenDiagnostics";

type Connection = NonNullable<RemoteOpenProbe["connection"]>;

function probe(overrides: Partial<RemoteOpenProbe> = {}, connection: Partial<Connection> | null = {}): RemoteOpenProbe {
  return {
    uri: "member:/DEVLIB/QRPGLESRC/ORDERS.RPGLE",
    library: "DEVLIB",
    sourceFile: "QRPGLESRC",
    member: "ORDERS",
    codeForIBMiVersion: "3.0.17",
    connection: connection === null
      ? undefined
      : {
          name: "DEV",
          tempLibrary: "ILEDITOR",
          readOnly: false,
          sourceDates: true,
          getLibraryIAsp: () => Promise.resolve(undefined),
          sysNameInAmerican: (name) => name,
          runSQL: () => Promise.resolve([]),
          ...connection,
        },
    stat: () => Promise.resolve({ type: 1, size: 10, mtime: 5 }),
    download: () => Promise.resolve("source"),
    ...overrides,
  };
}

function fileNotFound(): Error {
  const err = new Error("member:/DEVLIB/QRPGLESRC/ORDERS.RPGLE (FileNotFound)");
  err.name = "EntryNotFound (FileSystemError)";
  (err as Error & { code: string }).code = "FileNotFound";
  return err;
}

describe("qsysMemberPath", () => {
  it("builds the path Code for IBM i passes to OBJ_ATTR", () => {
    assert.equal(qsysMemberPath("DEVLIB", "QRPGLESRC", "ORDERS"), "/QSYS.LIB/DEVLIB.LIB/QRPGLESRC.FILE/ORDERS.MBR");
  });

  it("prefixes the iASP when there is one", () => {
    assert.equal(qsysMemberPath("DEVLIB", "QRPGLESRC", "ORDERS", "IASP1"), "/IASP1/QSYS.LIB/DEVLIB.LIB/QRPGLESRC.FILE/ORDERS.MBR");
  });
});

describe("isQsysName", () => {
  it("accepts object names and rejects anything that could change the SQL", () => {
    assert.equal(isQsysName("ILEDITOR"), true);
    assert.equal(isQsysName("$TEMP#1"), true);
    assert.equal(isQsysName("ILEDITOR;DROP"), false);
    assert.equal(isQsysName("TOOLONGNAME1"), false);
    assert.equal(isQsysName(""), false);
  });
});

describe("describeError", () => {
  it("includes the file system error code", () => {
    assert.equal(
      describeError(fileNotFound()),
      "EntryNotFound (FileSystemError) code=FileNotFound: member:/DEVLIB/QRPGLESRC/ORDERS.RPGLE (FileNotFound)"
    );
  });

  it("handles values that aren't errors", () => {
    assert.equal(describeError("boom"), "boom");
  });
});

describe("diagnoseRemoteOpen", () => {
  it("shows that OBJ_ATTR returned no row while the member exists", async () => {
    const sql: string[] = [];
    const lines = await diagnoseRemoteOpen(probe({ stat: () => Promise.reject(fileNotFound()) }, {
      runSQL: (statement) => {
        sql.push(statement);
        if (statement.includes("sysroutines")) {
          return Promise.resolve([{ LONG_COMMENT: "4 - Retrieve Object Attributes", ROUTINE_CREATED: "2026-11-30" }]);
        }
        if (statement.includes("syspartitionstat")) {
          return Promise.resolve([{ SOURCE_TYPE: "RPGLE" }]);
        }
        return Promise.resolve([]);
      },
    }));
    const text = lines.join("\n");
    assert.match(text, /Code for IBM i version: 3\.0\.17/);
    assert.match(text, /VS Code stat: FAILED .*code=FileNotFound/);
    assert.match(text, /Direct download: ok \(6 characters\)/);
    assert.match(text, /iASP of DEVLIB: \*SYSBAS/);
    assert.match(text, /OBJ_ATTR in ILEDITOR: installed, comment "4 - Retrieve Object Attributes"/);
    assert.match(text, /OBJ_ATTR\(\/QSYS\.LIB\/DEVLIB\.LIB\/QRPGLESRC\.FILE\/ORDERS\.MBR\): NO ROW/);
    assert.match(text, /Member in SYSPARTITIONSTAT: exists, source type RPGLE/);
    assert.ok(sql.some((statement) => statement.includes("table(ILEDITOR.OBJ_ATTR(PATH_NAME => ?))")));
  });

  it("tries the path with and without the iASP", async () => {
    const paths: string[] = [];
    await diagnoseRemoteOpen(probe({}, {
      getLibraryIAsp: () => Promise.resolve("IASP1"),
      runSQL: (statement, bindings) => {
        if (statement.includes("OBJ_ATTR(PATH_NAME")) {
          paths.push(String(bindings?.[0]));
        }
        return Promise.resolve([]);
      },
    }));
    assert.deepEqual(paths, [
      "/IASP1/QSYS.LIB/DEVLIB.LIB/QRPGLESRC.FILE/ORDERS.MBR",
      "/QSYS.LIB/DEVLIB.LIB/QRPGLESRC.FILE/ORDERS.MBR",
    ]);
  });

  it("keeps going when a step fails", async () => {
    const lines = await diagnoseRemoteOpen(probe({}, {
      runSQL: (statement) => statement.includes("OBJ_ATTR(PATH_NAME")
        ? Promise.reject(new Error("SQL0204 OBJ_ATTR in ILEDITOR type *N not found."))
        : Promise.resolve([]),
    }));
    const text = lines.join("\n");
    assert.match(text, /OBJ_ATTR\(.*\): FAILED Error: SQL0204/);
    assert.match(text, /Member in SYSPARTITIONSTAT: not found/);
  });

  it("skips the OBJ_ATTR checks when the temp library isn't a plain name", async () => {
    let queried = false;
    const lines = await diagnoseRemoteOpen(probe({}, {
      tempLibrary: "x; drop",
      runSQL: () => {
        queried = true;
        return Promise.resolve([]);
      },
    }));
    assert.equal(queried, false);
    assert.match(lines.join("\n"), /OBJ_ATTR checks skipped/);
  });

  it("stops after the VS Code checks when disconnected", async () => {
    const lines = await diagnoseRemoteOpen(probe({ download: () => Promise.reject(new Error("Not connected to IBM i")) }, null));
    const text = lines.join("\n");
    assert.match(text, /Connection: not connected/);
    assert.match(text, /Direct download: FAILED Error: Not connected to IBM i/);
    assert.doesNotMatch(text, /OBJ_ATTR/);
  });
});
