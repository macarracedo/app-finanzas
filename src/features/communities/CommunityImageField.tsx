import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorText, Field, Icon, M3Modal } from '../../ui';

interface Props {
  label: string;
  value: string;
  onChange: (url: string) => void;
}

export function CommunityImageField({ label, value, onChange }: Props) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [editingFile, setEditingFile] = useState<File | null>(null);

  return (
    <Field label={label}>
      <div className="row" style={{ gap: 12, alignItems: 'center' }}>
        <input
          type="url"
          style={{ flex: 1 }}
          value={value}
          maxLength={500}
          placeholder="https://..."
          onChange={(e) => onChange(e.target.value)}
        />
        <div
          className="image-preview-box"
          onClick={() => fileRef.current?.click()}
          title={t('communities.uploadImage')}
        >
          {value && (
            <img
              src={value}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          )}
          <div className="image-preview-overlay">
            <span>{t('communities.uploadImage')}</span>
          </div>
          <button
            type="button"
            className="image-preview-corner-btn"
            aria-label={t('communities.uploadImage')}
            onClick={(e) => {
              e.stopPropagation();
              fileRef.current?.click();
            }}
          >
            <Icon name="upload" />
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) setEditingFile(file);
            e.target.value = '';
          }}
        />
      </div>
      {editingFile && (
        <ImageEditorModal
          file={editingFile}
          onClose={() => setEditingFile(null)}
          onUploaded={(url) => {
            onChange(url);
            setEditingFile(null);
          }}
        />
      )}
    </Field>
  );
}

interface EditorProps {
  file: File;
  onClose: () => void;
  onUploaded: (url: string) => void;
}

type HandleCorner = 'nw' | 'ne' | 'sw' | 'se' | null;

