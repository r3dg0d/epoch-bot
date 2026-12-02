import { describe, expect, it } from 'vitest';
import { isSetupAllowed } from '../../src/commands/setup.js';

describe('/setup is owner-only', () => {
  it('allows the server owner and nobody else, Founders included', () => {
    const guild = { ownerId: 'OWNER' };
    expect(isSetupAllowed(guild, 'OWNER')).toBe(true);
    expect(isSetupAllowed(guild, 'FOUNDER')).toBe(false);
  });
});
