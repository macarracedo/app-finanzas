import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { doc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDocument } from '../../lib/hooks';
import { MarkdownView } from '../../lib/markdown';
import type { HelpContentDoc } from './HelpContentSettings';
import { useResolvedTheme } from '../../lib/theme';
import logoPositive from '../../assets/images/positive/logo.png';
import logoNegative from '../../assets/images/negative/logo.png';
import { Button, Icon, M3Card } from '../../ui';

interface ManualTopic {
  id: string;
  to: string;
  icon: string;
  title: string;
  summary: string;
  steps: { text: string; icon?: string }[];
}

export default function HelpPage() {
  const { t } = useTranslation();
  const resolvedTheme = useResolvedTheme();
  const logo = resolvedTheme === 'dark' ? logoNegative : logoPositive;
  const helpDoc = useDocument<HelpContentDoc>(() => doc(db, 'app_info', 'help_content'), []);
  const customManual = helpDoc.data?.manual ?? {};
  const addedManual = Array.isArray(helpDoc.data?.customManual) ? helpDoc.data.customManual : [];
  const deletedIds = Array.isArray(helpDoc.data?.deletedIds) ? helpDoc.data.deletedIds : [];
  const manualOrder = Array.isArray(helpDoc.data?.manualOrder) ? helpDoc.data.manualOrder : [];

  const builtInTopics: ManualTopic[] = [
    {
      id: 'topic-dashboard',
      to: '/',
      icon: 'space_dashboard',
      title: t('help.manual.step1Title'),
      summary: t('help.manual.step1Body'),
      steps: [
        { text: t('help.manual.step1Body'), icon: 'space_dashboard' },
      ],
    },
    {
      id: 'topic-communities',
      to: '/communities',
      icon: 'diversity_3',
      title: t('help.manual.step2Title'),
      summary: t('help.manual.step2Body'),
      steps: [
        { text: t('help.manual.step2Body'), icon: 'add' },
        { text: `${t('profile.viewCards')} / ${t('profile.viewTable')}`, icon: 'grid_view' },
      ],
    },
    {
      id: 'topic-movements',
      to: '/campaigns',
      icon: 'receipt_long',
      title: t('help.manual.step3Title'),
      summary: t('help.manual.step3Body'),
      steps: [
        { text: t('help.manual.step3Body'), icon: 'receipt_long' },
      ],
    },
    {
      id: 'topic-bank',
      to: '/bank',
      icon: 'account_balance',
      title: t('help.manual.step4Title'),
      summary: t('help.manual.step4Body'),
      steps: [
        { text: t('help.manual.step4Body'), icon: 'account_balance' },
      ],
    },
    {
      id: 'topic-profile',
      to: '/me',
      icon: 'account_circle',
      title: t('help.manual.step5Title'),
      summary: t('help.manual.step5Body'),
      steps: [
        { text: `${t('profile.appearanceTitle')}: ${t('profile.themeAuto')} / ${t('profile.themeLight')} / ${t('profile.themeDark')}`, icon: 'brightness_auto' },
        { text: `${t('profile.languageTitle')}: ${t('profile.languageAuto')} / Español / Galego / English`, icon: 'translate' },
        { text: `${t('profile.viewModeTitle')}: ${t('profile.viewCards')} / ${t('profile.viewTable')}`, icon: 'table_rows' },
      ],
    },
  ];

  const allTopics: ManualTopic[] = [
    ...builtInTopics.filter((item) => !deletedIds.includes(item.id)),
    ...addedManual.map((item) => ({
      id: item.id,
      to: '',
      icon: 'article',
      title: item.title,
      summary: item.body,
      steps: [],
    })),
  ];

  const topicMap = new Map(allTopics.map((item) => [item.id, item]));
  const orderedIds = [
    ...manualOrder.filter((id) => topicMap.has(id)),
    ...allTopics.map((item) => item.id).filter((id) => !manualOrder.includes(id)),
  ];
  const topics = orderedIds.map((id) => topicMap.get(id)!).filter(Boolean);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('help.manualTitle')}</h1>
          <div className="subtitle">{t('help.subtitle')}</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div className="stack" style={{ flex: 1, minWidth: 280, gap: 16 }}>
          {topics.map((topic) => (
            <section key={topic.id} id={topic.id}>
              <M3Card>
                <div className="stack" style={{ gap: 12 }}>
                  <div className="row between" style={{ alignItems: 'center' }}>
                    <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                      <img
                        src={logo}
                        alt=""
                        style={{ width: 24, height: 24, objectFit: 'contain', borderRadius: 4 }}
                      />
                      <Icon name={topic.icon} />
                      <h2 style={{ margin: 0 }}>{topic.title}</h2>
                    </div>
                    {topic.to && (
                      <Link to={topic.to} className="small">
                        {topic.to}
                      </Link>
                    )}
                  </div>
                  <MarkdownView content={customManual[topic.id] ?? topic.summary} />
                  <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {topic.steps.map((s, idx) => (
                      <li key={idx} className="small">
                        <span className="row" style={{ gap: 6, alignItems: 'center', display: 'inline-flex' }}>
                          {s.icon && <Icon name={s.icon} />}
                          <span>{s.text}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              </M3Card>
            </section>
          ))}

          <section className="section">
            <M3Card>
              <div className="row between" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: '0 0 4px' }}>{t('help.faqTitle')}</h3>
                  <div className="muted small">{t('help.subtitle')}</div>
                </div>
                <Link to="/faq" style={{ textDecoration: 'none' }}>
                  <Button type="button" variant="outlined" icon="quiz">
                    {t('help.faqTitle')}
                  </Button>
                </Link>
              </div>
            </M3Card>
          </section>

          <section className="section">
            <M3Card>
              <div className="row between" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <div>
                  <h3 style={{ margin: '0 0 4px' }}>{t('support.title')}</h3>
                  <div className="muted small">{t('support.subtitle')}</div>
                </div>
                <Link to="/support" style={{ textDecoration: 'none' }}>
                  <Button type="button" variant="filled" icon="support_agent">
                    {t('support.title')}
                  </Button>
                </Link>
              </div>
            </M3Card>
          </section>
        </div>

        <aside style={{ width: 240, position: 'sticky', top: 80 }}>
          <M3Card title={t('help.manualTitle')}>
            <nav className="stack" style={{ gap: 6 }}>
              {topics.map((topic) => (
                <a
                  key={topic.id}
                  href={`#${topic.id}`}
                  className="row small"
                  style={{ gap: 8, alignItems: 'center', padding: '4px 0' }}
                >
                  <Icon name={topic.icon} />
                  <span>{topic.title}</span>
                </a>
              ))}
            </nav>
          </M3Card>
        </aside>
      </div>
    </div>
  );
}
