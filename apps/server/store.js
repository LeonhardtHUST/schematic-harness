import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { assertSafeData, validateIR } from '../../packages/core/data.js';
import { prepare } from '../../packages/editor/model.js';

export function problem(code, status = 400) {
  return Object.assign(new Error(code), { code, status });
}
export function documents(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS revisions(
 workspace TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,title TEXT NOT NULL,
 project TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(workspace,id,revision));
 CREATE VIEW IF NOT EXISTS latest AS SELECT workspace,id,title,updated,max(revision) AS revision FROM revisions GROUP BY workspace,id;`);
  const get = (workspace, id, revision) => {
    const item = db
      .prepare(
        'SELECT * FROM revisions WHERE workspace=? AND id=? AND (? IS NULL OR revision=?) ORDER BY revision DESC LIMIT 1',
      )
      .get(workspace, id, revision ?? null, revision ?? null);
    if (!item) throw problem('NOT_FOUND', 404);
    return { ...item, project: JSON.parse(item.project) };
  };
  return {
    get,
    close: () => db.close(),
    list: (workspace) =>
      db.prepare('SELECT * FROM latest WHERE workspace=? ORDER BY updated DESC').all(workspace),
    save(workspace, { id, revision = 0, project, title }) {
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 120 ||
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        (revision === 0 ? id !== undefined : typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id))
      )
        throw problem('INVALID_DOCUMENT');
      try {
        assertSafeData(project);
        if (
          !validateIR(project.ir).valid ||
          (project.layout?.version !== undefined && project.layout.version !== 1)
        )
          throw Error();
        project = prepare({ ir: project.ir, layout: project.layout ?? {} });
      } catch {
        throw problem('INVALID_PROJECT');
      }
      id ??= randomUUID();
      const result = db
        .prepare(`INSERT INTO revisions SELECT ?,?,?,?,?,? WHERE
 COALESCE((SELECT max(revision) FROM revisions WHERE workspace=? AND id=?),0)=?`)
        .run(
          workspace,
          id,
          revision + 1,
          title.trim(),
          JSON.stringify(project),
          Date.now(),
          workspace,
          id,
          revision,
        );
      if (!result.changes) throw problem('REVISION_CONFLICT', 409);
      return get(workspace, id);
    },
  };
}
