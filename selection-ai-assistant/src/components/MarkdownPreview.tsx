import { memo, type ReactNode } from 'react';

const IMAGE_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const LINK_PATTERN = /\[([^\]]+)\]\(([^)\s]+)\)/g;
// 依次匹配：行内代码、加粗、斜体。斜体只认星号，避免误伤 snake_case。
const INLINE_PATTERN = /(`+)(.+?)\1(?!`)|(\*\*|__)(.+?)\3|\*(?![\s*])([^*]+?)(?<!\s)\*(?!\*)/g;
const CODE_SPAN_PATTERN = /(`+)(.+?)\1(?!`)/g;
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.+)$/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;

function isSafeHttpUrl(url: string) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isAllowedEmbeddedImageUrl(url: string) {
  return /^data:image\/(png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(url);
}

function renderInlineText(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let index = 0;
  let nodeIndex = 0;

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const matchIndex = match.index ?? 0;
    if (matchIndex > index) nodes.push(text.slice(index, matchIndex));

    const [raw, codeFence, code, , strong, emphasis] = match;
    const key = `${keyPrefix}-inline-${nodeIndex}`;
    if (codeFence) nodes.push(<code key={key}>{code.trim() || code}</code>);
    else if (strong?.trim()) nodes.push(<strong key={key}>{renderInlineText(strong, key)}</strong>);
    else if (emphasis) nodes.push(<em key={key}>{renderInlineText(emphasis, key)}</em>);
    else nodes.push(raw);
    index = matchIndex + raw.length;
    nodeIndex += 1;
  }

  if (index < text.length) nodes.push(text.slice(index));
  return nodes.length > 0 ? nodes : [text];
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let index = 0;
  let nodeIndex = 0;
  const imageMatches = Array.from(text.matchAll(IMAGE_PATTERN)).map((match) => ({
    type: 'image' as const,
    match,
    index: match.index ?? 0,
  }));
  const linkMatches = Array.from(text.matchAll(LINK_PATTERN))
    .filter((item) => !text.slice(Math.max(0, item.index ?? 0) - 1, item.index ?? 0).endsWith('!'))
    .map((match) => ({ type: 'link' as const, match, index: match.index ?? 0 }));
  // 行内代码里的 [text](url) 是代码本身，不渲染成链接。
  const codeSpans = Array.from(text.matchAll(CODE_SPAN_PATTERN)).map((match) => {
    const start = match.index ?? 0;
    return { start, end: start + match[0].length };
  });
  const matches = [...imageMatches, ...linkMatches]
    .filter((item) => !codeSpans.some((span) => item.index >= span.start && item.index < span.end))
    .sort((a, b) => a.index - b.index);

  for (const item of matches) {
    if (item.index < index) continue;
    if (item.index > index) {
      nodes.push(...renderInlineText(text.slice(index, item.index), `${keyPrefix}-text-${nodeIndex}`));
    }

    const [raw, label, url] = item.match;
    const trimmedUrl = url.trim();
    if (item.type === 'image') {
      if (isAllowedEmbeddedImageUrl(trimmedUrl)) {
        nodes.push(<img key={`${keyPrefix}-inline-${nodeIndex}`} src={trimmedUrl} alt={label} loading="lazy" />);
      } else {
        nodes.push(
          <span key={`${keyPrefix}-inline-${nodeIndex}`} className="markdown-hidden-image">
            远程图片已阻止{label ? `：${label}` : ''}
          </span>,
        );
      }
    } else if (isSafeHttpUrl(trimmedUrl)) {
      nodes.push(
        <a key={`${keyPrefix}-inline-${nodeIndex}`} href={trimmedUrl} target="_blank" rel="noopener noreferrer">
          {renderInlineText(label, `${keyPrefix}-link-${nodeIndex}`)}
        </a>,
      );
    } else {
      nodes.push(raw);
    }

    index = item.index + raw.length;
    nodeIndex += 1;
  }

  if (index < text.length) {
    nodes.push(...renderInlineText(text.slice(index), `${keyPrefix}-text-${nodeIndex}`));
  }

  return nodes.length > 0 ? nodes : renderInlineText(text, `${keyPrefix}-text`);
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparator(line: string) {
  const cells = splitTableRow(line);
  return cells.length > 1 && cells.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell));
}

function isPotentialTableRow(line: string) {
  return line.includes('|') && splitTableRow(line).length > 1;
}

