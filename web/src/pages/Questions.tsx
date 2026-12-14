// Question tree editor: the flow chart, a side panel to edit/add one card, and draft -> publish.
import { useState, FormEvent } from 'react';
import { allQuestions, Question, Tree } from '../../../shared/questions';
import { api } from '../lib/api';
import { useAdmin, useApi } from '../lib/admin';
import { fmt } from '../lib/format';
import { Btn, Loading } from '../components/ui';
import { FlowChart } from '../components/FlowChart';

// What the side panel shows: edit a card, or add a new one (at the root, or under an answer "parentId:value").
type Panel = { mode: 'edit'; id: string } | { mode: 'add'; target: string } | null;

type Data = { draft: Tree; version: number | null; savedAt: string | null; usage: number; hasChanges: boolean; errors: string[] };

export function QuestionsPage() {
  const { act } = useAdmin();
  const { data, error } = useApi<Data>('/api/admin/questions');
  const [panel, setPanel] = useState<Panel>(null);
  const [selected, setSelected] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;

  const post = (path: string, body: object = {}) => act(() => api(`/api/admin/questions${path}`, body));
  const open = (p: Panel) => {
    setPanel(p);
    setSelected(p?.mode === 'edit' ? p.id : p?.mode === 'add' && p.target !== 'root' ? p.target.split(':')[0] : null);
  };

  return (
    <>
      <div className="page-head"><div>
        <h1>Onboarding question flow</h1>
        <div className="muted">Read it left to right. Each answer can open its own follow-up questions. Students only follow the lines of the answers they pick.</div>
      </div></div>

      <PublishBar d={data} onPublish={() => post('/publish')} onDiscard={() => post('/discard')} />

      <div className={panel ? 'tree-layout' : ''}>
        <div className="card flow-card">
          <FlowChart
            tree={data.draft}
            selectedId={selected}
            onEdit={(id) => open({ mode: 'edit', id })}
            onAdd={(target) => open({ mode: 'add', target })}
            onMove={(id, dir) => post(`/${id}/move`, { dir })}
            onDelete={(id) => window.confirm('Delete this question and all follow-ups after its answers?') && post(`/${id}/delete`)}
          />
        </div>
        {panel && (
          <div className="tree-side">
            <Editor
              key={JSON.stringify(panel)} // a different card = a fresh form
              panel={panel}
              tree={data.draft}
              onCancel={() => open(null)}
              onSave={async (body) => {
                const r = await post('/save', body);
                if (r) { setPanel(null); setSelected(r.id); }
              }}
            />
          </div>
        )}
      </div>

      <details className="card" style={{ background: '#fafbff' }}>
        <summary>How the flow works</summary>
        <ol className="small" style={{ paddingLeft: 18, margin: '10px 0 0' }}>
          <li>The top row is asked to everyone, left to right, from Start to Finish.</li>
          <li>An answer with a <b>solid line</b> opens follow-up questions, asked right after it.</li>
          <li>Not picking that answer skips its whole branch, so students never see questions that contradict what they said.</li>
          <li>The <b>dashed line</b> shows where the student goes next. At the end of a branch it returns to the main row.</li>
          <li><b>Info cards</b> show content (e.g. "you'll get a JEE mentor").</li>
          <li>Click a <b>+</b> dot to add a follow-up for that answer, or click a card to edit it. Changes are a draft until you publish.</li>
        </ol>
        <div className="hint" style={{ marginTop: 8 }}>Under the hood: a tree, walked with a pre-order depth-first search.</div>
      </details>
    </>
  );
}

