// Thin UCI wrapper around the stockfish npm package (WASM build run as a child process).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';

const require = createRequire(import.meta.url);

export class Engine {
  constructor({ flavor = 'full', threads = Math.max(1, os.cpus().length - 1), hash = 256 } = {}) {
    const path = require('stockfish').findEngine(flavor);
    this.proc = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.listeners = [];
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        for (const l of [...this.listeners]) l(line);
      }
    });
    this.ready = this.init(threads, hash);
  }
  send(cmd) { this.proc.stdin.write(cmd + '\n'); }
  waitFor(pred) {
    return new Promise((resolve) => {
      const l = (line) => { if (pred(line)) { this.listeners.splice(this.listeners.indexOf(l), 1); resolve(line); } };
      this.listeners.push(l);
    });
  }
  async init(threads, hash) {
    this.send('uci');
    await this.waitFor((l) => l === 'uciok');
    this.send(`setoption name Threads value ${threads}`);
    this.send(`setoption name Hash value ${hash}`);
    this.send('isready');
    await this.waitFor((l) => l === 'readyok');
  }
  /**
   * Analyse a position. Returns one entry per PV (best first):
   * { uci, cp, pv: [uci...] } where cp is from the side to move's point of view
   * (mates are mapped to +/-(10000 - n)).
   */
  async analyse(fen, { depth = 18, multipv = 1 } = {}) {
    await this.ready;
    this.send(`setoption name MultiPV value ${multipv}`);
    this.send(`position fen ${fen}`);
    const lines = new Map();
    const l = (line) => {
      if (!line.startsWith('info ') || !line.includes(' pv ')) return;
      const m = line.match(/ multipv (\d+) .*score (cp|mate) (-?\d+).* pv (.+)$/);
      if (!m) return;
      const n = +m[3];
      const cp = m[2] === 'cp' ? n : (n > 0 ? 10000 - n : -10000 - n);
      const pv = m[4].split(' ');
      lines.set(+m[1], { uci: pv[0], cp, pv });
    };
    this.listeners.push(l);
    this.send(`go depth ${depth}`);
    await this.waitFor((x) => x.startsWith('bestmove'));
    this.listeners.splice(this.listeners.indexOf(l), 1);
    return [...lines.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  }
  quit() { this.send('quit'); this.proc.kill(); }
}
