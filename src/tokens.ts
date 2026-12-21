/**
 * Rough token estimate (~4 characters per token for English/code).
 * Good enough to compare "before vs after"; not a real tokenizer.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export interface ToolStat {
  calls: number;
  /** Tokens actually returned to the model. */
  returned: number;
  /** Tokens the model would have read without this tool (see README for each tool's baseline). */
  baseline: number;
}

export class Stats {
  private readonly byTool = new Map<string, ToolStat>();

  record(tool: string, returnedText: string, baselineTokens: number): void {
    const s = this.byTool.get(tool) ?? { calls: 0, returned: 0, baseline: 0 };
    const returned = estimateTokens(returnedText);
    s.calls++;
    s.returned += returned;
    s.baseline += Math.max(baselineTokens, returned);
    this.byTool.set(tool, s);
  }

  totals(): ToolStat {
    let calls = 0;
    let returned = 0;
    let baseline = 0;
    for (const s of this.byTool.values()) {
      calls += s.calls;
      returned += s.returned;
      baseline += s.baseline;
    }
    return { calls, returned, baseline };
  }

  report(): string {
    if (this.byTool.size === 0) return 'No calls yet in this session.';
    const rows = [...this.byTool.entries()].map(([tool, s]) => {
      const saved = s.baseline - s.returned;
      const pct = s.baseline > 0 ? Math.round((saved / s.baseline) * 100) : 0;
      return `${tool.padEnd(12)} calls=${String(s.calls).padStart(3)}  returned≈${formatTokens(s.returned).padStart(6)}  baseline≈${formatTokens(s.baseline).padStart(6)}  saved≈${pct}%`;
    });
    const t = this.totals();
    const pct = t.baseline > 0 ? Math.round(((t.baseline - t.returned) / t.baseline) * 100) : 0;
    rows.push(
      `TOTAL        calls=${String(t.calls).padStart(3)}  returned≈${formatTokens(t.returned).padStart(6)}  baseline≈${formatTokens(t.baseline).padStart(6)}  saved≈${pct}% (≈${formatTokens(t.baseline - t.returned)} tokens)`,
    );
    rows.push('Estimates use ~4 chars/token. Baseline = what would have been read without mcp-skim.');
    return rows.join('\n');
  }
}
