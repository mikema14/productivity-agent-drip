import type { ReactNode } from 'react';

/**
 * A small, safe Markdown renderer for drafts and session results (bold, italic, code, links, lists, tables, headings,
 * quotes). It builds React elements, never an HTML string: every piece of the text is a React text node, so a `<script>`
 * or `<img onerror=…>` in a draft is shown as plain text and nothing runs. Links are only http(s) and mailto (anything
 * else, like `javascript:`, stays text); images become links (nothing is loaded). Copy, Approve and Edit never use this
 * output: they use the original text.
 */

const SAFE_URL = /^(https?:\/\/|mailto:)[^\s<>"]+$/i;
const PUNCT = '\\`*_{}[]()#+-.!|~<>';

const isAlnum = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);

function link(href: string, children: ReactNode, key: string): ReactNode {
  return <a key={key} href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/** Inline parts of one text (no line breaks handled here except through `\n`, which becomes <br />). */
export function renderInline(src: string, keyPrefix = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  let n = 0;
  const key = () => `${keyPrefix}${n++}`;
  const flush = () => { if (buf) { out.push(buf); buf = ''; } };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\n') { flush(); out.push(<br key={key()} />); i++; continue; }
    if (ch === '\\' && i + 1 < src.length && PUNCT.includes(src[i + 1])) { buf += src[i + 1]; i += 2; continue; }
    if (ch === '`') {
      let run = 1;
      while (src[i + run] === '`') run++;
      const fence = '`'.repeat(run);
      const end = src.indexOf(fence, i + run);
      if (end > i + run) { flush(); out.push(<code key={key()}>{src.slice(i + run, end).replace(/^ (.*) $/, '$1')}</code>); i = end + run; continue; }
      buf += fence; i += run; continue;
    }
    // [text](url) and ![alt](url)
    if (ch === '[' || (ch === '!' && src[i + 1] === '[')) {
      const bang = ch === '!';
      const open = bang ? i + 1 : i;
      let depth = 0; let close = -1;
      for (let j = open; j < src.length; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '[') depth++;
        else if (src[j] === ']' && --depth === 0) { close = j; break; }
      }
      if (close > 0 && src[close + 1] === '(') {
        const m = /^\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(src.slice(close + 1));
        if (m) {
          const label = src.slice(open + 1, close);
          flush();
          if (SAFE_URL.test(m[1])) out.push(link(m[1], renderInline(label || m[1], `${keyPrefix}${n}l`), key()));
          else out.push(`${label} (${m[1]})`); // an unsafe address is not a link; label and address show as text
          i = close + 1 + m[0].length;
          continue;
        }
      }
    }
    // bare address
    if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(src.slice(i, i + 8)) && !isAlnum(src[i - 1])) {
      const m = /^https?:\/\/[^\s<>"]+/i.exec(src.slice(i));
      if (m) {
        const url = m[0].replace(/[.,;:!?)\]'*_]+$/, '');
        if (SAFE_URL.test(url)) { flush(); out.push(link(url, url, key())); i += url.length; continue; }
      }
    }
    // strong, emphasis, strike
    if (ch === '*' || ch === '_' || ch === '~') {
      const dbl = src[i + 1] === ch;
      const mark = dbl ? ch + ch : ch;
      const len = mark.length;
      if (ch === '~' && !dbl) { buf += ch; i++; continue; }
      const inner = src[i + len];
      const canOpen = !!inner && !/\s/.test(inner) && (ch !== '_' || !isAlnum(src[i - 1]));
      if (canOpen) {
        let end = -1;
        for (let j = i + len + 1; j < src.length; j++) {
          if (src[j] === '\\') { j++; continue; }
          if (src.startsWith(mark, j) && !/\s/.test(src[j - 1]) && (ch !== '_' || !isAlnum(src[j + len]))) {
            // a single mark must not be the start of a double one
            if (!dbl && src[j + 1] === ch) { j++; continue; }
            end = j; break;
          }
        }
        if (end > 0) {
          const kids = renderInline(src.slice(i + len, end), `${keyPrefix}${n}x`);
          flush();
          out.push(ch === '~' ? <del key={key()}>{kids}</del> : dbl ? <strong key={key()}>{kids}</strong> : <em key={key()}>{kids}</em>);
          i = end + len;
          continue;
        }
      }
      buf += mark; i += len; continue;
    }
    buf += ch; i++;
  }
  flush();
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const indentOf = (s: string) => (/^[ \t]*/.exec(s)![0]).replace(/\t/g, '    ').length;

