import { describe, it, expect } from 'vitest';
import { nextQuestion, validateTree, parseAnswer, findSiblings, allQuestions, DEFAULT_TREE, Answers, Tree } from '../shared/questions.js';

/** Plays through the tree with fixed answers; returns the ids shown, in order. */
function walk(tree: Tree, choices: Answers) {
  const answers: Answers = {};
  const shown: string[] = [];
  for (let q = nextQuestion(tree, answers); q; q = nextQuestion(tree, answers)) {
    shown.push(q.id);
    answers[q.id] = q.type === 'info' ? 'seen' : choices[q.id];
  }
  return shown;
}

const yesNo = (yes?: Tree['questions'], no?: Tree['questions']) => [
  { value: 'yes', label: 'Yes', ...(yes ? { children: yes } : {}) },
  { value: 'no', label: 'No', ...(no ? { children: no } : {}) },
];

describe('decision model (pre-order DFS over the tree)', () => {
  it('"No" to exam prep: the whole exam branch is skipped', () => {
    const shown = walk(DEFAULT_TREE, { grade: '9', exam_prep: 'no', school_focus: ['maths'], interests: ['sports'], study_time: 'morning' });
    expect(shown).toEqual(['grade', 'exam_prep', 'school_focus', 'interests', 'study_time']);
  });

  it('"Yes" + JEE: exam branch, then the JEE card, then back up to the next sibling', () => {
    const shown = walk(DEFAULT_TREE, { grade: '11', exam_prep: 'yes', exam_name: 'jee', exam_hours: 'gt4', interests: ['coding'], study_time: 'night' });
    expect(shown).toEqual(['grade', 'exam_prep', 'exam_name', 'jee_mentor_card', 'exam_hours', 'interests', 'study_time']);
  });

  it('a deeper branch is only reached through its whole path (business -> has idea -> card)', () => {
    const noIdea = walk(DEFAULT_TREE, { grade: '9', exam_prep: 'no', school_focus: ['maths'], interests: ['business'], business_idea: 'no', study_time: 'night' });
    expect(noIdea).toContain('business_idea');
    expect(noIdea).not.toContain('business_card');
    const noBusiness = walk(DEFAULT_TREE, { grade: '9', exam_prep: 'no', school_focus: ['maths'], interests: ['design'], study_time: 'night' });
    expect(noBusiness).not.toContain('business_idea');
  });

  it('multiple choice visits the branch of every picked answer, in answer order', () => {
    const tree: Tree = { questions: [{ id: 'likes', text: 'Likes?', type: 'multi', options: [
      { value: 'a', label: 'A', children: [{ id: 'a_q', text: 'About A', type: 'info' }] },
      { value: 'b', label: 'B', children: [{ id: 'b_q', text: 'About B', type: 'info' }] },
      { value: 'c', label: 'C' },
    ] }] };
    expect(walk(tree, { likes: ['b', 'a'] })).toEqual(['likes', 'a_q', 'b_q']);
  });

  it('rejects answers that are not one of the options', () => {
    const q = DEFAULT_TREE.questions.find((x) => x.id === 'exam_prep')!;
    expect(parseAnswer(q, 'maybe').ok).toBe(false);
    expect(parseAnswer(q, 'yes')).toEqual({ ok: true, value: 'yes' });
  });
});

describe('tree validation', () => {
  it('accepts the default tree', () => {
    expect(validateTree(DEFAULT_TREE)).toEqual([]);
  });

  it('ids must be unique across ALL branches (answers are stored by id)', () => {
    const tree: Tree = { questions: [{ id: 'q', text: 'Q', type: 'single', options: yesNo(
      [{ id: 'dup', text: 'D1', type: 'info' }], [{ id: 'dup', text: 'D2', type: 'info' }]) }] };
    expect(validateTree(tree).join()).toMatch(/used twice/);
  });

  it('a choice question needs at least 2 answers', () => {
    const tree: Tree = { questions: [{ id: 'q', text: 'Q', type: 'single', options: [{ value: 'a', label: 'A' }] }] };
    expect(validateTree(tree).join()).toMatch(/at least 2 options/);
  });
});

describe('editing helpers', () => {
  it('findSiblings locates a deeply nested node so it can be moved or deleted', () => {
    const tree: Tree = structuredClone(DEFAULT_TREE);
    const at = findSiblings(tree, 'exam_hours')!;
    expect(at.list.map((q) => q.id)).toEqual(['exam_name', 'exam_hours']);
    at.list.splice(at.index, 1);
    expect(allQuestions(tree).some((q) => q.id === 'exam_hours')).toBe(false);
  });
});
