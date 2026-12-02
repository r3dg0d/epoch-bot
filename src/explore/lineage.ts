import type { Catalog } from './catalog.js';
import { TREES } from './lineage/trees.js';
import { COLLECTIONS, type CollectionKey, type Edge, type EdgeKind, type Tree } from './lineage/types.js';
import { palette, type Page } from './page.js';

export const LINEAGE_HOME = 'l1';
const START_HERE = 'gps';

const byKey = new Map(TREES.map((t) => [t.key, t]));
const collectionKeys = Object.keys(COLLECTIONS) as CollectionKey[];
const collectionPage = (key: CollectionKey) => `l1c-${key}`;
export const treePage = (key: string) => `${LINEAGE_HOME}-${key}`;
const nodePage = (tree: string, node: string) => `${treePage(tree)}_${node}`;
const inCollection = (key: CollectionKey) => TREES.filter((t) => t.collection === key);

export const KIND: Record<EdgeKind, string> = {
  dependency: 'Documented dependency',
  influence: 'Influence',
  parallel: 'Parallel development',
};

/** Resolve an edge to its tree, milestone and page ID. */
export function resolveEdge(tree: Tree, edge: Edge) {
  const [treeKey, nodeKey] = edge.to.includes('_') ? edge.to.split('_') : [tree.key, edge.to];
  const target = byKey.get(treeKey!);
  const node = target?.nodes[nodeKey!];
  return target && node ? { tree: target, node, page: nodePage(target.key, nodeKey!) } : undefined;
}

export const lineageCatalog: Catalog = {
  name: 'Technology Family Trees',
  home: LINEAGE_HOME,
  surprise: `${LINEAGE_HOME}-rnd`,
  resume: `${LINEAGE_HOME}-cont`,
  startHere: treePage(START_HERE),
  groups: collectionKeys.map((k) => ({ key: k, ...COLLECTIONS[k], page: collectionPage(k) })),
  entries: TREES.map((t) => ({
    key: t.key,
    title: t.name,
    group: t.collection,
    blurb: t.question,
    page: treePage(t.key),
  })),
};

const base = { series: 'Technology Family Trees', color: palette.lineage };

function overview(tree: Tree): Page {
  const branches = Object.entries(tree.nodes).filter(([, n]) => n.branch);
  const crossLinks = [
    ...new Map(
      Object.values(tree.nodes)
        .flatMap((n) => n.edges)
        .map((e) => resolveEdge(tree, e))
        .filter((r) => r && r.tree.key !== tree.key)
        .map((r) => [r!.tree.key, r!.tree] as const),
    ).values(),
  ];
  return {
    ...base,
    series: `Technology Family Trees · ${COLLECTIONS[tree.collection].title}`,
    title: tree.name,
    description: `**${tree.question}**\n${tree.summary}`,
    fields: [
      {
        name: 'Main line',
        value: tree.trunk.map((k) => `**${tree.nodes[k]!.date}** · ${tree.nodes[k]!.title}`).join('\n↓\n'),
      },
      {
        name: 'Branches worth opening',
        value: branches.map(([, n]) => `**${n.title}** · ${n.branch} · ${n.date}`).join('\n'),
      },
      ...(crossLinks.length
        ? [{ name: 'Connected trees', value: crossLinks.map((t) => t.name).join(' · ') }]
        : []),
    ],
    footer: 'Connections are labelled: documented dependency, influence or parallel development.',
    actions: [
      { label: 'Start at the root', target: nodePage(tree.key, tree.trunk[0]!), tone: 'primary' },
      { label: 'Collection', target: collectionPage(tree.collection) },
      { label: 'All trees', target: LINEAGE_HOME },
    ],
    menu: {
      placeholder: 'Open any milestone',
      options: [...tree.trunk.map((k) => [k, tree.nodes[k]!] as const), ...branches].map(([k, n]) => ({
        label: `${n.date} · ${n.title}`,
        description: n.branch ? `Branch · ${n.branch}` : 'Main line',
        target: nodePage(tree.key, k),
      })),
    },
  };
}

