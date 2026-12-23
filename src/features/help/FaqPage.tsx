import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { doc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDocument } from '../../lib/hooks';
import { MarkdownView } from '../../lib/markdown';
import type { HelpContentDoc } from './HelpContentSettings';
import { useSession } from '../../session';
import { Button, M3Card } from '../../ui';

export default function FaqPage() {
  const { t } = useTranslation();
  const { labels } = useSession();
  const helpDoc = useDocument<HelpContentDoc>(() => doc(db, 'app_info', 'help_content'), []);
  const customFaq = helpDoc.data?.faq ?? {};
  const addedFaq = Array.isArray(helpDoc.data?.customFaq) ? helpDoc.data.customFaq : [];
  const deletedIds = Array.isArray(helpDoc.data?.deletedIds) ? helpDoc.data.deletedIds : [];
  const faqOrder = Array.isArray(helpDoc.data?.faqOrder) ? helpDoc.data.faqOrder : [];

  const builtInFaqs = [
    { id: 'q1', q: t('help.faq.q1'), a: customFaq.q1 ?? t('help.faq.a1'), to: '/me', label: t('nav.myProfile') },
    { id: 'q2', q: t('help.faq.q2'), a: customFaq.q2 ?? t('help.faq.a2'), to: '/communities', label: labels.communities },
    { id: 'q3', q: t('help.faq.q3'), a: customFaq.q3 ?? t('help.faq.a3'), to: '/campaigns', label: labels.campaigns },
    { id: 'q4', q: t('help.faq.q4'), a: customFaq.q4 ?? t('help.faq.a4'), to: '/information', label: t('nav.information') },
  ].filter((item) => !deletedIds.includes(item.id));

  const allFaqs = [
    ...builtInFaqs,
    ...addedFaq.map((item) => ({ id: item.id, q: item.title, a: item.body, to: '', label: '' })),
  ];
  const faqMap = new Map(allFaqs.map((item) => [item.id, item]));
  const orderedIds = [
    ...faqOrder.filter((id) => faqMap.has(id)),
    ...allFaqs.map((item) => item.id).filter((id) => !faqOrder.includes(id)),
  ];
  const faqs = orderedIds.map((id) => faqMap.get(id)!).filter(Boolean);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('help.faqTitle')}</h1>
          <div className="subtitle">{t('help.subtitle')}</div>
        </div>
      </div>

      <section className="section">
        <div className="stack" style={{ gap: 10 }}>
          {faqs.map((item) => {
            const isLong = item.a.length > 120;
            const preview = isLong ? `${item.a.slice(0, 120).trimEnd()}...` : item.a;
            return (
              <M3Card key={item.q}>
                {isLong ? (
                  <details>
                    <summary style={{ cursor: 'pointer', listStyle: 'none' }}>
                      <div style={{ fontWeight: 600 }}>{item.q}</div>
                      <div className="muted small" style={{ marginTop: 4 }}>
                        {preview}
                      </div>
                    </summary>
                    <div style={{ margin: '8px 0 0' }}>
                      <MarkdownView content={item.a} />
                      {item.to && (
                        <Link to={item.to} className="small" style={{ fontWeight: 500 }}>
                          → {item.label}
                        </Link>
                      )}
                    </div>
                  </details>
                ) : (
                  <div>
                    <div style={{ fontWeight: 600 }}>{item.q}</div>
                    <div style={{ margin: '6px 0 0' }}>
                      <MarkdownView content={item.a} />
                      {item.to && (
                        <Link to={item.to} className="small" style={{ fontWeight: 500 }}>
                          → {item.label}
                        </Link>
                      )}
                    </div>
                  </div>
                )}
              </M3Card>
            );
          })}
        </div>
      </section>

      <section className="section">
        <M3Card>
          <div className="row between" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <h3 style={{ margin: '0 0 4px' }}>{t('help.manualTitle')}</h3>
              <div className="muted small">{t('help.subtitle')}</div>
            </div>
            <Link to="/manual" style={{ textDecoration: 'none' }}>
              <Button type="button" variant="outlined" icon="menu_book">
                {t('help.manualTitle')}
              </Button>
            </Link>
          </div>
        </M3Card>
      </section>

      <section className="section">
        <M3Card title={t('help.contactTitle')}>
          <div className="row between" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <div className="muted xsmall">{t('information.mainAuthor')}</div>
              <div style={{ fontWeight: 600 }}>Manuel Alonso Carracedo</div>
              <div className="small muted">manuel@gdg.gal</div>
            </div>
            <a href="mailto:manuel@gdg.gal?subject=%5BFinance%20App%5D%20Help" style={{ textDecoration: 'none' }}>
              <Button type="button" variant="filled" icon="mail">
                {t('help.sendEmail')}
              </Button>
            </a>
          </div>
        </M3Card>
      </section>
    </div>
  );
}
