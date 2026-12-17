import JSZip from 'jszip';

const MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;
const MAX_XML_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 80_000;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

export async function extractDocxText(buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_COMPRESSED_BYTES) {
    throw new Error('DOCX file exceeds 8 MB limit.');
  }
  const zip = await JSZip.loadAsync(buffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid DOCX archive: word/document.xml not found.');
  }
  const xml = await docEntry.async('string');
  if (xml.length > MAX_XML_BYTES) {
    throw new Error('DOCX XML content exceeds safe size limit.');
  }

  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const tokens = Array.from(para.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi)).map((m) =>
      decodeXmlEntities(m[1] || '')
    );
    const line = tokens.join('').trim();
    if (line) lines.push(line);
  }
  return lines.join('\n').slice(0, MAX_OUTPUT_CHARS);
}

export async function extractXlsxText(buffer: Buffer): Promise<string> {
  if (buffer.length > MAX_COMPRESSED_BYTES) {
    throw new Error('XLSX file exceeds 8 MB limit.');
  }
  const zip = await JSZip.loadAsync(buffer);

  // Parse shared strings if present
  const sharedStrings: string[] = [];
  const ssEntry = zip.file('xl/sharedStrings.xml');
  if (ssEntry) {
    const ssXml = await ssEntry.async('string');
    if (ssXml.length > MAX_XML_BYTES) {
      throw new Error('XLSX shared strings exceed safe size limit.');
    }
    const siBlocks = ssXml.split(/<\/si>/i);
    for (const si of siBlocks) {
      const parts = Array.from(si.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)).map((m) =>
        decodeXmlEntities(m[1] || '')
      );
      if (parts.length > 0 || /<t/i.test(si)) {
        sharedStrings.push(parts.join(''));
      }
    }
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();

  if (sheetPaths.length === 0) {
    throw new Error('Invalid XLSX archive: no worksheet XML files found.');
  }

  const outSections: string[] = [];
  for (const sheetPath of sheetPaths.slice(0, 12)) {
    const entry = zip.file(sheetPath);
    if (!entry) continue;
    const xml = await entry.async('string');
    if (xml.length > MAX_XML_BYTES) continue;

    const sheetName = sheetPath.split('/').pop()?.replace('.xml', '') || 'sheet';
    const rowMatches = xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi);
    const rowsText: string[] = [];

    for (const rowMatch of rowMatches) {
      const rowXml = rowMatch[1] || '';
      const cellMatches = rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi);
      const rowCells: string[] = [];
      for (const cellMatch of cellMatches) {
        const attrs = cellMatch[1] || '';
        const body = cellMatch[2] || '';
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch ? typeMatch[1] : '';

        if (cellType === 'inlineStr') {
          const inlineTexts = Array.from(body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)).map(
            (m) => decodeXmlEntities(m[1] || '')
          );
          rowCells.push(inlineTexts.join(''));
        } else {
          const vMatch = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
          const rawVal = vMatch ? decodeXmlEntities(vMatch[1] || '') : '';
          if (cellType === 's') {
            const idx = Number(rawVal);
            rowCells.push(Number.isFinite(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawVal);
          } else {
            rowCells.push(rawVal);
          }
        }
      }
      if (rowCells.some((c) => c.trim() !== '')) {
        rowsText.push(rowCells.join('\t'));
      }
    }

    if (rowsText.length > 0) {
      outSections.push(`[${sheetName}]\n${rowsText.join('\n')}`);
    }
  }

  return outSections.join('\n\n').slice(0, MAX_OUTPUT_CHARS);
}