function ImageEditorModal({ file, onClose, onUploaded }: EditorProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  // Crop box in normalized [0..1] coordinates relative to the canvas
  const [crop, setCrop] = useState({ x1: 0, y1: 0, x2: 1, y2: 1 });
  const [dragging, setDragging] = useState<HandleCorner>(null);
  const [removeBg, setRemoveBg] = useState(false);
  const [tolerance, setTolerance] = useState(35);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageW = 360;
  const stageH = 260;

  useEffect(() => {
    let cancelled = false;
    const reader = new FileReader();
    reader.onload = () => {
      if (cancelled || typeof reader.result !== 'string') return;
      const image = new Image();
      image.onload = () => {
        if (!cancelled) setImg(image);
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
    return () => {
      cancelled = true;
    };
  }, [file]);

  function getImageDrawRect(image: HTMLImageElement, currentZoom: number) {
    const baseScale = Math.min(stageW / image.width, stageH / image.height);
    const scale = baseScale * currentZoom;
    const dw = image.width * scale;
    const dh = image.height * scale;
    const dx = (stageW - dw) / 2;
    const dy = (stageH - dh) / 2;
    return { dx, dy, dw, dh };
  }

  useEffect(() => {
    if (!img || !canvasRef.current) return;
    const canvas = canvasRef.current;
    canvas.width = stageW;
    canvas.height = stageH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, stageW, stageH);
    const { dx, dy, dw, dh } = getImageDrawRect(img, zoom);
    ctx.drawImage(img, dx, dy, dw, dh);

    if (removeBg) {
      const imgData = ctx.getImageData(0, 0, stageW, stageH);
      const data = imgData.data;
      const sampleX = Math.max(0, Math.min(stageW - 1, Math.round(dx + 1)));
      const sampleY = Math.max(0, Math.min(stageH - 1, Math.round(dy + 1)));
      const idx = (sampleY * stageW + sampleX) * 4;
      const bgR = data[idx];
      const bgG = data[idx + 1];
      const bgB = data[idx + 2];
      const bgA = data[idx + 3];
      if (bgA > 0) {
        const tolSq = tolerance * tolerance * 3;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 0) continue;
          const dr = data[i] - bgR;
          const dg = data[i + 1] - bgG;
          const db = data[i + 2] - bgB;
          if (dr * dr + dg * dg + db * db <= tolSq) {
            data[i + 3] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
      }
    }
  }, [img, zoom, removeBg, tolerance]);

  function updateCorner(clientX: number, clientY: number, corner: HandleCorner) {
    if (!corner || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const minGap = 0.08;

    setCrop((prev) => {
      if (corner === 'nw') return { ...prev, x1: Math.min(nx, prev.x2 - minGap), y1: Math.min(ny, prev.y2 - minGap) };
      if (corner === 'ne') return { ...prev, x2: Math.max(nx, prev.x1 + minGap), y1: Math.min(ny, prev.y2 - minGap) };
      if (corner === 'sw') return { ...prev, x1: Math.min(nx, prev.x2 - minGap), y2: Math.max(ny, prev.y1 + minGap) };
      return { ...prev, x2: Math.max(nx, prev.x1 + minGap), y2: Math.max(ny, prev.y1 + minGap) };
    });
  }

  async function upload() {
    if (!canvasRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const srcCanvas = canvasRef.current;
      const sx = Math.round(crop.x1 * stageW);
      const sy = Math.round(crop.y1 * stageH);
      const sw = Math.max(1, Math.round((crop.x2 - crop.x1) * stageW));
      const sh = Math.max(1, Math.round((crop.y2 - crop.y1) * stageH));

      const maxDim = 256;
      const scale = Math.min(1, maxDim / Math.max(sw, sh));
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(sw * scale));
      out.height = Math.max(1, Math.round(sh * scale));
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Failed to export image');
      ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
      const dataUrl = out.toDataURL('image/png');
      onUploaded(dataUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const handleStyle = (left: string, top: string): React.CSSProperties => ({
    position: 'absolute',
    left,
    top,
    width: 14,
    height: 14,
    transform: 'translate(-50%, -50%)',
    borderRadius: '50%',
    background: 'var(--primary)',
    border: '2px solid #ffffff',
    boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
    cursor: 'grab',
    touchAction: 'none',
  });

  return (
    <M3Modal open onClose={onClose} title={t('communities.editImage')}>
      <div className="stack" style={{ gap: 12 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            padding: 8,
            background: 'var(--surface-2)',
            borderRadius: 8,
            border: '1px solid var(--outline)',
          }}
        >
          <div
            style={{ position: 'relative', width: stageW, height: stageH, userSelect: 'none' }}
            onPointerMove={(e) => {
              if (dragging) updateCorner(e.clientX, e.clientY, dragging);
            }}
            onPointerUp={() => setDragging(null)}
            onPointerLeave={() => setDragging(null)}
          >
            <canvas ref={canvasRef} style={{ width: stageW, height: stageH, display: 'block' }} />
            <div
              style={{
                position: 'absolute',
                left: `${crop.x1 * 100}%`,
                top: `${crop.y1 * 100}%`,
                width: `${(crop.x2 - crop.x1) * 100}%`,
                height: `${(crop.y2 - crop.y1) * 100}%`,
                border: '2px dashed var(--primary)',
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
                pointerEvents: 'none',
              }}
            />
            <div style={handleStyle(`${crop.x1 * 100}%`, `${crop.y1 * 100}%`)} onPointerDown={() => setDragging('nw')} />
            <div style={handleStyle(`${crop.x2 * 100}%`, `${crop.y1 * 100}%`)} onPointerDown={() => setDragging('ne')} />
            <div style={handleStyle(`${crop.x1 * 100}%`, `${crop.y2 * 100}%`)} onPointerDown={() => setDragging('sw')} />
            <div style={handleStyle(`${crop.x2 * 100}%`, `${crop.y2 * 100}%`)} onPointerDown={() => setDragging('se')} />
          </div>
        </div>

        <Field label={`Zoom (${Math.round(zoom * 100)}%)`}>
          <input
            type="range"
            min={0.5}
            max={3}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
          />
        </Field>

        <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <Button type="button" variant={removeBg ? 'filled' : 'outlined'} onClick={() => setRemoveBg(!removeBg)}>
            {t('communities.removeBackground')}
          </Button>
          {removeBg && (
            <div className="row" style={{ gap: 8, flex: 1 }}>
              <span className="small muted">{t('communities.tolerance')}</span>
              <input
                type="range"
                min={5}
                max={120}
                value={tolerance}
                onChange={(e) => setTolerance(Number(e.target.value))}
              />
            </div>
          )}
        </div>

        <ErrorText message={error} />

        <div className="row end" style={{ gap: 8 }}>
          <Button type="button" variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="filled" onClick={() => void upload()} disabled={busy}>
            {busy ? t('common.saving') : t('communities.saveAndUpload')}
          </Button>
        </div>
      </div>
    </M3Modal>
  );
}
