// Stage 5: the adaptive onboarding "decision model", as a TREE.
//
//   Question node ── option "Yes" ──> [child questions...]
//                 └─ option "No"  ──> [child questions...]
//
// - The tree's root is an ordered list of questions.
// - Every option of a question is a branch. A branch has its own ordered list of follow-up questions.
// - "info" nodes are content cards (what to show). They are leaves.
//
// The next question = a PRE-ORDER DEPTH-FIRST walk of the tree:
//   visit a question -> if unanswered, ask it
//                    -> else go down the branches of the option(s) the student picked
//                    -> then continue with the next sibling
//
// Why it can never contradict the student: a follow-up question lives UNDER the answer that
// unlocks it. If the student answered "No", the "Yes" branch is simply never visited.
// It's a JSON tree, so cycles are impossible by construction.

export interface Option {
  value: string;              // stable key stored in answers, e.g. "yes"
  label: string;              // what the student sees, e.g. "Yes"
  children?: Question[];      // follow-up questions on this branch
}

export interface Question {
  id: string;                 // unique in the whole tree, answers are stored by this id
  text: string;
  type: 'single' | 'multi' | 'info';
  options?: Option[];
}

export interface Tree {
  questions: Question[];      // the root level, asked top to bottom
}

export type Answers = Record<string, string | string[]>;

/** Pre-order DFS: the first question on the student's path that is still unanswered. */
export function nextQuestion(tree: Tree, answers: Answers): Question | null {
  function visit(nodes: Question[]): Question | null {
    for (const q of nodes) {
      if (!(q.id in answers)) return q;                        // first unanswered node on the path
      const picked = ([] as string[]).concat(answers[q.id]);
      for (const option of q.options ?? []) {
        if (picked.includes(option.value) && option.children?.length) {
          const found = visit(option.children);               // go down the chosen branch
          if (found) return found;
        }
      }
    }
    return null;                                              // whole path answered
  }
  return visit(tree.questions);
}

/** Every node in the tree (for lookups like "what was the text of question X"). */
export function allQuestions(tree: Tree): Question[] {
  const out: Question[] = [];
  const visit = (nodes: Question[]) =>
    nodes.forEach((q) => {
      out.push(q);
      q.options?.forEach((o) => visit(o.children ?? []));
    });
  visit(tree.questions);
  return out;
}

/** Checks an answer is valid for the question. Returns the normalised answer or an error. */
export function parseAnswer(q: Question, raw: unknown): { ok: true; value: string | string[] } | { ok: false; error: string } {
  if (q.type === 'info') return { ok: true, value: 'seen' };
  const allowed = (q.options ?? []).map((o) => o.value);
  if (q.type === 'single') {
    if (typeof raw !== 'string' || !allowed.includes(raw)) return { ok: false, error: 'Please pick one option' };
    return { ok: true, value: raw };
  }
  const list = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map(String);
  if (list.length === 0 || list.some((v) => !allowed.includes(v))) return { ok: false, error: 'Please pick at least one option' };
  return { ok: true, value: list };
}

/** Runs before a tree can be published. Returns human-readable problems. */
export function validateTree(tree: Tree): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  if (!tree.questions.length) errors.push('The tree needs at least one question.');

  const visit = (nodes: Question[], path: string) => {
    for (const q of nodes) {
      const where = `"${q.text || q.id}" (${path})`;
      if (!/^[a-z0-9_]+$/.test(q.id)) errors.push(`${where}: id must be lowercase letters, numbers or _`);
      if (ids.has(q.id)) errors.push(`${where}: id "${q.id}" is used twice`);
      ids.add(q.id);
      if (!q.text?.trim()) errors.push(`${where}: text is empty`);
      if (q.type === 'info') {
        if (q.options?.length) errors.push(`${where}: an info card can't have options`);
        continue;
      }
      const values = (q.options ?? []).map((o) => o.value);
      if (values.length < 2) errors.push(`${where}: needs at least 2 options`);
      if (new Set(values).size !== values.length) errors.push(`${where}: two options have the same key`);
      for (const o of q.options ?? []) visit(o.children ?? [], `${path} → ${q.id} = ${o.label}`);
    }
  };
  visit(tree.questions, 'root');
  return errors;
}

// ---------- Editing helpers (used by the admin tree editor) ----------

/** Finds the sibling list that contains a node, so we can edit / move / delete it in place. */
export function findSiblings(tree: Tree, id: string): { list: Question[]; index: number } | null {
  const search = (list: Question[]): { list: Question[]; index: number } | null => {
    const index = list.findIndex((q) => q.id === id);
    if (index >= 0) return { list, index };
    for (const q of list) for (const o of q.options ?? []) {
      const found = search(o.children ?? []);
      if (found) return found;
    }
    return null;
  };
  return search(tree.questions);
}

/** "Which exam are you preparing for?" -> "which_exam_are_you_preparing", made unique in the tree. */
export function makeId(tree: Tree, text: string): string {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').split('_').slice(0, 4).join('_') || 'question';
  const taken = new Set(allQuestions(tree).map((q) => q.id));
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  return id;
}

export function makeOptionValue(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'option';
}

// ---------- Default tree ----------

const opt = (value: string, label: string, children?: Question[]): Option => ({ value, label, ...(children ? { children } : {}) });

export const DEFAULT_TREE: Tree = {
  questions: [
    { id: 'grade', text: 'Which grade are you in?', type: 'single',
      options: [opt('8', 'Grade 8'), opt('9', 'Grade 9'), opt('10', 'Grade 10'), opt('11', 'Grade 11'), opt('12', 'Grade 12')] },
    { id: 'exam_prep', text: 'Are you preparing for a competitive exam?', type: 'single', options: [
      opt('yes', 'Yes', [
        { id: 'exam_name', text: 'Which exam are you preparing for?', type: 'single', options: [
          opt('jee', 'JEE', [{ id: 'jee_mentor_card', text: 'You will be matched with a mentor who cracked JEE, plus a weekly mock-test plan.', type: 'info' }]),
          opt('neet', 'NEET', [{ id: 'neet_mentor_card', text: 'You will be matched with a mentor who cracked NEET, plus a weekly biology drill.', type: 'info' }]),
          opt('cuet', 'CUET'),
          opt('olympiad', 'Olympiad'),
        ] },
        { id: 'exam_hours', text: 'How many hours a day do you study for it?', type: 'single',
          options: [opt('lt2', 'Less than 2'), opt('2to4', '2 to 4'), opt('gt4', 'More than 4')] },
      ]),
      opt('no', 'No', [
        { id: 'school_focus', text: 'Which subjects do you want help with at school?', type: 'multi',
          options: [opt('maths', 'Maths'), opt('science', 'Science'), opt('english', 'English'), opt('social', 'Social Studies')] },
      ]),
    ] },
    { id: 'interests', text: 'What excites you outside studies?', type: 'multi', options: [
      opt('business', 'Starting a business', [
        { id: 'business_idea', text: 'Do you already have a business idea?', type: 'single', options: [
          opt('yes', 'Yes, I have one', [{ id: 'business_card', text: 'Great! In your first month you will pitch your idea to an Alcovia mentor.', type: 'info' }]),
          opt('no', 'Not yet'),
        ] },
      ]),
      opt('coding', 'Coding'),
      opt('design', 'Design & art'),
      opt('sports', 'Sports'),
    ] },
    { id: 'study_time', text: 'When do you like to study?', type: 'single',
      options: [opt('morning', 'Morning'), opt('afternoon', 'Afternoon'), opt('night', 'Night')] },
  ],
};