function milestone(tree: Tree, key: string): Page {
  const node = tree.nodes[key]!;
  const index = tree.trunk.indexOf(key);
  const next = index >= 0 ? tree.trunk[index + 1] : undefined;
  // Unresolvable edges are skipped here and reported by the catalog validation tests.
  const edges = node.edges.flatMap((e) => {
    const to = resolveEdge(tree, e);
    return to ? [{ edge: e, to }] : [];
  });
  return {
    ...base,
    series: `${tree.name} · ${node.branch ? `branch: ${node.branch}` : `main line ${index + 1}/${tree.trunk.length}`}`,
    title: node.title,
    description: `**${node.date}**\n${node.account}`,
    fields: [
      { name: 'What it inherited', value: node.inherited },
      { name: 'What it made possible', value: node.enabled },
      {
        name: 'Connections',
        value: edges
          .map(
            ({ edge, to }) =>
              `**${edge.label}** · ${KIND[edge.kind].toLowerCase()}${to.tree.key === tree.key ? '' : ` · in ${to.tree.name}`}`,
          )
          .join('\n'),
      },
      { name: 'Sources', value: node.links.join('\n') },
    ],
    actions: [
      ...(next
        ? [
            {
              label: `Next: ${tree.nodes[next]!.title}`,
              target: nodePage(tree.key, next),
              tone: 'primary' as const,
            },
          ]
        : []),
      ...edges
        .filter(({ to }) => to.page !== (next ? nodePage(tree.key, next) : ''))
        .map(({ edge, to }) => ({ label: edge.label, target: to.page })),
      { label: 'Back to the tree', target: treePage(tree.key) },
    ],
  };
}

export function lineagePage(id: string): Page | undefined {
  if (id === LINEAGE_HOME)
    return {
      ...base,
      title: 'Follow an invention backwards',
      description: `Each tree asks how a technology became useful. Follow the main line, then open branches for rival ideas, parallel inventions and false starts.\n\n**${TREES.length} trees** in six collections. New here? GPS shows how atomic clocks, orbits and radio timing came together.`,
      fields: collectionKeys.map((k) => ({
        name: `${COLLECTIONS[k].title} · ${inCollection(k).length}`,
        value: inCollection(k)
          .map((t) => t.name)
          .join(' · '),
      })),
      actions: [
        { label: 'Start here: GPS', target: treePage(START_HERE), tone: 'primary' },
        { label: 'Surprise me', target: lineageCatalog.surprise },
        { label: 'Continue where you left off', target: lineageCatalog.resume },
      ],
      menu: {
        placeholder: 'Browse a collection',
        options: collectionKeys.map((k) => ({
          label: `${COLLECTIONS[k].title} · ${inCollection(k).length} trees`,
          description: COLLECTIONS[k].blurb,
          target: collectionPage(k),
        })),
      },
    };
  const collection = collectionKeys.find((k) => collectionPage(k) === id);
  if (collection) {
    const list = inCollection(collection);
    return {
      ...base,
      title: COLLECTIONS[collection].title,
      description: `${COLLECTIONS[collection].blurb}\n\n${list.map((t) => `**${t.name}**\n${t.question}`).join('\n\n')}`,
      actions: [
        { label: 'All collections', target: LINEAGE_HOME },
        { label: 'Surprise me', target: lineageCatalog.surprise },
      ],
      menu: {
        placeholder: 'Open a family tree',
        options: list.map((t) => ({ label: t.name, description: t.question, target: treePage(t.key) })),
      },
    };
  }
  const match = /^l1-([a-z0-9-]+)(?:_([a-z0-9]+))?$/.exec(id);
  const tree = match ? byKey.get(match[1]!) : undefined;
  if (!match || !tree) return;
  if (!match[2]) return overview(tree);
  return Object.hasOwn(tree.nodes, match[2]) ? milestone(tree, match[2]) : undefined;
}
