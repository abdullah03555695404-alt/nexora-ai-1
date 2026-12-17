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
  ¶»§q«^