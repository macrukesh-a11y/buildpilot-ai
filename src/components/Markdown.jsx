import React from 'react';

/** Minimal safe markdown renderer for AI assistant replies.
 *  Supports: ## / ### headings, tables, ul/ol, blockquotes, code fences,
 *  inline **bold**, *italic*, `code`, horizontal rules. Escapes raw HTML. */
function esc(s) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function inline(s) {
  let out = esc(s);
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return out;
}

function isTableLine(l) {
  return /^\s*\|.*\|\s*$/.test(l);
}
function splitRow(l) {
  return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function Markdown({ text }) {
  const lines = String(text || '').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // code fence
    if (line.trimStart().startsWith('```')) {
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) buf.push(lines[i++]);
      i++;
      blocks.push(<pre key={i}>{buf.join('\n')}</pre>);
      continue;
    }
    // table
    if (isTableLine(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableLine(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push(
        <table key={i}>
          <thead><tr>{head.map((h, k) => <th key={k} dangerouslySetInnerHTML={{ __html: inline(h) }} />)}</tr></thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>{r.map((c, ci) => <td key={ci} dangerouslySetInnerHTML={{ __html: inline(c) }} />)}</tr>
            ))}
          </tbody>
        </table>
      );
      continue;
    }
    // headings
    if (line.startsWith('### ')) { blocks.push(<h3 key={i} dangerouslySetInnerHTML={{ __html: inline(line.slice(4)) }} />); i++; continue; }
    if (line.startsWith('## ')) { blocks.push(<h2 key={i} dangerouslySetInnerHTML={{ __html: inline(line.slice(3)) }} />); i++; continue; }
    if (/^---+$/.test(line.trim())) { blocks.push(<hr key={i} />); i++; continue; }
    // blockquote
    if (line.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={i} dangerouslySetInnerHTML={{ __html: inline(buf.join(' ')) }} />);
      continue;
    }
    // lists
    if (/^\s*[-*] /.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ''));
      blocks.push(
        <ul key={i}>
          {items.map((it, k) => <li key={k} dangerouslySetInnerHTML={{ __html: inline(it) }} />)}
        </ul>
      );
      continue;
    }
    if (/^\s*\d+\. /.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\. /, ''));
      blocks.push(
        <ol key={i}>
          {items.map((it, k) => <li key={k} dangerouslySetInnerHTML={{ __html: inline(it) }} />)}
        </ol>
      );
      continue;
    }
    // paragraph (merge consecutive plain lines)
    if (line.trim() !== '') {
      const buf = [line];
      i++;
      while (
        i < lines.length && lines[i].trim() !== '' &&
        !/^(#{2,3} |```|>\s?|\s*[-*] |\s*\d+\. )/.test(lines[i]) &&
        !isTableLine(lines[i])
      ) buf.push(lines[i++]);
      blocks.push(<p key={i} dangerouslySetInnerHTML={{ __html: inline(buf.join(' ')) }} />);
      continue;
    }
    i++;
  }
  return <div className="md">{blocks}</div>;
}
