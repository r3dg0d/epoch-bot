import { fetchMetadata } from '../src/radar/adapters.js';
import { RADAR_SOURCES } from '../src/radar/registry.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    for (const source of RADAR_SOURCES)
      process.stdout.write(`${source.id}\t${source.kind}\t${source.lab}\t${source.ownership}\n`);
    return;
  }
  if (!args.length || args.length > 6 || args.some((id) => !RADAR_SOURCES.some((s) => s.id === id))) {
    process.stderr.write('Usage: check-radar --list | check-radar <approved-source-id> [up to six IDs]\n');
    process.exitCode = 2;
    return;
  }
  for (const id of new Set(args)) {
    const source = RADAR_SOURCES.find((s) => s.id === id)!;
    try {
      const result = await fetchMetadata(source);
      if (!result.value || !result.value.versions.length) throw new Error('no supported public releases');
      process.stdout.write(
        JSON.stringify({
          source: id,
          lab: source.lab,
          availableVersions: result.value.versions.length,
          recent: result.value.versions
            .slice(-3)
            .map(({ version, lane, publishedAt }) => ({ version, lane, publishedAt })),
          ownership: source.ownership,
        }) + '\n',
      );
    } catch {
      process.stderr.write(`${id}: metadata request or provenance validation failed\n`);
      process.exitCode = 1;
    }
  }
}

await main();
