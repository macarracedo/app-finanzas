// Reusable M3 building blocks: M3Card, VCard, M3Modal, SideDrawer, StatusChip,
// FilterChip(s), EmptyState, Avatar, Amount, Stat, Field, Loading, Alert.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { initials } from '../lib/format';
import { useBackToClose } from '../lib/hooks';

export function Icon({ name, filled, className }: { name: string; filled?: boolean; className?: string }) {
  return (
    <span className={`icon${filled ? ' filled' : ''}${className ? ` ${className}` : ''}`} aria-hidden="true">
      {name}
    </span>
  );
}

type BtnVariant = 'filled' | 'tonal' | 'outlined' | 'text';
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  icon?: string;
  danger?: boolean;
  small?: boolean;
}
export function Button({ variant = 'outlined', icon, danger, small, className, children, title, ...rest }: BtnProps) {
  const hasLabel = children !== undefined && children !== null && children !== false && children !== '';
  const cls = [
    'btn',
    variant !== 'outlined' ? variant : '',
    danger ? 'danger' : '',
    small ? 'sm' : '',
    icon && hasLabel ? 'btn-has-icon' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const labelText = typeof children === 'string' ? children : undefined;
  return (
    <button
      type="button"
      className={cls}
      title={title ?? labelText}
      aria-label={rest['aria-label'] ?? labelText}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {hasLabel && <span className="btn-label">{children}</span>}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  ...rest
}: { icon: string; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export function M3Card({
  title,
  actions,
  children,
  compact,
  className,
  onClick,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <div
      className={`card${compact ? ' compact' : ''}${onClick ? ' clickable' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => (e.key === 'Enter' ? onClick() : undefined) : undefined}
    >
      {(title || actions) && (
        <div className="card-head">
          {title && <div className="card-title">{title}</div>}
          {actions}
        </div>
      )}
      {children}
    </div>
  );
}

export function Avatar({ name, photoURL, size }: { name: string; photoURL?: string; size?: 'sm' | 'lg' }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`avatar${size ? ` ${size}` : ''}`} aria-hidden="true">
      {photoURL && !broken ? (
        <img src={photoURL} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** Compact profile card (users / payers). */
export function VCard({
  name,
  subtitle,
  photoURL,
  chips,
  footer,
  onClick,
}: {
  name: string;
  subtitle?: ReactNode;
  photoURL?: string;
  chips?: ReactNode;
  footer?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <M3Card compact onClick={onClick} className="vcard">
      <div className="vcard-top">
        <Avatar name={name} photoURL={photoURL} />
        <div style={{ minWidth: 0 }}>
          <div className="vcard-name ellipsis">{name}</div>
          {subtitle && <div className="muted small ellipsis">{subtitle}</div>}
        </div>
      </div>
      {chips && <div className="vcard-meta">{chips}</div>}
      {footer && <div className="vcard-foot">{footer}</div>}
    </M3Card>
  );
}

export type Tone = 'success' | 'error' | 'warning' | 'neutral' | 'primary';

export function StatusChip({ tone = 'neutral', icon, children }: { tone?: Tone; icon?: string; children: ReactNode }) {
  return (
    <span className={`chip ${tone}`}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

export function FilterChip({
  selected,
  onClick,
  children,
  icon,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  icon?: string;
}) {
  return (
    <button type="button" className={`filter-chip${selected ? ' selected' : ''}`} onClick={onClick} aria-pressed={selected}>
      {selected ? <Icon name="check" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}

/** Single-select group of filter chips. */
export function FilterChips<V extends string>({
  value,
  onChange,
  options,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: ReactNode; icon?: string }[];
}) {
  return (
    <>
      {options.map((o) => (
        <FilterChip key={o.value} selected={value === o.value} onClick={() => onChange(o.value)} icon={o.icon}>
          {o.label}
        </FilterChip>
      ))}
    </>
  );
}

export function Segmented<V extends string>({
  value,
  onChange,
  options,
}: {
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: ReactNode; icon?: string }[];
}) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={value === o.value ? 'selected' : ''}
          onClick={() => onChange(o.value)}
        >
          {value === o.value ? <Icon name="check" /> : o.icon ? <Icon name={o.icon} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Stacked dialogs (e.g. the Drive explorer over a form): Escape closes only the top one.
const escapeStack: symbol[] = [];

function useEscape(onClose: () => void, active: boolean) {
  // The latest onClose without re-registering (which would reorder the stack).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!active) return;
    const id = Symbol('dialog');
    escapeStack.push(id);
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && escapeStack[escapeStack.length - 1] === id) close.current();
    };
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h);
      escapeStack.splice(escapeStack.indexOf(id), 1);
    };
  }, [active]);
}

/** Material 3 dialog: 28px corners, translucent scrim, scrollable body, fixed pill-button footer. */
let bodyLockCount = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';
let savedHtmlOverscroll = '';
let savedBodyOverscroll = '';

/** Locks background page scrolling while any modal or drawer is open (supports nesting). */
function useBodyScrollLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    if (bodyLockCount === 0) {
      savedHtmlOverflow = document.documentElement.style.overflow;
      savedBodyOverflow = document.body.style.overflow;
      savedHtmlOverscroll = document.documentElement.style.overscrollBehavior;
      savedBodyOverscroll = document.body.style.overscrollBehavior;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overscrollBehavior = 'none';
      document.body.style.overscrollBehavior = 'none';
    }
    bodyLockCount += 1;
    return () => {
      bodyLockCount = Math.max(0, bodyLockCount - 1);
      if (bodyLockCount === 0) {
        document.documentElement.style.overflow = savedHtmlOverflow;
        document.body.style.overflow = savedBodyOverflow;
        document.documentElement.style.overscrollBehavior = savedHtmlOverscroll;
        document.body.style.overscrollBehavior = savedBodyOverscroll;
      }
    };
  }, [active]);
}

export function M3Modal({
  open,
  title,
  icon,
  onClose,
  children,
  footer,
  wide,
  fullscreen,
  mobileFullscreen,
  headerActions,
  dismissable = true,
}: {
  open: boolean;
  title: ReactNode;
  icon?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  fullscreen?: boolean;
  mobileFullscreen?: boolean;
  headerActions?: ReactNode;
  dismissable?: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEscape(onClose, open && dismissable);
  useBackToClose(open, onClose, dismissable);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const el = bodyRef.current;
    const first = el?.querySelector<HTMLElement>('input, select, textarea, button');
    first?.focus();
    const check = () => setScrolled(!!el && el.scrollHeight > el.clientHeight);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="scrim" onMouseDown={(e) => dismissable && e.target === e.currentTarget && onClose()}>
      <div
        className={`dialog${wide ? ' wide' : ''}${fullscreen ? ' fullscreen' : ''}${mobileFullscreen ? ' mobile-fullscreen' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="dialog-head">
          {icon && <Icon name={icon} />}
          <h2 id={titleId}>{title}</h2>
          {headerActions}
          {dismissable && <IconButton icon="close" label={t('common.close')} onClick={onClose} />}
        </div>
        <div className="dialog-body" ref={bodyRef}>
          {children}
        </div>
        {footer && <div className={`dialog-foot${scrolled ? ' scrolled' : ''}`}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Right side drawer for quick inspection without losing the table context. */
export function SideDrawer({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
  fullscreen,
  headerExtra,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  fullscreen?: boolean;
  headerExtra?: ReactNode;
}) {
  const { t } = useTranslation();
  useEscape(onClose, open);
  useBackToClose(open, onClose);
  useBodyScrollLock(open);
  if (!open) return null;
  return createPortal(
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside
        className={`drawer${wide ? ' wide' : ''}${fullscreen ? ' fullscreen' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        <div className="drawer-head">
          <h2>{title}</h2>
          {headerExtra}
          <IconButton icon="close" label={t('common.close')} onClick={onClose} />
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>,
    document.body,
  );
}

export function EmptyState({
  title,
  text,
  action,
  icon = 'inbox',
}: {
  title: string;
  text?: string;
  action?: ReactNode;
  icon?: string;
}) {
  return (
    <div className="empty">
      <svg width="96" height="80" viewBox="0 0 96 80" aria-hidden="true">
        <rect x="8" y="14" width="80" height="58" rx="12" fill="var(--primary-container)" />
        <rect x="20" y="28" width="40" height="6" rx="3" fill="var(--surface)" />
        <rect x="20" y="40" width="56" height="6" rx="3" fill="var(--surface)" />
        <rect x="20" y="52" width="30" height="6" rx="3" fill="var(--surface)" />
        <circle cx="76" cy="16" r="12" fill="var(--primary)" />
        <text x="76" y="21" textAnchor="middle" fontFamily="Material Symbols Rounded" fontSize="16" fill="var(--on-primary)">
          {icon}
        </text>
      </svg>
      <h3>{title}</h3>
      {text && <p style={{ margin: 0, maxWidth: 420 }}>{text}</p>}
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Loading({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="loading" role="status">
      <span className="spinner" />
      {label ?? t('common.loading')}
    </div>
  );
}

export function Alert({ tone = 'neutral', icon, children }: { tone?: Tone | 'info'; icon?: string; children: ReactNode }) {
  const iconName =
    icon ?? (tone === 'error' ? 'error' : tone === 'warning' ? 'warning' : tone === 'success' ? 'check_circle' : 'info');
  return (
    <div className={`alert ${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <Icon name={iconName} />
      <div>{children}</div>
    </div>
  );
}

export function ErrorText({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return <Alert tone="error">{message}</Alert>;
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  );
}

export function Check({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <div className="muted small">{hint}</div>}
      </span>
    </label>
  );
}

export function Stat({
  label,
  value,
  tone,
  icon,
  sub,
}: {
  label: ReactNode;
  value: ReactNode;
  tone?: 'pos' | 'neg';
  icon?: string;
  sub?: ReactNode;
}) {
  return (
    <div className="stat">
      <span className="stat-label">
        {icon && <Icon name={icon} />}
        {label}
      </span>
      <span className={`stat-value${tone ? ` ${tone}` : ''}`}>{value}</span>
      {sub && <span className="muted xsmall">{sub}</span>}
    </div>
  );
}

export function Progress({ value, max }: { value: number; max: number }) {
  const pct = max <= 0 ? (value > 0 ? 100 : 0) : Math.min(100, (value / max) * 100);
  return (
    <div className={`progress${max > 0 && value > max ? ' over' : ''}`} role="progressbar" aria-valuenow={Math.round(pct)}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Editable list of short strings (categories, etc.). */
export function TagEditor({
  values,
  onChange,
  placeholder,
  removeLabel,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  removeLabel: string;
}) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft('');
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="tag-list">
        {values.map((v) => (
          <span key={v} className="tag-input">
            {v}
            <button type="button" aria-label={`${removeLabel} ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}>
              <Icon name="close" />
            </button>
          </span>
        ))}
      </div>
      <input
        value={draft}
        placeholder={placeholder}
        maxLength={50}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}
