import React from 'react';
import type { VerifiedCitation } from '../types';

interface Props {
  content: string;
  citations: VerifiedCitation[];
  onSelectCitation: (citation: VerifiedCitation) => void;
}

function renderInline(
  text: string,
  citations: VerifiedCitation[],
  onSelectCitation: (c: VerifiedCitation) => void,
  keyPrefix: string
): React.ReactNode[] {
  // Tokenize bold **...**, italic *...*, inline code `...`, and citation markers [1]
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[\d+\]|\*[^*]+\*)/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={key} className="font-semibold text-[#143628]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={key} className="rounded bg-[#ECF2EE] px-1 py-0.5 font-mono text-[0.82em] text-[#143628]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    const citMatch = part.match(/^\[(\d+)\]$/);
    if (citMatch) {
      const citNum = Number(citMatch[1]);
      const found = citations.find((c) => c.index === citNum);
      if (found) {
        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelectCitation(found)}
            title={`${found.sourceTitle} · p.${found.pageNumber} · ${found.clauseLabel}`}
            className="mx-0.5 inline-flex h-[18px] min-w-[20px] items-center justify-center rounded border border-[#C4A24D] bg-[#F5EFE0] px-1 align-super font-mono text-[10px] font-medium text-[#7A5E21] transition-colors hover:bg-[#143628] hover:border-[#143628] hover:text-white cursor-pointer"
          >
            {citNum}
          </button>
        );
      }
    }
    return <React.Fragment key={key}>{part}</React.Fragment>;
  });
}

export const SafeLegalMarkdown: React.FC<Props> = ({ content, citations, onSelectCitation }) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Markdown table block
    if (line.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().match(/^\|[\s\-:|]+\|$/)) {
      const headerCells = line
        .split('|')
        .slice(1, -1)
        .map((s) => s.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(
          lines[i]
            .trim()
            .split('|')
            .slice(1, -1)
            .map((s) => s.trim())
        );
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-3 overflow-x-auto rounded-lg border border-[#DCE3DE]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#143628] bg-[#F2F6F3] text-[#143628]">
                {headerCells.map((hc, cIdx) => (
                  <th key={cIdx} className="px-3 py-2 font-semibold whitespace-nowrap">
                    {renderInline(hc, citations, onSelectCitation, `th-${i}-${cIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-[#EAEFEA] last:border-b-0">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 align-top text-[#1B2420]">
                      {renderInline(cell, citations, onSelectCitation, `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'mt-4 mb-2 font-display text-lg font-semibold text-[#143628]'
          : level === 2
            ? 'mt-3.5 mb-1.5 font-display text-base font-semibold text-[#143628]'
            : 'mt-3 mb-1 text-sm font-semibold text-[#143628]';
      blocks.push(
        <h4 key={`h-${i}`} className={cls}>
          {renderInline(text, citations, onSelectCitation, `h-${i}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Unordered list
    if (line.startsWith('- ') || line.startsWith('* ')) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 list-disc space-y-1.5 pl-5 text-[15px] leading-relaxed text-[#1B2420]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onSelectCitation, `li-${i}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 list-decimal space-y-1.5 pl-5 text-[15px] leading-relaxed text-[#1B2420]">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, citations, onSelectCitation, `oli-${i}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    blocks.push(
      <p key={`p-${i}`} className="mb-2.5 text-[15px] leading-[1.68] text-[#1B2420] last:mb-0">
        {renderInline(line, citations, onSelectCitation, `p-${i}`)}
      </p>
    );
    i++;
  }

  return <div className="legal-prose">{blocks}</div>;
};
