const ALLOWED_HTML_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'code',
  'pre',
  'blockquote',
  'a'
]);

function escapeHtmlBasic(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str: string): string {
  return escapeHtmlBasic(str).replace(/"/g, '&quot;');
}

/**
 * Converts Markdown-style LLM output into clean, mobile-friendly Telegram HTML
 * with zero raw `*` / `**` / `#` artifacts and safe escaping for `<`, `>`, `&`.
 */
export function formatTelegramHtml(rawText: string): string {
  if (!rawText) return '';

  const protectedBlocks: string[] = [];
  const hold = (html: string): string => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(html);
    return `\u0000BLOCK_${idx}\u0000`;
  };

  let text = String(rawText).replace(/\r\n/g, '\n');

  // 1. Protect fenced code blocks ```lang\n...\n```
  text = text.replace(/```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g, (_m, code: string) =>
    hold(`<pre>${escapeHtmlBasic(code.trimEnd())}</pre>`)
  );

  // 1b. Protect explicit <pre>...</pre> blocks (e.g. aligned monospace tables)
  text = text.replace(/<pre>([\s\S]*?)<\/pre>/gi, (_m, inner: string) =>
    hold(`<pre>${inner}</pre>`)
  );

  // 2. Protect inline `code`
  text = text.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    hold(`<code>${escapeHtmlBasic(code)}</code>`)
  );

  // 3. Protect existing safe Telegram HTML tags while escaping unsafe `<`/`>`/`&` outside tags
  text = text.replace(
    /<(\/?)([a-zA-Z]+)(\s+href=(?:"([^"]+)"|'([^']+)'))?\s*>/gi,
    (full, slash: string, tagRaw: string, _attr: string, dqHref?: string, sqHref?: string) => {
      const tag = tagRaw.toLowerCase();
      if (!ALLOWED_HTML_TAGS.has(tag)) return full;
      if (slash) return hold(`</${tag}>`);
      if (tag === 'a') {
        const href = (dqHref || sqHref || '').trim();
        if (!/^https?:\/\//i.test(href)) return full;
        return hold(`<a href="${escapeAttr(href)}">`);
      }
      return hold(`<${tag}>`);
    }
  );

  // 4. Escape all remaining raw &, <, > so Telegram HTML parser never chokes on comparisons like ROI < 0
  text = escapeHtmlBasic(text);

  // 5. Convert relative/path markdown links `[label](/path)` and full `[label](https://...)`
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, (_m, label: string, url: string) =>
    `<a href="${escapeAttr(url)}">${label}</a>`
  );
  text = text.replace(/\[([^\]]+)\]\((\/[^)]+)\)/g, '$1 ($2)');

  // 6. Format Markdown tables nicely (drop |---| separator rows, format data rows cleanly)
  const rawLines = text.split('\n');
  const processedLines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (/^\|[\s:|-]+\|$/.test(trimmed)) {
      // Skip markdown table divider row |---|---|
      continue;
    }
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      if (cells.length > 0) {
        const nextTrimmed = (rawLines[i + 1] || '').trim();
        const isHeaderRow = /^\|[\s:|-]+\|$/.test(nextTrimmed);
        if (isHeaderRow) {
          processedLines.push(`📋 <b>${cells.join(' · ')}</b>`);
        } else {
          processedLines.push(`▫️ ${cells.join(' — ')}`);
        }
        continue;
      }
    }

    // Horizontal dividers --- or *** or ___
    if (/^\s*[-*_]{3,}\s*$/.test(line)) {
      processedLines.push('━━━━━━━━━━━━━━');
      continue;
    }

    // Markdown headings # .. ######
    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.+)$/);
    if (headingMatch) {
      processedLines.push(`\n📌 <b>${headingMatch[1].trim()}</b>`);
      continue;
    }

    // Blockquotes (escaped as &gt; at start of line)
    const quoteMatch = line.match(/^\s*&gt;\s?(.*)$/);
    if (quoteMatch) {
      processedLines.push(`┃ <i>${quoteMatch[1].trim()}</i>`);
      continue;
    }

    // Numbered lists (1. ..., 2) ...)
    const numMatch = line.match(/^\s*(\d{1,2})[.)]\s+(.+)$/);
    if (numMatch) {
      processedLines.push(`🔹 <b>${numMatch[1]}.</b> ${numMatch[2].trim()}`);
      continue;
    }

    // Markdown bullet points (* item, - item, nested   * item)
    const bulletMatch = line.match(/^(\s*)[*-]\s+(.+)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1].length >= 2 ? '   ' : '';
      const icon = bulletMatch[1].length >= 2 ? '◦' : '▫️';
      processedLines.push(`${indent}${icon} ${bulletMatch[2].trim()}`);
      continue;
    }

    processedLines.push(line);
  }
  text = processedLines.join('\n');

  // 7. Convert **bold**, __bold__, ~~strike~~
  text = text.replace(/\*\*([^\n*]+(?:\*[^\n*]+)*?)\*\*/g, '<b>$1</b>');
  text = text.replace(/__([^_\n]+)__/g, '<b>$1</b>');
  text = text.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');

  // 8. Convert *italic* cleanly (when surrounded by whitespace/punctuation)
  text = text.replace(/(^|[\s(«"'])(\*)([^*\n]+?)\2(?=[\s.,!?;:)»"']|$)/gm, '$1<i>$3</i>');

  // 9. Remove any remaining stray asterisks so Telegram never renders raw `*`
  text = text.replace(/\*/g, '');

  // 10. Restore protected blocks and collapse excessive blank lines
  text = text.replace(/\u0000BLOCK_(\d+)\u0000/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    return protectedBlocks[idx] ?? '';
  });

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strips all Telegram HTML tags and asterisks for safe plain-text fallback
 * (used for TTS speech or if Telegram rejects HTML entities).
 */
export function stripTelegramHtml(html: string): string {
  return String(html || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\*/g, '')
    .trim();
}

/**
 * Formats a list of "Label: https://..." or raw URL lines into clean Telegram HTML links.
 */
export function formatTelegramLinkList(lines: string[], heading: string = 'روابط المعاينة والدليل'): string {
  const cleanLines = lines.map((l) => l.trim()).filter(Boolean);
  if (cleanLines.length === 0) return '';
  const body = cleanLines.map((line) => {
    const m = line.match(/^([^:]+):\s*(https?:\/\/\S+)$/i);
    if (m) {
      const label = escapeHtmlBasic(m[1].trim().replace(/\*/g, ''));
      const url = escapeAttr(m[2].trim());
      return `▫️ <b>${label}:</b> <a href="${url}">فتح الرابط</a>`;
    }
    if (/^https?:\/\/\S+$/i.test(line)) {
      const url = escapeAttr(line);
      return `▫️ <a href="${url}">فتح الرابط المباشر</a>`;
    }
    return `▫️ ${formatTelegramHtml(line)}`;
  });
  return [`🔗 <b>${escapeHtmlBasic(heading)}</b>`, '━━━━━━━━━━━━━━', ...body].join('\n');
}

/**
 * Splits long formatted Telegram HTML cleanly on line boundaries so open HTML tags are never severed mid-tag.
 */
export function splitTelegramHtmlSafely(rawText: string, maxLen: number = 3800): string[] {
  const clean = String(rawText || '').trim();
  if (!clean) return [];
  const paragraphs = clean.split('\n');
  const chunks: string[] = [];
  let buf = '';

  const pushChunk = (candidate: string) => {
    const html = formatTelegramHtml(candidate);
    if (html.length <= maxLen) {
      chunks.push(html);
      return;
    }
    // Fallback hard split on raw text if a single huge line exceeds maxLen after HTML formatting
    for (let i = 0; i < candidate.length; i += Math.max(800, maxLen - 400)) {
      chunks.push(formatTelegramHtml(candidate.slice(i, i + Math.max(800, maxLen - 400))));
    }
  };

  for (const line of paragraphs) {
    const next = buf ? `${buf}\n${line}` : line;
    if (formatTelegramHtml(next).length > maxLen && buf) {
      pushChunk(buf);
      buf = line;
    } else {
      buf = next;
    }
  }
  if (buf) pushChunk(buf);
  return chunks;
}
