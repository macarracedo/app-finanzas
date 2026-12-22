import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

function ensureWorker() {
  if (!workerConfigured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerConfigured = true;
  }
}

/**
 * Extracts readable text from a PDF blob using pdf.js, keeping items on the same
 * visual line together so labels and values (e.g. "Date: 6/10/2026" or "TOTAL 363,00 €")
 * remain adjacent for downstream regex parsing.
 */
export async function extractTextFromPdfBlob(blob: Blob): Promise<string> {
  ensureWorker();
  const data = new Uint8Array(await blob.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines = new Map<number, { x: number; str: string }[]>();

    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 3) * 3;
      const x = item.transform[4];
      const arr = lines.get(y) ?? [];
      arr.push({ x, str: item.str });
      lines.set(y, arr);
    }

    const sortedRows = Array.from(lines.entries())
      .sort(([y1], [y2]) => y2 - y1)
      .map(([, cells]) =>
        cells
          .sort((a, b) => a.x - b.x)
          .map((c) => c.str)
          .join(' '),
      );

    pageTexts.push(sortedRows.join('\n'));
  }

  return pageTexts.join('\n\n');
}

/**
 * Extracts plain text from a Blob (real PDF text via pdf.js or plain UTF-8 for text files).
 */
export async function extractTextFromBlob(blob: Blob, mimeType: string, fileName: string): Promise<string> {
  if (blob.size > 15 * 1024 * 1024) return '';
  const isPdf = mimeType === 'application/pdf' || /\.pdf$/i.test(fileName);
  if (isPdf) {
    try {
      return await extractTextFromPdfBlob(blob);
    } catch {
      return '';
    }
  }
  const isText = mimeType.startsWith('text/') || /\.(txt|xml|csv|json)$/i.test(fileName);
  if (isText) {
    try {
      return await blob.text();
    } catch {
      return '';
    }
  }
  return '';
}
