import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Graph } from '../../../src/core/graph.js';
import {
  learnCorrection,
  learnList,
  learnClear,
  learnExpire,
} from '../../../src/commands/learn.js';

describe('learn command', () => {
  let tmpDir: string;
  let projectRoot: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-learn-test-'));
    projectRoot = tmpDir;
    const kodegrafDir = path.join(projectRoot, '.kodegraf');
    fs.mkdirSync(kodegrafDir, { recursive: true });
    dbPath = path.join(kodegrafDir, 'graph.db');

    // Create the database so the command can find it
    const graph = new Graph(dbPath);
    graph.close();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stores a manual correction', () => {
    learnCorrection(projectRoot, 'authenticate(req,res)', 'requireAuth(request)');

    const graph = new Graph(dbPath);
    try {
      const rows = graph.getAllHallucinations();
      expect(rows).toHaveLength(1);
      expect(rows[0].hallucinated_value).toBe('authenticate(req,res)');
      expect(rows[0].correct_value).toBe('requireAuth(request)');
      expect(rows[0].source).toBe('manual');
    } finally {
      graph.close();
    }
  });

  it('lists stored corrections', () => {
    learnCorrection(projectRoot, 'foo', 'bar');
    learnCorrection(projectRoot, 'foo', 'bar');
    learnCorrection(projectRoot, 'baz', 'qux');

    const list = learnList(projectRoot);
    expect(list).toHaveLength(2);
    expect(list[0].hallucinatedValue).toBe('foo');
    expect(list[0].count).toBe(2);
    expect(list[1].hallucinatedValue).toBe('baz');
    expect(list[1].count).toBe(1);
  });

  it('clears all corrections', () => {
    learnCorrection(projectRoot, 'a', 'b');
    learnCorrection(projectRoot, 'c', 'd');

    const removed = learnClear(projectRoot);
    expect(removed).toBe(2);

    const graph = new Graph(dbPath);
    try {
      expect(graph.getHallucinationCount()).toBe(0);
    } finally {
      graph.close();
    }
  });

  it('expires old corrections', () => {
    // Insert an old correction directly
    const graph = new Graph(dbPath);
    const oldDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    graph.getDatabase().prepare(`
      INSERT INTO hallucinations (node_id, hallucinated_value, correct_value, provider, model, detected_at, source)
      VALUES (NULL, 'old', 'new', NULL, NULL, ?, 'manual')
    `).run(oldDate);
    graph.close();

    // Insert a recent correction
    learnCorrection(projectRoot, 'recent_wrong', 'recent_right');

    const { before, after } = learnExpire(projectRoot);
    expect(before).toBe(2);
    expect(after).toBe(1);

    const g2 = new Graph(dbPath);
    try {
      const rows = g2.getAllHallucinations();
      expect(rows).toHaveLength(1);
      expect(rows[0].hallucinated_value).toBe('recent_wrong');
    } finally {
      g2.close();
    }
  });

  it('throws when no graph database exists', () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kodegraf-empty-'));
    try {
      expect(() => learnCorrection(emptyDir, 'a', 'b')).toThrow('No graph database found');
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