function cells(row: string): string[] {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '\\' && r[i + 1] === '|') { cur += '|'; i++; } else if (r[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += r[i];
  }
  out.push(cur.trim());
  return out;
}

const startsTable = (lines: string[], i: number) => lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('|');
const startsBlock = (lines: string[], i: number) =>
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || HR.test(lines[i]) || ITEM.test(lines[i]) || QUOTE.test(lines[i]) || startsTable(lines, i);

function parseList(lines: string[], start: number, keyPrefix: string): { node: ReactNode; next: number } {
  const first = ITEM.exec(lines[start])!;
  const base = indentOf(first[1]);
  const ordered = /\d/.test(first[2]);
  const items: ReactNode[] = [];
  let i = start;
  let n = 0;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || indentOf(m[1]) !== base) break;
    let text = m[3];
    i++;
    const sub: ReactNode[] = [];
    for (; i < lines.length;) {
      const line = lines[i];
      if (!line.trim()) {
        // a blank line stays inside the list only when the next line is an item or an indented continuation
        let j = i; while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && (ITEM.test(lines[j]) || indentOf(lines[j].match(/^\s*/)![0]) > base) && j - i <= 1) { i = j; continue; }
        break;
      }
      const im = ITEM.exec(line);
      if (im) {
        if (indentOf(im[1]) > base) { const r = parseList(lines, i, `${keyPrefix}${n}s`); sub.push(r.node); i = r.next; continue; }
        break;
      }
      if (indentOf(line.match(/^\s*/)![0]) > base && !HEADING.test(line)) { text += `\n${line.trim()}`; i++; continue; }
      break;
    }
    items.push(<li key={`${keyPrefix}${n++}`}>{renderInline(text, `${keyPrefix}${n}i`)}{sub}</li>);
  }
  const Tag = ordered ? 'ol' : 'ul';
  const startNo = ordered ? parseInt(first[2], 10) : undefined;
  return { node: <Tag key={`${keyPrefix}L${start}`} start={ordered && startNo !== 1 ? startNo : undefined}>{items}</Tag>, next: i };
}

/** Block parts of a whole text. */
export function renderBlocks(src: string, keyPrefix = 'b'): ReactNode[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  let n = 0;
  const key = () => `${keyPrefix}${n++}`;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const f = FENCE.exec(line);
    if (f) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i].trim().startsWith(f[1]) && lines[i].trim().replace(new RegExp(`^${f[1][0]}+`), '') === '')) { body.push(lines[i]); i++; }
      i++;
      out.push(<pre key={key()}><code>{body.join('\n')}</code></pre>);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const L = Math.min(6, h[1].length + 2); // draft headings sit below the card title
      const Tag = `h${L}` as 'h3';
      out.push(<Tag key={key()}>{renderInline(h[2], `${keyPrefix}${n}h`)}</Tag>);
      i++;
      continue;
    }
    if (HR.test(line) && !startsTable(lines, i)) { out.push(<hr key={key()} />); i++; continue; }
    if (startsTable(lines, i)) {
      const head = cells(lines[i]);
      const aligns = cells(lines[i + 1]).map(c => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : undefined));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(cells(lines[i])); i++; }
      const k = key();
      out.push(
        <div className="md-tbl" key={k}>
          <table>
            <thead><tr>{head.map((c, x) => <th key={x} style={aligns[x] ? { textAlign: aligns[x] } : undefined}>{renderInline(c, `${k}h${x}`)}</th>)}</tr></thead>
            <tbody>{rows.map((r, y) => <tr key={y}>{head.map((_, x) => <td key={x} style={aligns[x] ? { textAlign: aligns[x] } : undefined}>{renderInline(r[x] ?? '', `${k}r${y}c${x}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) { body.push(QUOTE.exec(lines[i])![1]); i++; }
      const k = key();
      out.push(<blockquote key={k}>{renderBlocks(body.join('\n'), `${k}q`)}</blockquote>);
      continue;
    }
    if (ITEM.test(line)) {
      const r = parseList(lines, i, `${keyPrefix}${n++}`);
      out.push(r.node);
      i = r.next;
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) { para.push(lines[i].trim()); i++; }
    out.push(<p key={key()}>{renderInline(para.join('\n'), `${keyPrefix}${n}p`)}</p>);
  }
  return out;
}

/** The formatted text. The wrapper takes the class of its place (`md`). */
export default function Markdown({ text, className = 'md' }: { text: string; className?: string }) {
  return <div className={className}>{renderBlocks(text)}</div>;
}
