import { describe, expect, it } from 'vitest';
import { KnownModels } from '../../src/radar/known.js';
import { CATALOGUE_DATE, PUBLIC_MODELS } from '../../src/radar/knownModels.js';

const day = 86_400_000;
const now = CATALOGUE_DATE + 30 * day;
const known = (list: Record<string, number>) =>
  new KnownModels(Object.entries(list).map(([identifier, days]) => ({ identifier, at: now - days * day })));

describe('already public models', () => {
  it('has a catalogue of retired models that current model lists no longer show', () => {
    expect(PUBLIC_MODELS.size).toBeGreaterThan(1000);
    const k = known({});
    for (const id of ['gpt-3.5-turbo', 'gpt-3.5-turbo-instruct', 'text-embedding-3-small', 'claude-opus-4-1'])
      expect(k.reason(id, now), id).toMatch(/already public/);
    // The catalogue says nothing about times before it was made.
    expect(k.reason('gpt-3.5-turbo', CATALOGUE_DATE - 1)).toBeNull();
  });
  it('recognises aliases, dated snapshots and provider prefixes of listed models', () => {
    const k = known({ 'gpt-7-nova': 5 });
    for (const id of [
      'gpt-7-nova',
      'openai/gpt-7-nova',
      'gpt-7-nova-latest',
      'gpt-7-nova-2027-01-20',
      'gpt-7',
    ])
      expect(k.reason(id, now), id).toMatch(/public model list/);
    expect(k.reason('gpt-7-comet', now)).toBeNull();
  });
  it('knows labelled builds of a named model, but not its new tiers', () => {
    const k = known({ 'gpt-7-astra': 90, 'gemini-7-flash': 90 });
    expect(k.reason('gpt-7-astra-daybreak', now)).toMatch(/public for months/);
    for (const id of ['gpt-7-astra-mini', 'gemini-7-flash-lite']) expect(k.reason(id, now), id).toBeNull();
    expect(known({ 'gpt-7-astra': 30 }).reason('gpt-7-astra-daybreak', now)).toBeNull();
  });
  it('uses the date in an identifier', () => {
    expect(known({}).reason('gpt-4.5-preview-2025-02-27', now)).toMatch(/dated 2025-02-27/);
    expect(known({}).reason('claude-zeta-9-20270120', now)).toBeNull();
  });
  it('treats a version as old only once its successor has been out for two months', () => {
    expect(known({ 'claude-opus-7': 61 }).reason('claude-opus-6.5', now)).toMatch(
      /claude-opus-7 replaced it/,
    );
    expect(known({ 'claude-opus-7': 59 }).reason('claude-opus-6.5', now)).toBeNull();
  });
  it('does not hide new tiers, products, codenames or ambiguous versions', () => {
    const k = known({ 'claude-opus-7': 90, 'gpt-7': 90, 'grok-7.20': 90 });
    for (const id of ['claude-haiku-6.5', 'gpt-image-6', 'gpt-6.5-comet', 'grok-7.8', 'claude-onigiri-eap-2'])
      expect(k.reason(id, now), id).toBeNull();
    expect(k.reason('claude-haiku-4.9', now)).toMatch(/replaced it/); // two major versions behind
  });
});
