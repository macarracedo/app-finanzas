/**
 * Fetches an external image with CORS enabled (bypassing non-CORS browser cache entries)
 * and converts it to a same-origin data URL so `html2canvas` can always draw it.
 */
async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: 'cors', cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Renders an invoice DOM element (`.invoice-paper.invoice-a4`) to a real A4 PDF Blob.
 * Dependencies are dynamically imported so they stay out of the main bundle.
 */
export async function renderInvoiceElementToPdfBlob(element: HTMLElement): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  const externalImgs = Array.from(element.querySelectorAll('img')).filter((img) => {
    const src = img.currentSrc || img.src;
    return /^https?:\/\//i.test(src) && !src.startsWith(window.location.origin);
  });
  const dataUrlMap = new Map<string, string>();
  await Promise.all(
    externalImgs.map(async (img) => {
      const src = img.currentSrc || img.src;
      if (dataUrlMap.has(src)) return;
      const dataUrl = await fetchImageAsDataUrl(src);
      if (dataUrl) dataUrlMap.set(src, dataUrl);
    }),
  );

  const canvas = await html2canvas(element, {
    scale: 2,
    useCORS: true,
    backgroundColor: '#ffffff',
    logging: false,
    onclone: (_doc, clonedEl) => {
      clonedEl.style.transform = 'none';
      if (dataUrlMap.size === 0) return;
      for (const img of Array.from(clonedEl.querySelectorAll('img'))) {
        const src = img.getAttribute('src') || img.src;
        const replacement = dataUrlMap.get(src) || dataUrlMap.get(img.src);
        if (replacement) {
          img.removeAttribute('crossorigin');
          img.src = replacement;
        }
      }
    },
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const imgData = canvas.toDataURL('image/jpeg', 0.95);
  pdf.addImage(imgData, 'JPEG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');

  return pdf.output('blob');
}
