import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CURRENT_VERSION } from '../../information';
import { useSession } from '../../session';
import { Button, Field, M3Card } from '../../ui';

export default function SupportPage() {
  const { t } = useTranslation();
  const { profile, settings, user } = useSession();
  const prefix = settings?.supportSubjectPrefix?.trim() || '[Finance App] Support';
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [mailtoHref, setMailtoHref] = useState<string | null>(null);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const extra = subject.trim();
    const fullSubject = extra ? `${prefix} - ${extra}` : prefix;
    const senderInfo = [
      profile?.displayName ? `Name: ${profile.displayName}` : '',
      user?.email ? `Email: ${user.email}` : '',
      `Version: v${CURRENT_VERSION}`,
    ]
      .filter(Boolean)
      .join('\n');
    const fullBody = `${message.trim()}\n\n---\n${senderInfo}`;
    const href = `mailto:contacto@gdg.gal?subject=${encodeURIComponent(fullSubject)}&body=${encodeURIComponent(fullBody)}`;
    setMailtoHref(href);
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('support.title')}</h1>
          <div className="subtitle">{t('support.subtitle')}</div>
        </div>
      </div>

      <M3Card>
        <form className="form" onSubmit={handleSubmit}>
          <Field label={t('support.subject')}>
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              <span className="chip" style={{ whiteSpace: 'nowrap' }}>
                {prefix}
              </span>
              <input
                style={{ flex: 1 }}
                value={subject}
                maxLength={150}
                placeholder={t('support.subject')}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setMailtoHref(null);
                }}
              />
            </div>
          </Field>
          <Field label={t('support.message')}>
            <textarea
              required
              rows={5}
              value={message}
              maxLength={2000}
              placeholder={t('support.messagePlaceholder')}
              onChange={(e) => {
                setMessage(e.target.value);
                setMailtoHref(null);
              }}
            />
          </Field>
          <div className="row end" style={{ gap: 10 }}>
            <Button type="submit" variant="filled" icon="mail">
              {t('support.prepareEmail')}
            </Button>
          </div>
        </form>

        {mailtoHref && (
          <div
            style={{
              marginTop: 16,
              padding: 12,
              borderRadius: 8,
              background: 'var(--surface-2)',
              border: '1px solid var(--outline)',
            }}
          >
            <div className="small muted" style={{ marginBottom: 8 }}>
              {t('support.readyHint')}
            </div>
            <a href={mailtoHref} style={{ textDecoration: 'none' }}>
              <Button type="button" variant="filled" icon="open_in_new">
                {t('support.openMailClient')}
              </Button>
            </a>
          </div>
        )}
      </M3Card>
    </div>
  );
}
