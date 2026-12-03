import { describe, expect, it } from 'vitest';
import {
  correctSlot,
  decideSubmission,
  displayAnswers,
  getSubmission,
  nextApproved,
  parseDraft,
  saveSubmission,
  submissionIdFromPage,
  submissionPage,
  submissionPrompt,
  submissionReveal,
  submissionsToday,
} from '../../src/explore/submissions.js';
import { testEnv } from '../helpers/env.js';

const fields = {
  headline: 'Coffee drinkers live longer, study finds',
  url: 'https://example.org/coffee',
  clues: '1. Observational study of 400,000 adults\n- Coffee drinkers smoked less\n• No assignment of coffee',
  answers: 'The data cannot show coffee causes longer life\nCoffee makes you live longer\nCoffee is harmful',
  why: 'Nobody was assigned coffee, and drinkers differed in other habits that affect lifespan.',
};

describe('member case submissions', () => {
  it('validates the modal and strips list markers', () => {
    const d = parseDraft('cause', fields);
    expect(typeof d).toBe('object');
    if (typeof d === 'string') return;
    expect(d.clues).toEqual([
      'Observational study of 400,000 adults',
      'Coffee drinkers smoked less',
      'No assignment of coffee',
    ]);
    expect(d.answers[0]).toBe('The data cannot show coffee causes longer life');
    expect(parseDraft('nope', fields)).toContain('skill');
    expect(parseDraft('cause', { ...fields, url: 'http://example.org' })).toContain('https');
    expect(parseDraft('cause', { ...fields, url: 'not a link' })).toContain('https');
    expect(parseDraft('cause', { ...fields, clues: 'only one' })).toContain('2 to 5');
    expect(parseDraft('cause', { ...fields, answers: 'a\nb' })).toContain('exactly three');
    expect(parseDraft('cause', { ...fields, answers: 'a\na\nb' })).toContain('must differ');
    expect(parseDraft('cause', { ...fields, why: 'short' })).toContain('20 characters');
  });

  it('shuffles the best answer into a stable slot and reveals it', () => {
    for (const id of [1, 2, 3, 4]) {
      const shown = displayAnswers({ id, answers: ['best', 'x', 'y'] });
      expect(shown[correctSlot(id)]).toBe('best');
      expect([...shown].sort()).toEqual(['best', 'x', 'y']);
    }
    expect(new Set([1, 2, 3].map(correctSlot)).size).toBe(3);
  });

  it('stores, approves and queues cases for the weekly rotation', () => {
    const env = testEnv();
    const d = parseDraft('cause', fields);
    if (typeof d === 'string') throw new Error(d);
    const a = saveSubmission(env.db, 'G', 'U', d, 100);
    const b = saveSubmission(env.db, 'G', 'U', d, 200);
    expect(submissionsToday(env.db, 'G', 'U', 300)).toBe(2);
    expect(nextApproved(env.db, 'G')).toBeUndefined();
    expect(decideSubmission(env.db, 'G', b, true, 'CUR', 400)).toBe(true);
    expect(decideSubmission(env.db, 'G', b, false, 'CUR', 401)).toBe(false); // already decided
    decideSubmission(env.db, 'G', a, true, 'CUR', 500);
    expect(nextApproved(env.db, 'G')?.id).toBe(b);
    const s = getSubmission(env.db, 'G', b)!;
    expect(submissionIdFromPage(submissionPage(b))).toBe(b);
    expect(submissionIdFromPage('e1-x')).toBeNull();
    const prompt = submissionPrompt(s).data.description!;
    expect(prompt).toContain('Case by <@U>');
    expect(prompt).not.toContain(fields.why);
    expect(submissionReveal(s).data.description).toContain(fields.why);
  });
});
