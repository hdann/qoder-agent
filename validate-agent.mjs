// Validate embedded examples against the actual BetterSPICE editor, not JSON shape alone.
// Usage: node validate-agent.mjs [path/to/BetterSPICE-restored]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(process.argv[2] || path.join(here, '../BetterSPICE-restored'));
const { createServer } = await import(pathToFileURL(path.join(app, 'ui/node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({ root: path.join(app, 'ui'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
try {
  const text = readFileSync(path.join(here, 'qoder-agent.md'), 'utf8');
  assert.ok(text.startsWith('# BetterSPICE Qoder agent'));
  assert.ok(Buffer.byteLength(text) <= 96 * 1024);
  const { parseCopilotAction } = await vite.ssrLoadModule('/src/shell/copilotAction.ts');
  const { emptyDoc, applyOp } = await vite.ssrLoadModule('/src/editor/docops.ts');
  const { buildTopology } = await vite.ssrLoadModule('/src/engine/topology.ts');
  function circuit(action) {
    const parsed = parseCopilotAction(JSON.stringify(action));
    assert.ok(parsed);
    let doc = emptyDoc('agent fixture');
    for (const op of parsed.ops) doc = applyOp(doc, op).doc;
    const topo = buildTopology(doc);
    assert.ok(topo.hasGround);
    assert.deepEqual(topo.openPins, []);
    const net = (id, pin) => topo.pinNets[doc.parts.findIndex(p => p.id === id)][pin];
    return { doc, topo, net };
  }
  const json = [...text.matchAll(/```json\s*\n([\s\S]*?)\n```/g)].map(m => JSON.parse(m[1]));
  assert.equal(json.length, 1);
  const rc = circuit(json[0]);
  assert.equal(rc.net('V1', 1), 0);
  assert.equal(rc.net('C1', 1), 0);
  assert.equal(rc.net('V1', 0), rc.net('R1', 0));
  assert.equal(rc.net('R1', 1), rc.net('C1', 0));
  assert.notEqual(rc.net('R1', 0), rc.net('R1', 1));
  assert.notEqual(rc.net('R1', 1), 0);
  assert.equal(rc.topo.netOf.get(rc.doc.probes[0].at.join(',')), rc.net('C1', 0));

  const golden = text.split('## 5. Golden Example')[1].split('## 6.')[0];
  const points = s => [...s.matchAll(/\((-?\d+),\s*(-?\d+)\)/g)].map(m => [Number(m[1]), Number(m[2])]);
  const bjt = JSON.parse(golden.match(/Both BJTs use `([^`]+)`/)[1]);
  const ops = [];
  for (const line of golden.split('\n')) {
    const cols = line.split('|').map(x => x.trim());
    if (cols[3]?.startsWith('`[[')) {
      const pins = JSON.parse(cols[3].replaceAll('`', ''));
      const p = cols[4].startsWith('`{') ? JSON.parse(cols[4].replaceAll('`', '')) : bjt;
      ops.push({ op: 'add', part: { id: cols[1], type: cols[2], pins, p } });
    }
    if (cols[1]?.includes('→')) {
      for (const route of cols[2].split(';')) {
        const pts = points(route);
        for (let i = 1; i < pts.length; i++) ops.push({ op: 'wire', a: pts[i - 1], b: pts[i] });
      }
      if (cols[3].includes(' at ')) {
        const name = cols[3].split(' at ')[0];
        for (const at of points(cols[3])) ops.push({ op: 'label', name, at });
      }
    }
  }
  assert.equal(ops.length, 51);
  const astable = circuit({ reply: 'Golden topology validation', ops });
  const { net } = astable;
  assert.equal(net('Q1', 2), 0); assert.equal(net('Q2', 2), 0); assert.equal(net('VCC', 1), 0);
  const distinct = [net('VCC', 0), 0, net('Q1', 0), net('Q1', 1), net('Q2', 0), net('Q2', 1)];
  assert.equal(new Set(distinct).size, 6);
  assert.equal(net('CA', 0), net('Q1', 0)); assert.equal(net('CA', 1), net('Q2', 1));
  assert.equal(net('CB', 0), net('Q2', 0)); assert.equal(net('CB', 1), net('Q1', 1));
  for (const [led, resistor, q] of [['LED1', 'RC1', 'Q1'], ['LED2', 'RC2', 'Q2']]) {
    assert.equal(net(led, 0), net('VCC', 0));
    assert.equal(net(led, 1), net(resistor, 0));
    assert.equal(net(resistor, 1), net(q, 0));
  }
  console.log('PASS: header/size, panel parser, real editor apply, RC connectivity/probe, 51-op astable topology, isolated signal nets and grounded returns. No SPICE execution claimed.');
} finally { await vite.close(); }
