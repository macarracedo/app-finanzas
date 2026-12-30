import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { contactDisplayName, formatIban } from '../../lib/format';
import type { ContactEntry } from '../../types';
import { Avatar, Button, Icon, StatusChip } from '../../ui';

interface ContactLinkProps {
  contact: ContactEntry;
  avatarSize?: number;
  className?: string;
}

const POPOVER_WIDTH = 280;
const VIEWPORT_PAD = 12;

export function ContactLink({ contact, avatarSize = 14, className }: ContactLinkProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; placement: 'top' | 'bottom' } | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCloseTimer(), []);

  const canHover = () =>
    typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const openPopover = () => {
    if (!canHover() || !triggerRef.current) return;
    clearCloseTimer();
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const desiredLeft = rect.left + rect.width / 2 - POPOVER_WIDTH / 2;
    const left = Math.max(VIEWPORT_PAD, Math.min(desiredLeft, vw - POPOVER_WIDTH - VIEWPORT_PAD));
    const placeAbove = rect.top > 220;
    setCoords({
      left,
      top: placeAbove ? rect.top - 8 : rect.bottom + 8,
      placement: placeAbove ? 'top' : 'bottom',
    });
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => setCoords(null), 150);
  };

  const goToDetail = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    clearCloseTimer();
    setCoords(null);
    navigate(`/contacts?view=${encodeURIComponent(contact.id)}`);
  };

  const displayName = contactDisplayName(contact);
  const firstIban = contact.ibans?.find((i) => i.iban)?.iban;
  const firstEmail = contact.emails?.find((e) => e.email)?.email;
  const firstPhone = contact.phones?.find((p) => p.phone)?.phone;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`contact-link${className ? ` ${className}` : ''}`}
        onClick={goToDetail}
        onMouseEnter={openPopover}
        onMouseLeave={scheduleClose}
        onFocus={openPopover}
        onBlur={scheduleClose}
        title={contact.nickname?.trim() ? `${displayName} (${contact.name})` : contact.name}
      >
        {contact.photoUrl ? (
          <img
            src={contact.photoUrl}
            alt=""
            className="contact-link-photo"
            style={{ width: avatarSize, height: avatarSize }}
          />
        ) : (
          <span
            className="contact-link-fallback"
            style={{ width: avatarSize, height: avatarSize, fontSize: Math.max(9, avatarSize - 5) }}
          >
            {(displayName || '?').slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="ellipsis">{displayName}</span>
      </button>

      {coords &&
        createPortal(
          <div
            className={`contact-popover ${coords.placement === 'top' ? 'is-top' : 'is-bottom'}`}
            style={{ left: coords.left, top: coords.top, width: POPOVER_WIDTH }}
            onMouseEnter={clearCloseTimer}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label={displayName}
          >
            <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'nowrap' }}>
              <Avatar name={displayName || '?'} photoURL={contact.photoUrl} size="sm" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="ellipsis" style={{ fontWeight: 600, fontSize: '0.9375rem' }}>
                  {displayName}
                </div>
                {contact.nickname?.trim() && contact.name && contact.nickname.trim() !== contact.name.trim() && (
                  <div className="ellipsis muted xsmall">{contact.name}</div>
                )}
                <div style={{ marginTop: 2 }}>
                  <StatusChip tone="neutral" icon={contact.type === 'company' ? 'business' : 'person'}>
                    {t(`contacts.${contact.type}`)}
                  </StatusChip>
                </div>
              </div>
            </div>

            {(firstEmail || firstPhone || firstIban) && (
              <div className="contact-popover-info">
                {firstEmail && (
                  <div className="contact-popover-row">
                    <Icon name="mail" />
                    <span className="ellipsis">{firstEmail}</span>
                  </div>
                )}
                {firstPhone && (
                  <div className="contact-popover-row">
                    <Icon name="call" />
                    <span className="ellipsis tabular">{firstPhone}</span>
                  </div>
                )}
                {firstIban && (
                  <div className="contact-popover-row">
                    <Icon name="account_balance" />
                    <span className="ellipsis tabular">{formatIban(firstIban)}</span>
                  </div>
                )}
              </div>
            )}

            <div className="contact-popover-footer">
              <Button variant="tonal" small icon="open_in_new" onClick={goToDetail}>
                {t('contacts.openDetail')}
              </Button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