function renderTable(headers: string[], rows: string[][], key: string) {
  return (
    <div key={key} className="markdown-table-wrap">
      <table>
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={index}>{renderInlineMarkdown(header, `${key}-th-${index}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {headers.map((_, cellIndex) => (
                <td key={cellIndex}>{renderInlineMarkdown(row[cellIndex] ?? '', `${key}-td-${rowIndex}-${cellIndex}`)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type ListItem = { depth: number; ordered: boolean; start: number; text: string };

/** 把带缩进的列表项还原成嵌套的 ul / ol。 */
function renderList(items: ListItem[], key: string): ReactNode {
  const [first] = items;
  const children: ReactNode[] = [];
  let index = 0;

  while (index < items.length) {
    const item = items[index];
    let end = index + 1;
    while (end < items.length && items[end].depth > first.depth) end += 1;
    const nested = items.slice(index + 1, end);
    children.push(
      <li key={index}>
        {renderInlineMarkdown(item.text, `${key}-${index}`)}
        {nested.length > 0 && renderListGroups(nested, `${key}-${index}`)}
      </li>,
    );
    index = end;
  }

  return first.ordered ? (
    <ol key={key} start={first.start}>
      {children}
    </ol>
  ) : (
    <ul key={key}>{children}</ul>
  );
}

/** 同一层级里有序和无序混排时拆成多个列表。 */
function renderListGroups(items: ListItem[], key: string): ReactNode[] {
  const groups: ListItem[][] = [];
  for (const item of items) {
    const group = groups[groups.length - 1];
    const startsNewGroup = !group || (item.depth <= group[0].depth && item.ordered !== group[0].ordered);
    if (startsNewGroup) groups.push([item]);
    else group.push(item);
  }
  return groups.map((group, index) => renderList(group, `${key}-list-${index}`));
}

/** 用 memo 避免在追问框打字时反复解析整段回答。 */
export const MarkdownPreview = memo(function MarkdownPreview({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let listItems: ListItem[] = [];
  let quoteLines: string[] = [];
  let codeLines: string[] = [];
  let inCodeBlock = false;

  function flushParagraph() {
    if (paragraph.length === 0) return;
    const text = paragraph.join(' ').trim();
    if (text) {
      blocks.push(<p key={`p-${blocks.length}`}>{renderInlineMarkdown(text, `p-${blocks.length}`)}</p>);
    }
    paragraph = [];
  }

  function flushList() {
    if (listItems.length === 0) return;
    blocks.push(...renderListGroups(listItems, `block-${blocks.length}`));
    listItems = [];
  }

  function flushQuote() {
    if (quoteLines.length === 0) return;
    blocks.push(
      <blockquote key={`quote-${blocks.length}`}>
        <MarkdownPreview markdown={quoteLines.join('\n')} />
      </blockquote>,
    );
    quoteLines = [];
  }

  function flushCode() {
    blocks.push(
      <pre key={`pre-${blocks.length}`}>
        <code>{codeLines.join('\n')}</code>
      </pre>,
    );
    codeLines = [];
  }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];

    if (!inCodeBlock && line.trim().startsWith('>')) {
      flushParagraph();
      flushList();
      quoteLines.push(line.trim().replace(/^>\s?/, ''));
      continue;
    }
    flushQuote();

    if (line.trim().startsWith('```')) {
      flushParagraph();
      flushList();
      if (inCodeBlock) {
        flushCode();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      // 列表项之间常有空行，只要后面还是列表就不拆开，否则编号会断。
      const nextContent = lines.slice(lineIndex + 1).find((candidate) => candidate.trim());
      if (!nextContent || !LIST_ITEM_PATTERN.test(nextContent)) flushList();
      continue;
    }

    const nextLine = lines[lineIndex + 1];
    if (isPotentialTableRow(trimmed) && nextLine && isTableSeparator(nextLine)) {
      flushParagraph();
      flushList();
      const headers = splitTableRow(trimmed);
      const rows: string[][] = [];
      lineIndex += 2;
      while (lineIndex < lines.length && isPotentialTableRow(lines[lineIndex].trim())) {
        rows.push(splitTableRow(lines[lineIndex]));
        lineIndex += 1;
      }
      lineIndex -= 1;
      blocks.push(renderTable(headers, rows, `table-${blocks.length}`));
      continue;
    }

    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      flushParagraph();
      flushList();
      blocks.push(<hr key={`hr-${blocks.length}`} />);
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const Heading = `h${heading[1].length}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      const key = `h-${blocks.length}`;
      blocks.push(<Heading key={key}>{renderInlineMarkdown(heading[2].trim(), key)}</Heading>);
      continue;
    }

    const listItem = line.match(LIST_ITEM_PATTERN);
    if (listItem) {
      flushParagraph();
      const [, indent, marker, text] = listItem;
      const ordered = /\d/.test(marker);
      listItems.push({
        depth: indent.replace(/\t/g, '    ').length,
        ordered,
        start: ordered ? Number.parseInt(marker, 10) : 1,
        text: text.trim(),
      });
      continue;
    }

    // 列表项的续行（有缩进的普通文本）接在上一项后面。
    if (listItems.length > 0 && /^\s{2,}/.test(line)) {
      listItems[listItems.length - 1].text += ` ${trimmed}`;
      continue;
    }

    flushList();
    paragraph.push(trimmed);
  }

  flushQuote();
  if (inCodeBlock) flushCode();
  flushParagraph();
  flushList();

  return <div className="markdown-preview">{blocks.length > 0 ? blocks : null}</div>;
});
