import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDocument } from '../../lib/hooks';
import { useSession } from '../../session';
import { BRANCH_NAME, CURRENT_VERSION, LAST_UPDATE_DATETIME } from '../../information';
import { Button, ErrorText, Field, M3Card, M3Modal } from '../../ui';

const TOOLS = [
  { name: 'React 19', role: 'UI Framework', logo: 'https://cdn.simpleicons.org/react/61DAFB' },
  { name: 'TypeScript', role: 'Static Typing', logo: 'https://cdn.simpleicons.org/typescript/3178C6' },
  { name: 'Vite', role: 'Build Tool & Dev Server', logo: 'https://cdn.simpleicons.org/vite/646CFF' },
  { name: 'Firebase (Auth & Firestore)', role: 'Backend & Database', logo: 'https://cdn.simpleicons.org/firebase/DD2C00' },
  { name: 'React Router', role: 'Client Routing', logo: 'https://cdn.simpleicons.org/reactrouter/CA4245' },
  { name: 'i18next / react-i18next', role: 'Internationalization (ES, GL, EN)', logo: 'https://cdn.simpleicons.org/i18next/26A69A' },
  { name: 'read-excel-file', role: 'Bank Statement Import', logo: 'https://cdn.simpleicons.org/microsoftexcel/217346' },
  { name: 'qrcode', role: 'vCard QR Code Generation', logo: 'https://cdn.simpleicons.org/qrcode/000000' },
  { name: 'pdf.js (pdfjs-dist)', role: 'Client-side PDF Text Extraction', logo: 'https://cdn.simpleicons.org/adobeacrobatreader/EC1C24' },
  { name: 'jsPDF', role: 'Client-side Invoice PDF Generation', logo: 'https://cdn.simpleicons.org/adobeacrobatreader/D32F2F' },
  { name: 'html2canvas', role: 'Invoice Preview Rendering to PDF', logo: 'https://cdn.simpleicons.org/html5/E34F26' },
  { name: 'Vitest', role: 'Unit Testing', logo: 'https://cdn.simpleicons.org/vitest/6E9F18' },
];

interface AuthorInfo {
  id: 'main' | 'secondary';
  name: string;
  githubUrl: string;
  websiteUrl: string;
  email: string;
  showEmail: boolean;
}

interface AuthorsDoc {
  main: AuthorInfo;
  secondary: AuthorInfo;
}

const DEFAULT_AUTHORS: AuthorsDoc = {
  main: {
    id: 'main',
    name: 'Manuel Alonso Carracedo',
    githubUrl: 'https://github.com/manuelalonsocarracedo',
    websiteUrl: '',
    email: 'manuel@gdg.gal',
    showEmail: false,
  },
  secondary: {
    id: 'secondary',
    name: 'Cesáreo González Rodríguez',
    githubUrl: 'https://github.com/cesargonzalezrodriguez',
    websiteUrl: 'https://csr.com.es',
    email: 'gonzalezrodriguez.csr@gmail.com',
    showEmail: false,
  },
};

