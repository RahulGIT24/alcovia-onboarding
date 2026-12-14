// The question tree drawn as a left-to-right flow chart (like a form-builder canvas).
//
//   - a list of questions goes left -> right on one row,
//   - the branches an answer opens hang BELOW their question, one column to the right,
//   - solid line  = answer -> its first follow-up question,
//   - dashed line = "then": where the student goes next (next question in the list, or, at the end of a
//     branch, back up to the parent's next question). That's the pre-order DFS from shared/questions.ts, drawn.
//
// How it renders, in two steps:
//   1. Render every card, measure their heights, then compute each card's position (computeLayout).
//   2. With the cards in place, measure where each connector dot is and draw an SVG curve between them.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Question, Tree } from '../../../shared/questions';

const COL_W = 230; // card width
const GAP_X = 80;  // horizontal space between columns (room for the curves)
const GAP_Y = 28;  // vertical space between a question and the branch below it

type Edge = [from: string, to: string, kind: 'then' | 'branch'];
type Layout = { pos: Record<string, { left: number; top: number }>; edges: Edge[]; width: number; height: number };

/** Pure function: card positions + which dots to connect. `heightOf(id)` gives a card's measured height. */
export function computeLayout(questions: Question[], heightOf: (id: string) => number): Layout {
  const pos: Layout['pos'] = {};
  const edges: Edge[] = [['then-start', 'in-' + (questions[0]?.id ?? 'finish'), 'then']];
  const put = (id: string, col: number, top: number) => (pos[id] = { left: col * (COL_W + GAP_X), top });

  // Same walk as the DFS. `after` = where the student goes when this list is finished.
  function placeList(list: Question[], col: number, top: number, after: string) {
    let bottom = top;
    list.forEach((q, i) => {
      const next = i + 1 < list.length ? list[i + 1].id : after;
      put(q.id, col, top);
      bottom = Math.max(bottom, top + heightOf(q.id));

      const options = q.options ?? [];
      const branches = options.filter((o) => o.children?.length);
      // Info cards, and answers without a branch, simply continue to the next question.
      if (q.type === 'info' || branches.length < options.length) edges.push([`then-${q.id}`, `in-${next}`, 'then']);

      let endCol = col;
      let branchTop = top + heightOf(q.id) + GAP_Y;
      for (const o of branches) {
        edges.push([`dot-${q.id}--${o.value}`, `in-${o.children![0].id}`, 'branch']);
        const r = placeList(o.children!, col + 1, branchTop, next);
        endCol = Math.max(endCol, r.endCol);
        bottom = Math.max(bottom, r.bottom);
        branchTop = r.bottom + GAP_Y; // the next branch starts below this whole branch
      }
      col = endCol + 1; // the next question goes to the right of the widest branch
    });
    return { endCol: col - 1, bottom };
  }

  put('start', 0, 0);
  const r = placeList(questions, 1, 0, 'finish');
  put('finish', r.endCol + 1, 0);
  return { pos, edges, width: (r.endCol + 2) * (COL_W + GAP_X), height: Math.max(r.bottom, heightOf('finish')) + 20 };
}

/** Every question in the tree, in DFS order, with first/last flags (to disable the move buttons). */
function flatten(list: Question[], out: { q: Question; first: boolean; last: boolean }[] = []) {
  list.forEach((q, i) => {
    out.push({ q, first: i === 0, last: i === list.length - 1 });
    q.options?.forEach((o) => flatten(o.children ?? [], out));
  });
  return out;
}

