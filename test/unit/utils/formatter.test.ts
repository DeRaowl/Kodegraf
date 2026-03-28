import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Formatter } from '../../../src/utils/formatter.js';

describe('Formatter', () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  // ── Terminal mode ───────────────────────────────────────────────

  describe('terminal mode (default)', () => {
    it('renders a table with aligned columns', () => {
      const fmt = new Formatter();
      fmt.table(['Name', 'Type'], [['requireAuth', 'function'], ['User', 'interface']]);

      // Should have header, separator, and 2 data rows
      expect(logSpy).toHaveBeenCalledTimes(4);
    });

    it('renders empty table with "no results" message', () => {
      const fmt = new Formatter();
      fmt.table(['Name', 'Type'], []);

      expect(logSpy).toHaveBeenCalledTimes(1);
      const output = logSpy.mock.calls[0][0];
      expect(output).toContain('no results');
    });

    it('renders a heading with underline', () => {
      const fmt = new Formatter();
      fmt.heading('Test Heading');

      // blank line + heading + underline
      expect(logSpy).toHaveBeenCalledTimes(3);
    });

    it('renders success message in green', () => {
      const fmt = new Formatter();
      fmt.success('All good');
      expect(logSpy).toHaveBeenCalledTimes(1);
    });

    it('renders warning message', () => {
      const fmt = new Formatter();
      fmt.warning('Watch out');
      expect(logSpy).toHaveBeenCalledTimes(1);
      const output = logSpy.mock.calls[0][0];
      expect(output).toContain('Warning');
    });

    it('renders error message to stderr', () => {
      const fmt = new Formatter();
      fmt.error('Something broke');
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it('renders a tree with connectors', () => {
      const fmt = new Formatter();
      fmt.tree('root', ['child1', 'child2', 'child3']);

      // root label + 3 children
      expect(logSpy).toHaveBeenCalledTimes(4);
    });

    it('renders a list with bullet points', () => {
      const fmt = new Formatter();
      fmt.list(['item1', 'item2']);
      expect(logSpy).toHaveBeenCalledTimes(2);
    });

    it('renders key-value pairs', () => {
      const fmt = new Formatter();
      fmt.keyValue([['Key1', 'Value1'], ['LongerKey', 'Value2']]);
      expect(logSpy).toHaveBeenCalledTimes(2);
    });
  });

  // ── JSON mode ─────────────────────────────────────────────────

  describe('json mode', () => {
    it('collects table data and flushes as JSON', () => {
      const fmt = new Formatter({ json: true });
      fmt.table(['Name', 'Type'], [['requireAuth', 'function']]);

      // Table should not print to console
      expect(logSpy).not.toHaveBeenCalled();

      // Flush should output JSON
      fmt.flush('results');
      expect(logSpy).toHaveBeenCalledTimes(1);
      const output = JSON.parse(logSpy.mock.calls[0][0]);
      expect(output.results).toEqual([{ Name: 'requireAuth', Type: 'function' }]);
    });

    it('raw() outputs JSON directly', () => {
      const fmt = new Formatter({ json: true });
      fmt.raw({ results: [{ name: 'test' }] });

      expect(logSpy).toHaveBeenCalledTimes(1);
      const output = JSON.parse(logSpy.mock.calls[0][0]);
      expect(output.results).toEqual([{ name: 'test' }]);
    });

    it('suppresses heading in JSON mode', () => {
      const fmt = new Formatter({ json: true });
      fmt.heading('Test');
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('suppresses success in JSON mode', () => {
      const fmt = new Formatter({ json: true });
      fmt.success('done');
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('sends warning to stderr in JSON mode', () => {
      const fmt = new Formatter({ json: true });
      fmt.warning('stale graph');
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('getCollected() returns accumulated data', () => {
      const fmt = new Formatter({ json: true });
      fmt.table(['Name'], [['a'], ['b']]);
      expect(fmt.getCollected()).toEqual([{ Name: 'a' }, { Name: 'b' }]);
    });
  });

  // ── Quiet mode ────────────────────────────────────────────────

  describe('quiet mode', () => {
    it('renders table as tab-separated values without headers', () => {
      const fmt = new Formatter({ quiet: true });
      fmt.table(['Name', 'Type'], [['requireAuth', 'function'], ['User', 'interface']]);

      expect(logSpy).toHaveBeenCalledTimes(2);
      expect(logSpy.mock.calls[0][0]).toBe('requireAuth\tfunction');
      expect(logSpy.mock.calls[1][0]).toBe('User\tinterface');
    });

    it('suppresses heading in quiet mode', () => {
      const fmt = new Formatter({ quiet: true });
      fmt.heading('Test');
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('suppresses success in quiet mode', () => {
      const fmt = new Formatter({ quiet: true });
      fmt.success('done');
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('sends warning to stderr in quiet mode', () => {
      const fmt = new Formatter({ quiet: true });
      fmt.warning('issue');
      expect(errorSpy).toHaveBeenCalledTimes(1);
    });

    it('renders list without bullets', () => {
      const fmt = new Formatter({ quiet: true });
      fmt.list(['a', 'b']);
      expect(logSpy).toHaveBeenCalledTimes(2);
      expect(logSpy.mock.calls[0][0]).toBe('a');
    });
  });
});
