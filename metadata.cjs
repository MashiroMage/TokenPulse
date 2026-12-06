'use strict';
const fs = require('node:fs');
const path = require('node:path');
function readMetadata(root, detailedIds) {
  const empty = { identities: [], retainedSummaries: [], metadataError: null };
  let db;
  try {
    const file = fs.readdirSync(root).filter(name => /^state_\d+\.sqlite$/.test(name))
      .sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]))[0];
    if (!file) return empty;
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(root, file), { readOnly: true });
    const columns = new Set(db.prepare('PRAGMA table_info(threads)').all().map(column => column.name));
    const wanted = ['id', 'title', 'name', 'cwd', 'model', 'model_provider', 'tokens_used', 'created_at', 'updated_at', 'archived'];
    const rows = db.prepare(`SELECT ${wanted.filter(column => columns.has(column)).join(',')} FROM threads`).all();
    const parents = new Map();
    try { for (const edge of db.prepare('SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges').all()) parents.set(edge.child_thread_id, edge.parent_thread_id); } catch {}
    const identities = rows.map(row => ({ id: row.id, title: row.name || row.title || `任务 ${row.id.slice(0, 8)}`, cwd: row.cwd || '', parentId: parents.get(row.id) || null }));
    const retainedSummaries = rows.filter(row => !detailedIds.has(row.id)).map(row => ({
      id: row.id, title: row.name || row.title || `任务 ${row.id.slice(0, 8)}`,
      model: row.model || '未记录', provider: row.model_provider || '', tokens: Math.max(0, Number(row.tokens_used) || 0),
      createdAt: row.created_at ? new Date(Number(row.created_at) * 1000).toISOString() : null,
      updatedAt: row.updated_at ? new Date(Number(row.updated_at) * 1000).toISOString() : null,
      cwd: row.cwd || '', archived: Boolean(row.archived), parentId: parents.get(row.id) || null,
    })).sort((a, b) => b.tokens - a.tokens);
    return { identities, retainedSummaries, metadataError: null };
  } catch (error) { return error.code === 'ENOENT' ? empty : { ...empty, metadataError: `Failed to read database summary: ${error.code || error.message}` }; }
  finally { db?.close(); }
}
module.exports = { readMetadata };
