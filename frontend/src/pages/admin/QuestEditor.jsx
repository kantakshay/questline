import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { createQuest, getAdminQuest, updateQuest } from '../../api/client';
import { slugify } from '../../quests/slugify';
import { TRACKS } from '../../quests/tracks';
import '../QuestBoard.css';
import '../QuestDetail.css';
import './Admin.css';

const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'];
const TEMPLATE_OWNER = 'questline-templates';

const EMPTY_FORM = {
  slug: '',
  title: '',
  track: 'frontend',
  difficulty: 'beginner',
  xp: '100',
  sortOrder: '0',
  templateRepo: '',
  isPublished: false,
  briefing: '',
};

// Inputs hold text; the API wants numbers. An empty box becomes NaN → sent as null →
// the API answers 400 "xp: expected number", instead of silently saving 0.
const toNumber = (text) => (String(text).trim() === '' ? NaN : Number(text));

const toForm = (quest) => ({
  slug: quest.slug,
  title: quest.title,
  track: quest.track,
  difficulty: quest.difficulty,
  xp: String(quest.xp),
  sortOrder: String(quest.sortOrder),
  templateRepo: quest.templateRepo,
  isPublished: quest.isPublished,
  briefing: quest.briefing,
});

// Everything except the slug: that is only sent when creating (it never changes).
const toPayload = (form) => ({
  title: form.title,
  track: form.track,
  difficulty: form.difficulty,
  xp: toNumber(form.xp),
  sortOrder: toNumber(form.sortOrder),
  templateRepo: form.templateRepo,
  isPublished: form.isPublished,
  briefing: form.briefing,
});

// One page for both "new mission" (/admin/quests/new) and "edit" (/admin/quests/:slug/edit).
function QuestEditor() {
  const { slug } = useParams();
  const isNew = slug === undefined;
  const navigate = useNavigate();

  // loading → ready | notFound | error  (a new quest is ready straight away)
  const [status, setStatus] = useState(isNew ? 'ready' : 'loading');
  const [form, setForm] = useState(EMPTY_FORM);
  // Until the admin types their own slug / template repo, we suggest them from the title.
  const [touched, setTouched] = useState({ slug: false, templateRepo: false });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);

  useEffect(() => {
    if (isNew) return undefined;
    let cancelled = false;
    setStatus('loading');
    getAdminQuest(slug)
      .then((quest) => {
        if (cancelled) return;
        setForm(toForm(quest));
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus(err.status === 404 || err.status === 400 ? 'notFound' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [isNew, slug]);

  function setField(name, value) {
    setForm((prev) => {
      const next = { ...prev, [name]: value };
      if (isNew && name === 'title' && !touched.slug) next.slug = slugify(value);
      if (isNew && (name === 'title' || name === 'slug') && !touched.templateRepo) {
        next.templateRepo = next.slug ? `${TEMPLATE_OWNER}/${next.slug}` : '';
      }
      return next;
    });
    if (name === 'slug' || name === 'templateRepo') setTouched((t) => ({ ...t, [name]: true }));
  }

  const onChange = (e) => {
    const { name, type, value, checked } = e.target;
    setField(name, type === 'checkbox' ? checked : value);
  };

  async function handleSubmit(e) {
    e.preventDefault();
    if (saving) return; // a double-click must not send two requests
    setSaving(true);
    setSaveError(null);
    try {
      if (isNew) await createQuest({ slug: form.slug, ...toPayload(form) });
      else await updateQuest(slug, toPayload(form));
      navigate('/admin/quests');
    } catch (err) {
      // The API's message is safe to show (e.g. 409 "a quest with the slug ... already exists").
      setSaveError(err.message || 'The mission could not be saved.');
      setSaving(false);
    }
  }

  const backLink = (
    <Link to="/admin/quests" className="quest-detail-back">
      ← Mission control
    </Link>
  );

  if (status === 'loading') {
    return (
      <div className="quest-board">
        {backLink}
        <p className="quest-board-status">Loading mission…</p>
      </div>
    );
  }
  if (status === 'notFound') {
    return (
      <div className="quest-board">
        {backLink}
        <h1 className="quest-board-title">No such mission</h1>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="quest-board">
        {backLink}
        <p className="quest-board-status" role="alert">
          Mission control is offline. The mission couldn't be loaded.
        </p>
      </div>
    );
  }

  return (
    <div className="quest-board">
      {backLink}
      <header className="quest-board-header">
        <div className="quest-board-eyebrow">Mission control</div>
        <h1 className="quest-board-title">{isNew ? 'New mission' : `Edit: ${form.title}`}</h1>
      </header>

      <form className="admin-form" onSubmit={handleSubmit}>
        <label className="admin-field">
          <span>Title</span>
          <input name="title" value={form.title} onChange={onChange} required maxLength={120} />
        </label>

        <div className="admin-field">
          {/* The hint sits outside the <label> so the field's accessible name is just "Slug". */}
          <label className="admin-field">
            <span>Slug</span>
            <input
              name="slug"
              value={form.slug}
              onChange={onChange}
              required
              maxLength={100}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              readOnly={!isNew}
              aria-describedby="slug-hint"
            />
          </label>
          <small id="slug-hint" className="admin-hint">
            {isNew
              ? `Used in the mission's URL: /quests/${form.slug || 'your-slug'}. It can't be changed later.`
              : "Slugs never change: they're in bookmarks and repo names."}
          </small>
        </div>

        <div className="admin-row">
          <label className="admin-field">
            <span>Track</span>
            <select name="track" value={form.track} onChange={onChange}>
              {TRACKS.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.title}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-field">
            <span>Difficulty</span>
            <select name="difficulty" value={form.difficulty} onChange={onChange}>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="admin-field">
            <span>XP</span>
            <input name="xp" type="number" min="0" max="10000" step="1" value={form.xp} onChange={onChange} required />
          </label>
          <label className="admin-field">
            <span>Board order</span>
            <input
              name="sortOrder"
              type="number"
              min="0"
              max="100000"
              step="1"
              value={form.sortOrder}
              onChange={onChange}
              required
            />
          </label>
        </div>

        <label className="admin-field">
          <span>Template repo</span>
          <input
            name="templateRepo"
            value={form.templateRepo}
            onChange={onChange}
            required
            placeholder="questline-templates/my-mission"
          />
        </label>

        <label className="admin-field">
          <span>Briefing</span>
          <textarea name="briefing" value={form.briefing} onChange={onChange} required rows={14} maxLength={10000} />
        </label>

        <label className="admin-check">
          <input name="isPublished" type="checkbox" checked={form.isPublished} onChange={onChange} />
          <span>Live on the quest board (unchecked = draft, only admins can see it)</span>
        </label>

        {saveError && (
          <p className="admin-error" role="alert">
            {saveError}
          </p>
        )}

        <div className="admin-actions">
          <button type="submit" className="admin-button" disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Create mission' : 'Save changes'}
          </button>
          <Link to="/admin/quests" className="quest-detail-back">
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}

export default QuestEditor;