export default function InformationPage() {
  const { t } = useTranslation();
  const { perms, user } = useSession();
  const authorsDoc = useDocument<AuthorsDoc>(() => doc(db, 'app_info', 'authors'), []);
  const [editing, setEditing] = useState<AuthorInfo | null>(null);

  const authors: AuthorsDoc = {
    main: { ...DEFAULT_AUTHORS.main, ...(authorsDoc.data?.main ?? {}) },
    secondary: { ...DEFAULT_AUTHORS.secondary, ...(authorsDoc.data?.secondary ?? {}) },
  };

  function canEditAuthor(author: AuthorInfo): boolean {
    if (perms.rank === 'superadmin') return true;
    const userEmail = user?.email?.toLowerCase();
    return Boolean(userEmail && author.email && userEmail === author.email.toLowerCase());
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('information.title')}</h1>
          <div className="subtitle">{t('information.subtitle')}</div>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 20 }}>
        <M3Card title={t('information.appDetails')}>
          <div className="stack" style={{ gap: 10 }}>
            <div className="row between">
              <span className="muted small">{t('information.version')}</span>
              <span style={{ fontWeight: 500 }}>v{CURRENT_VERSION}</span>
            </div>
            <div className="row between">
              <span className="muted small">{t('information.branch')}</span>
              <span style={{ fontWeight: 500 }}>{BRANCH_NAME.toUpperCase()}</span>
            </div>
            <div className="row between">
              <span className="muted small">{t('information.lastUpdate')}</span>
              <span style={{ fontWeight: 500 }}>{LAST_UPDATE_DATETIME}</span>
            </div>
            <div className="row between">
              <span className="muted small">{t('information.supportEmail')}</span>
              <a href="mailto:contacto@gdg.gal?subject=%5BFinance%20App%5D%20Support">contacto@gdg.gal</a>
            </div>
          </div>
        </M3Card>

        <M3Card title={t('information.creatorsTitle')}>
          <div className="stack" style={{ gap: 14 }}>
            {(['main', 'secondary'] as const).map((key) => {
              const author = authors[key];
              const linkUrl = author.websiteUrl.trim() || author.githubUrl.trim();
              return (
                <div key={key} style={key === 'secondary' ? { opacity: 0.7 } : undefined}>
                  <div className="row between" style={{ alignItems: 'center' }}>
                    <span className="muted xsmall">
                      {key === 'main' ? t('information.mainAuthor') : t('information.secondaryAuthor')}
                    </span>
                    {canEditAuthor(author) && (
                      <Button variant="text" small onClick={() => setEditing(author)}>
                        {t('common.edit')}
                      </Button>
                    )}
                  </div>
                  <div className="row between" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                    <div style={{ fontWeight: 500 }}>{author.name}</div>
                    {linkUrl && (
                      <a href={linkUrl} target="_blank" rel="noreferrer">
                        {linkUrl.replace(/^https?:\/\//, '')}
                      </a>
                    )}
                  </div>
                  {author.showEmail && author.email && (
                    <div className="small">
                      <a href={`mailto:${author.email}`}>{author.email}</a>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </M3Card>
      </div>

      <section className="section">
        <h2 style={{ marginBottom: 12 }}>{t('information.toolsTitle')}</h2>
        <div className="grid-cards">
          {TOOLS.map((tool) => (
            <M3Card key={tool.name}>
              <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                <img
                  src={tool.logo}
                  alt=""
                  style={{ width: 28, height: 28, objectFit: 'contain', flexShrink: 0 }}
                />
                <div>
                  <div style={{ fontWeight: 600 }}>{tool.name}</div>
                  <div className="muted small">{tool.role}</div>
                </div>
              </div>
            </M3Card>
          ))}
        </div>
      </section>

      {editing && (
        <AuthorEditModal
          author={editing}
          authors={authors}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function AuthorEditModal({
  author,
  authors,
  onClose,
}: {
  author: AuthorInfo;
  authors: AuthorsDoc;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(author.name);
  const [githubUrl, setGithubUrl] = useState(author.githubUrl);
  const [websiteUrl, setWebsiteUrl] = useState(author.websiteUrl);
  const [email, setEmail] = useState(author.email);
  const [showEmail, setShowEmail] = useState(author.showEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim()) return setError(t('errors.required'));
    setBusy(true);
    setError(null);
    try {
      const updated: AuthorInfo = {
        ...author,
        name: name.trim(),
        githubUrl: githubUrl.trim(),
        websiteUrl: websiteUrl.trim(),
        email: email.trim(),
        showEmail,
      };
      await setDoc(doc(db, 'app_info', 'authors'), {
        ...authors,
        [author.id]: updated,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Modal open onClose={onClose} title={t('information.editAuthor')}>
      <div className="form">
        <Field label={t('common.name')}>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('information.githubUrl')}>
          <input type="url" value={githubUrl} placeholder="https://github.com/..." onChange={(e) => setGithubUrl(e.target.value)} />
        </Field>
        <Field label={t('information.personalWebsite')}>
          <input type="url" value={websiteUrl} placeholder="https://..." onChange={(e) => setWebsiteUrl(e.target.value)} />
        </Field>
        <Field label={t('auth.email')}>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
          <input type="checkbox" checked={showEmail} onChange={(e) => setShowEmail(e.target.checked)} />
          <span>{t('information.showEmail')}</span>
        </label>
        <ErrorText message={error} />
        <div className="row end" style={{ gap: 8 }}>
          <Button type="button" variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="filled" onClick={() => void save()} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </M3Modal>
  );
}