export function FlowChart({ tree, selectedId, onEdit, onAdd, onMove, onDelete }: {
  tree: Tree;
  selectedId: string | null;
  onEdit: (id: string) => void;
  onAdd: (target: string) => void; // 'root' or 'parentId:optionValue'
  onMove: (id: string, dir: 'up' | 'down') => void;
  onDelete: (id: string) => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(() => Number(localStorage.getItem('flowZoom') || 0.8));
  const [layout, setLayout] = useState<Layout | null>(null);
  const [paths, setPaths] = useState<{ d: string; kind: string }[]>([]);
  const el = (id: string) => document.getElementById(id);

  // Step 1: cards are rendered (invisible) -> measure heights -> compute positions.
  useLayoutEffect(() => {
    setLayout(computeLayout(tree.questions, (id) => el(`node-${id}`)?.offsetHeight ?? 0));
  }, [tree]);

  // Step 2: cards are in place -> draw a curve between each pair of dots.
  useLayoutEffect(() => {
    if (!layout || !boardRef.current) return;
    const board = boardRef.current.getBoundingClientRect();
    const centre = (e: HTMLElement) => {
      const r = e.getBoundingClientRect(); // screen pixels, so divide by the zoom to get board units
      return { x: (r.left - board.left + r.width / 2) / scale, y: (r.top - board.top + r.height / 2) / scale };
    };
    setPaths(layout.edges.flatMap(([fromId, toId, kind]) => {
      const from = el(fromId), to = el(toId);
      if (!from || !to) return [];
      const a = centre(from), b = centre(to);
      const bend = Math.max(40, Math.abs(b.x - a.x) / 2); // how far the curve pulls sideways
      return [{ kind, d: `M${a.x},${a.y} C${a.x + bend},${a.y} ${b.x - bend},${b.y} ${b.x},${b.y}` }];
    }));
  }, [layout, scale]);

  // After saving, bring the edited card into view.
  useEffect(() => {
    if (selectedId && layout) el(`node-${selectedId}`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [selectedId, layout]);

  const zoom = (step: number) => {
    const next = step === 0 ? 1 : Math.min(1.5, Math.max(0.4, scale + step * 0.1));
    localStorage.setItem('flowZoom', String(next));
    setScale(next);
  };
  const at = (id: string) => (layout?.pos[id] ? { left: layout.pos[id].left, top: layout.pos[id].top } : { visibility: 'hidden' as const });

  return (
    <>
      <div className="flow-toolbar">
        <span className="muted small">Solid line = follow-up for that answer · dashed line = where the student goes next</span>
        <span className="row" style={{ gap: 4 }}>
          <button className="sm" onClick={() => zoom(-1)} title="Zoom out">−</button>
          <button className="sm" onClick={() => zoom(0)} title="Reset zoom">{Math.round(scale * 100)}%</button>
          <button className="sm" onClick={() => zoom(1)} title="Zoom in">+</button>
        </span>
      </div>
      <div className="flow-canvas">
        <div className="flow-sizer" style={layout ? { width: layout.width * scale, height: layout.height * scale } : undefined}>
          <div className="flow-board" ref={boardRef}
            style={{ width: layout?.width, height: layout?.height, transform: `scale(${scale})` }}>
            <svg className="flow-edges" width={layout?.width} height={layout?.height}>
              {paths.map((p, i) => <path key={i} className={p.kind} d={p.d} />)}
            </svg>

            <div className="fnode fterminal" id="node-start" style={at('start')}>
              <b>Start</b><span className="dot out on" id="then-start" />
            </div>

            {flatten(tree.questions).map(({ q, first, last }) => (
              <FlowNode key={q.id} q={q} first={first} last={last} selected={q.id === selectedId} style={at(q.id)}
                onEdit={onEdit} onAdd={onAdd} onMove={onMove} onDelete={onDelete} />
            ))}

            <div className="fnode fterminal" id="node-finish" style={at('finish')}>
              <span className="dot in" id="in-finish" /><b>Finish</b>
              <div className="small muted" style={{ marginTop: 4 }}>Onboarding complete</div>
              <a className="small" href="#" onClick={(e) => { e.preventDefault(); onAdd('root'); }}>+ add a question before Finish</a>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

const TYPE_LABEL = { single: 'Single choice', multi: 'Multiple choice', info: 'Info card' };

function FlowNode({ q, first, last, selected, style, onEdit, onAdd, onMove, onDelete }: {
  q: Question; first: boolean; last: boolean; selected: boolean; style: React.CSSProperties;
  onEdit: (id: string) => void; onAdd: (target: string) => void; onMove: (id: string, dir: 'up' | 'down') => void; onDelete: (id: string) => void;
}) {
  const options = q.options ?? [];
  const branches = options.filter((o) => o.children?.length).length;
  const hasThen = q.type === 'info' || branches < options.length; // some answers simply continue
  return (
    <div className={`fnode ${q.type === 'info' ? 'finfo' : ''} ${selected ? 'selected' : ''}`} id={`node-${q.id}`} style={style}>
      <span className="dot in" id={`in-${q.id}`} />
      <div className="fhead">
        <span className="ftype">{TYPE_LABEL[q.type]}</span>
        <span className="factions">
          <button title="Edit" onClick={() => onEdit(q.id)}>✎</button>
          <button title="Move earlier" disabled={first} onClick={() => onMove(q.id, 'up')}>←</button>
          <button title="Move later" disabled={last} onClick={() => onMove(q.id, 'down')}>→</button>
          <button className="del" title="Delete" onClick={() => onDelete(q.id)}>✕</button>
        </span>
      </div>
      <div className="ftext" onClick={() => onEdit(q.id)}>{q.text}</div>
      {options.length > 0 && (
        <div className="fanswers">
          {options.map((o) => {
            const on = !!o.children?.length;
            return (
              <div key={o.value} className={`fanswer ${on ? 'on' : ''}`}>
                {o.label}
                <span className={`dot out add ${on ? 'on' : ''}`} id={`dot-${q.id}--${o.value}`} role="button"
                  title={on ? `Add another follow-up for "${o.label}"` : `Add a follow-up question for "${o.label}"`}
                  onClick={() => onAdd(`${q.id}:${o.value}`)}>{on ? '' : '+'}</span>
              </div>
            );
          })}
        </div>
      )}
      {hasThen && <div className="fthen">{branches ? 'Other answers' : 'Next'}<span className="dot out then" id={`then-${q.id}`} /></div>}
    </div>
  );
}