function PublishBar({ d, onPublish, onDiscard }: { d: Data; onPublish: () => Promise<unknown>; onDiscard: () => Promise<unknown> }) {
  return (
    <div className={`card publish-bar ${d.hasChanges ? 'dirty' : ''}`}>
      <div className="row">
        <b>Live: v{d.version ?? '—'}</b>
        <span className="muted small">{d.savedAt && `published ${fmt(d.savedAt)}`} · {d.usage} student(s) mid-onboarding keep the version they started with</span>
      </div>
      {d.hasChanges ? (
        <div className="row">
          <span className="badge b-amber">Unpublished changes: students still see v{d.version}</span>
          <Btn className="sm" confirm="Throw away all unpublished changes?" onClick={onDiscard}>Discard</Btn>
          <Btn className="sm primary" disabled={d.errors.length > 0} onClick={onPublish}>Publish as v{(d.version ?? 0) + 1}</Btn>
        </div>
      ) : <span className="badge b-green">All changes published</span>}
      {d.hasChanges && d.errors.length > 0 && (
        <div className="flash err small" style={{ width: '100%', margin: '8px 0 0' }}>
          <b>Fix before publishing:</b>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{d.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

type Row = { label: string; value: string; branches: number };

function Editor({ panel, tree, onSave, onCancel }: {
  panel: NonNullable<Panel>; tree: Tree; onSave: (body: object) => Promise<void>; onCancel: () => void;
}) {
  const nodes = allQuestions(tree);
  const existing: Question | undefined = panel.mode === 'edit' ? nodes.find((q) => q.id === panel.id) : undefined;
  const [text, setText] = useState(existing?.text ?? '');
  const [type, setType] = useState<Question['type']>(existing?.type ?? 'single');
  const [rows, setRows] = useState<Row[]>(() => {
    const current = (existing?.options ?? []).map((o) => ({ label: o.label, value: o.value, branches: o.children?.length ?? 0 }));
    return current.length ? current : [{ label: '', value: '', branches: 0 }, { label: '', value: '', branches: 0 }];
  });

  // Panel title: what are we editing, and where does it go?
  let title: React.ReactNode = 'Edit question';
  if (panel.mode === 'add') {
    const [parentId, value] = panel.target.split(':');
    const parent = nodes.find((q) => q.id === parentId);
    const option = parent?.options?.find((o) => o.value === value);
    title = parent ? <>Add follow-up when <i>"{parent.text}"</i> = <b>{option?.label}</b></> : 'Add a question for everyone';
  }

  const setRow = (i: number, label: string) => setRows(rows.map((r, j) => (j === i ? { ...r, label } : r)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      mode: panel.mode,
      target: panel.mode === 'edit' ? panel.id : panel.target,
      text, type,
      options: rows.map(({ label, value }) => ({ label, value })), // empty labels are dropped by the server
    });
  };

  return (
    <form className="card editor" onSubmit={submit}>
      <h2>{title}</h2>
      <div className="field">
        <label>Question / card text</label>
        <textarea rows={2} required value={text} onChange={(e) => setText(e.target.value)} style={{ fontFamily: 'inherit', fontSize: 14 }} />
      </div>
      <div className="field">
        <label>Type</label>
        <div className="row">
          {(['single', 'multi', 'info'] as const).map((t) => (
            <label key={t} style={{ fontWeight: 400 }}>
              <input type="radio" checked={type === t} onChange={() => setType(t)} /> {t === 'single' ? 'Single choice' : t === 'multi' ? 'Multiple choice' : 'Info card'}
            </label>
          ))}
        </div>
      </div>
      {type !== 'info' && (
        <div className="field">
          <label>Answers</label>
          {rows.map((r, i) => (
            <div className="row" key={i} style={{ marginBottom: 6, flexWrap: 'nowrap' }}>
              <input type="text" value={r.label} placeholder="New answer…" onChange={(e) => setRow(i, e.target.value)} />
              {r.branches > 0 && <span className="badge b-brand" title="This answer has follow-up questions">{r.branches} ↳</span>}
              <button type="button" className="sm" disabled={r.branches > 0}
                title={r.branches ? 'Has follow-up questions: delete those first' : 'Remove answer'}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="sm" onClick={() => setRows([...rows, { label: '', value: '', branches: 0 }])}>+ Add answer</button>
        </div>
      )}
      {existing && <div className="hint" style={{ marginBottom: 10 }}>ID: <code>{existing.id}</code> (stays fixed, answers are stored under it)</div>}
      <div className="row">
        <button className="primary">Save to draft</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
