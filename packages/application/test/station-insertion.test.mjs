import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCompletion } from '../completion.mjs';
import { mapRecordFacts } from '../topology-mapping.mjs';

const before = '2026-12-29', opening = '2026-12-30', after = '2026-12-31';
const start = '2010-01-01';

function networkWithInsertion() {
  const stations = ['P', 'A', 'X', 'B', 'Q'].map(id => ({ id, cityId: 'city' }));
  const section = (id, fromStationId, toStationId, lengthMetres, from = start, until = null) =>
    ({ id, fromStationId, toStationId, lineId: 'line', lengthMetres, from, until });
  const sections = [
    section('PA', 'P', 'A', 500), section('AB', 'A', 'B', 9746, start, opening),
    section('AX', 'A', 'X', 6270, opening), section('XB', 'X', 'B', 3476, opening),
    section('BQ', 'B', 'Q', 700),
  ];
  return {
    snapshotId: 'current', knowledgeThrough: after, sourceKind: 'simulated',
    cities: [{ id: 'city' }], stations, names: [], sections,
    lines: [{ id: 'line', from: start, until: null, isLoop: false }],
    services: [{ id: 'service', from: start, until: null }],
    memberships: sections.map(({ id, from, until }, sequence) =>
      ({ serviceId: 'service', sectionId: id, sequence, from, until })),
    passengerPeriods: stations.map(({ id }) =>
      ({ stationId: id, kind: 'passenger', from: id === 'X' ? opening : start, until: null })),
    policies: { closures: [], suspensions: [], noMileageSections: [] },
    events: [{ id: 'insert', kind: 'station-insertion', effectiveOn: opening,
      stationIds: ['A', 'X', 'B'], abolishedSectionIds: [] }],
    // 映射表没有行车顺序，故意先列后半段。
    mappings: ['XB', 'AX'].map(newSectionId => ({ eventId: 'insert', oldSectionId: 'AB', newSectionId })),
  };
}

function ride(overrides = {}) {
  return { id: 'old', occurredOn: before, networkSnapshotId: 'previous',
    fromStationId: 'A', toStationId: 'B', sectionIds: ['AB'], serviceLineIds: ['service'], ...overrides };
}

function completion(network, onDate, advanced, basic = []) {
  const { mappedFacts, pending } = mapRecordFacts({
    facts: { basic, advanced }, network, onDate, reviewed: { snapshots: ['previous'] },
  });
  return deriveCompletion(network, onDate, mappedFacts, pending);
}

test('增站当天原路完乘覆盖新两段，保留原日期、里程和实际乘降站', () => {
  const old = ride();
  const result = completion(networkWithInsertion(), opening, [old]);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.contributions, [{ recordId: 'old', sectionIds: ['AX', 'XB'] }]);
  assert.deepEqual(result.overall, ['AX', 'XB'].map(sectionId => ({ sectionId, firstCompletedOn: before })));
  assert.equal(result.statistics.normal.completed.lengthMetres, 9746);
  assert.deepEqual(result.stations, ['A', 'B'].map(stationId => ({ stationId, firstCompletedOn: before })));
  assert.deepEqual(old, ride());
});

test('查增站前一天仍是旧段，次日两层按原最早日期取并集，重叠补录不增加乘降', () => {
  const network = networkWithInsertion();
  const early = '2020-05-10';
  const basic = [
    ride({ id: 'basic-old', occurredOn: early, physicalLineId: 'line', serviceLineIds: [] }),
    ride({ id: 'basic-new', networkSnapshotId: 'current', occurredOn: opening,
      physicalLineId: 'line', serviceLineIds: [], toStationId: 'X', sectionIds: ['AX'] }),
  ];
  const historical = completion(network, before, [ride()], basic);
  assert.deepEqual(historical.overall, [{ sectionId: 'AB', firstCompletedOn: early }]);
  assert.deepEqual(historical.contributions, [{ recordId: 'old', sectionIds: ['AB'] }]);
  assert.equal(historical.statistics.normal.completed.lengthMetres, 9746);
  const current = completion(network, after, [ride()], basic);
  assert.deepEqual(current.pending, []);
  assert.deepEqual(current.basic, ['AX', 'XB'].map(sectionId => ({ sectionId, firstCompletedOn: early })));
  assert.deepEqual(current.overall, current.basic);
  assert.deepEqual(current.advanced, ['AX', 'XB'].map(sectionId => ({ sectionId, firstCompletedOn: before })));
  assert.deepEqual(current.stations, historical.stations);
  assert.equal(current.statistics.normal.completed.lengthMetres, 9746);
});

test('未来增站缺一条映射时，旧段有效期内仍按原路统计双向行程和补录', () => {
  const network = networkWithInsertion();
  network.mappings.pop();
  const reverse = ride({ id: 'back', fromStationId: 'Q', toStationId: 'P', sectionIds: ['BQ', 'AB', 'PA'] });
  const basic = ride({ id: 'basic', physicalLineId: 'line', serviceLineIds: [] });
  const result = completion(network, before, [ride(), reverse], [basic]);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.contributions, [
    { recordId: 'old', sectionIds: ['AB'] },
    { recordId: 'back', sectionIds: ['BQ', 'AB', 'PA'] },
  ]);
  assert.deepEqual(result.basic, [{ sectionId: 'AB', firstCompletedOn: before }]);
  assert.equal(result.statistics.normal.completed.lengthMetres, 10946);
});

test('未来子段的归属冲突不能把仍有效的旧段当作合并组成员', () => {
  const network = networkWithInsertion();
  network.mappings.pop();
  network.events.push({ id: 'other', kind: 'reassign', effectiveOn: opening, stationIds: [] });
  network.mappings.push({ eventId: 'other', oldSectionId: 'BQ', newSectionId: 'XB' });
  const result = completion(network, before, [ride()]);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.overall, [{ sectionId: 'AB', firstCompletedOn: before }]);
  assertIsolatedPending(network, '生效后不能采信有冲突的子段');
});

test('双向跨段行程在经过原段时依行车方向展开，不改两端或后续记录', () => {
  const forward = ride({ id: 'out', fromStationId: 'P', toStationId: 'Q', sectionIds: ['PA', 'AB', 'BQ'] });
  const reverse = ride({ id: 'back', fromStationId: 'Q', toStationId: 'P', sectionIds: ['BQ', 'AB', 'PA'] });
  const fromX = ride({ id: 'new', networkSnapshotId: 'current', occurredOn: opening,
    fromStationId: 'X', sectionIds: ['XB'] });
  const result = completion(networkWithInsertion(), after, [reverse, forward, fromX]);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.contributions, [
    { recordId: 'back', sectionIds: ['BQ', 'XB', 'AX', 'PA'] },
    { recordId: 'out', sectionIds: ['PA', 'AX', 'XB', 'BQ'] },
    { recordId: 'new', sectionIds: ['XB'] },
  ]);
  assert.deepEqual(result.stations.find(row => row.stationId === 'X'), { stationId: 'X', firstCompletedOn: opening });
  assert.equal(result.statistics.normal.completed.lengthMetres, 10946);
  assert.equal(result.statistics.normal.completed.sectionCount, 4);
  assert.ok(result.overall.every(row => row.firstCompletedOn === before));
  assert.deepEqual(reverse.sectionIds, ['BQ', 'AB', 'PA']);
});

test('只展开原乘车日确实可走的旧段，不能用新段或统计日补救无效乘车', () => {
  const network = networkWithInsertion();
  network.memberships.find(row => row.sectionId === 'AB').from = '2011-01-01';
  const result = completion(network, after, [
    ride({ id: 'expired', occurredOn: opening }),
    ride({ id: 'not-served', occurredOn: start }),
    ride({ id: 'too-early', sectionIds: ['AX', 'XB'] }),
    ride({ id: 'unknown', networkSnapshotId: 'unreviewed' }),
    ride({ id: 'valid', fromStationId: 'B', toStationId: 'A' }),
  ], [ride({ id: 'expired-basic', occurredOn: after, physicalLineId: 'line', serviceLineIds: [] })]);
  assert.deepEqual(result.pending, [
    { recordId: 'expired-basic', layer: 'basic', reason: 'path-mapping-required' },
    { recordId: 'expired', layer: 'advanced', reason: 'path-mapping-required' },
    { recordId: 'not-served', layer: 'advanced', reason: 'path-mapping-required' },
    { recordId: 'too-early', layer: 'advanced', reason: 'path-mapping-required' },
    { recordId: 'unknown', layer: 'advanced', reason: 'snapshot-mapping-required' },
  ]);
  assert.deepEqual(result.contributions, [{ recordId: 'valid', sectionIds: ['XB', 'AX'] }]);
  assert.deepEqual(result.basic, []);
  assert.deepEqual(result.overall, ['AX', 'XB'].map(sectionId => ({ sectionId, firstCompletedOn: before })));
});

function assertIsolatedPending(network, label) {
  const crossing = ride({ fromStationId: 'P', toStationId: 'Q', sectionIds: ['PA', 'AB', 'BQ'] });
  const other = ride({ id: 'unrelated', fromStationId: 'P', toStationId: 'A', sectionIds: ['PA'] });
  const result = completion(network, after, [crossing, other]);
  assert.deepEqual(result.pending, [{ recordId: 'old', layer: 'advanced', reason: 'topology-mapping-required' }], label);
  assert.deepEqual(result.contributions, [{ recordId: 'unrelated', sectionIds: ['PA'] }], label);
  assert.deepEqual(result.overall, [{ sectionId: 'PA', firstCompletedOn: before }], label);
  assert.deepEqual(result.stations.map(row => row.stationId), ['P', 'A'], label);
  assert.deepEqual(crossing.sectionIds, ['PA', 'AB', 'BQ'], label);
}

function checkInvalidInsertions(cases) {
  for (const [label, change] of cases) {
    const network = networkWithInsertion();
    change(network);
    assertIsolatedPending(network, label);
  }
}

test('两个增站声明指向同一旧段时不选其一，对照无声明时不猜测新段', () => {
  const network = networkWithInsertion();
  network.events.push({ ...network.events[0], id: 'conflict' });
  assertIsolatedPending(network, '两个增站事件指向同一旧段');
  const historical = completion(network, before, [ride()]);
  assert.deepEqual(historical.overall, [{ sectionId: 'AB', firstCompletedOn: before }]);
  network.events = [];
  network.mappings = [];
  assertIsolatedPending(network, '没有增站声明不能从相邻区间推断');
});

test('已指明旧段的增站不影响同日共用端点的平行线一对一替换和合并', () => {
  const network = networkWithInsertion();
  const [pa, ab, , , bq] = network.sections;
  network.lines.push({ ...network.lines[0], id: 'parallel' });
  network.services.push({ ...network.services[0], id: 'express' });
  const parallel = [
    ...[pa, ab, bq].map(row => ({ ...row, id: `other-${row.id}`, until: opening })),
    { ...pa, id: 'new-PA', from: opening },
    { ...bq, id: 'new-AQ', fromStationId: 'A', from: opening, lengthMetres: 10446 },
  ];
  for (const [sequence, section] of parallel.entries()) {
    network.sections.push({ ...section, lineId: 'parallel' });
    network.memberships.push({ serviceId: 'express', sectionId: section.id, sequence,
      from: section.from, until: section.until });
  }
  network.events.push({ id: 'other', kind: 'reassign', effectiveOn: opening, stationIds: ['P', 'A', 'B', 'Q'] });
  network.mappings.push(
    { eventId: 'other', oldSectionId: 'other-PA', newSectionId: 'new-PA' },
    { eventId: 'other', oldSectionId: 'other-AB', newSectionId: 'new-AQ' },
    { eventId: 'other', oldSectionId: 'other-BQ', newSectionId: 'new-AQ' },
  );
  const other = ride({ id: 'parallel', fromStationId: 'P', toStationId: 'Q', serviceLineIds: ['express'],
    sectionIds: ['other-PA', 'other-AB', 'other-BQ'] });
  const result = completion(network, opening, [ride(), other]);
  assert.deepEqual(result.pending, []);
  assert.deepEqual(result.contributions, [
    { recordId: 'old', sectionIds: ['AX', 'XB'] },
    { recordId: 'parallel', sectionIds: ['new-PA', 'new-AQ'] },
  ]);
  assert.deepEqual(result.overall.filter(row => ['AX', 'XB'].includes(row.sectionId)).map(row => row.sectionId), ['AX', 'XB']);
});

test('一拆二只认同一条明确的增站事件，缺件或混用事件时整条待处理', () => {
  checkInvalidInsertions([
    ['两段关联不同事件', n => { n.mappings[1].eventId = 'unrelated'; }],
    ['事件不存在', n => { n.events = []; }],
    ['改线不是原路增站', n => { n.events[0].kind = 'reroute'; }],
    ['事件身份重复', n => { n.events.push({ ...n.events[0] }); }],
    ['事件声明废弃', n => { n.events[0].abolishedSectionIds = ['AB']; }],
    ['只剩一个目标', n => { n.mappings.pop(); }],
    ['映射行重复', n => { n.mappings.push({ ...n.mappings[0] }); }],
    ['缺少目标区间', n => { n.mappings[1].newSectionId = 'unknown'; }],
    ['同一事件还归属另一旧段', n => {
      n.mappings.push({ eventId: 'insert', oldSectionId: 'BQ', newSectionId: 'PA' });
    }],
  ]);
});

test('残缺的增站不能因丢失事件引用或重复同一子段退化为一对一', () => {
  checkInvalidInsertions([
    ['只剩无事件的一段', n => { n.mappings.pop(); n.events = []; }],
    ['两条来自不同事件却指向同一段', n => {
      n.events.push({ id: 'reassigned', kind: 'reassign' });
      n.mappings[0] = { ...n.mappings[1], eventId: 'reassigned' };
    }],
  ]);
});

test('旧段到期后仅剩的映射误挂其他事件，即使新段同起终点也要整条待处理', () => {
  for (const target of ['XB', 'AX', 'AB-new']) {
    const network = networkWithInsertion();
    network.sections.push({ ...network.sections[1], id: 'AB-new', from: opening, until: null });
    network.events.push({ id: 'other', kind: 'reassign', effectiveOn: opening, stationIds: [] });
    network.mappings = [{ eventId: 'other', oldSectionId: 'AB', newSectionId: target }];
    assertIsolatedPending(network, target);
    // 两条映射的事件互串，增站事件名下仍有行，但它引用的旧段不在事件范围内。
    network.mappings.push({ eventId: 'insert', oldSectionId: 'BQ', newSectionId: 'PA' });
    const result = completion(network, opening, [ride()]);
    assert.deepEqual(result.pending, [{ recordId: 'old', layer: 'advanced', reason: 'topology-mapping-required' }], target);
    assert.deepEqual(result.overall, [], target);
  }
});

test('增站站序颠倒且唯一映射误挂时，反向跨段行程和补录均不贡献部分完乘', () => {
  const network = networkWithInsertion();
  network.events[0].stationIds.reverse();
  network.events.push({ id: 'other', kind: 'reassign', effectiveOn: opening, stationIds: [] });
  network.mappings = [{ eventId: 'other', oldSectionId: 'AB', newSectionId: 'AX' }];
  const back = ride({ fromStationId: 'Q', toStationId: 'P', sectionIds: ['BQ', 'AB', 'PA'] });
  const basic = { ...back, id: 'basic', physicalLineId: 'line', serviceLineIds: [] };
  const result = completion(network, opening, [back], [basic]);
  assert.deepEqual(result.pending, [
    { recordId: 'basic', layer: 'basic', reason: 'topology-mapping-required' },
    { recordId: 'old', layer: 'advanced', reason: 'topology-mapping-required' },
  ]);
  assert.deepEqual(result.overall, []);
  assert.deepEqual(result.stations, []);
  assert.deepEqual(result.contributions, []);
});

test('增站目标不能再被另一旧段认领或继续转出，即使一条长行程覆盖了冲突双方', () => {
  for (const [source, target] of [['BQ', 'AX'], ['BQ', 'XB'], ['AX', 'BQ'], ['XB', 'BQ']]) {
    const network = networkWithInsertion();
    network.events.push({ id: 'other', kind: 'reassign', effectiveOn: opening, stationIds: [], abolishedSectionIds: [] });
    network.mappings.push({ eventId: 'other', oldSectionId: source, newSectionId: target });
    assertIsolatedPending(network, [source, target].join(' → '));
  }
});

test('仅当两段均为正整数米且精确合回旧段时继承完乘', () => {
  for (const [old, first, second] of [
    [9746, 6270, 3475], [null, 6270, 3476], [9746, null, 9746], [9746, 9746, 0],
    [9746, -1, 9747], [9746, 6270.5, 3475.5],
  ]) {
    const network = networkWithInsertion();
    network.sections[1].lengthMetres = old;
    network.sections[2].lengthMetres = first;
    network.sections[3].lengthMetres = second;
    assertIsolatedPending(network, JSON.stringify([old, first, second]));
  }
});

test('增站须在同一物理线上按事件站序无缝连接原端点，不能按相邻或同名猜测', () => {
  checkInvalidInsertions([
    ['前段改线', n => { n.sections[2].lineId = 'another'; }],
    ['后段改线', n => { n.sections[3].lineId = 'another'; }],
    ['缺中间站身份', n => { n.stations = n.stations.filter(row => row.id !== 'X'); }],
    ['两段未相接', n => { n.sections[3].fromStationId = 'P'; }],
    ['子段存向颠倒', n => { Object.assign(n.sections[2], { fromStationId: 'X', toStationId: 'A' }); }],
    ['事件端点顺序错', n => { n.events[0].stationIds.reverse(); }],
    ['范围缺失', n => { n.events[0].stationIds = []; }],
    ['拆分跑出原段', n => { n.events[0].stationIds[0] = 'P'; n.sections[2].fromStationId = 'P'; }],
    ['三站须互异', n => {
      n.events[0].stationIds[1] = 'A';
      n.sections[2].toStationId = n.sections[3].fromStationId = 'A';
    }],
  ]);
});

test('旧段到期后即使映射全缺也不能静默按原身份完乘', () => {
  const network = networkWithInsertion();
  network.mappings = [];
  assertIsolatedPending(network, '增站映射全缺');
  network.events = [];
  assertIsolatedPending(network, '事件与映射均缺失');
  const historical = completion(network, before, [ride()]);
  assert.deepEqual(historical.overall, [{ sectionId: 'AB', firstCompletedOn: before }]);
});

test('旧段右开截止日、两段起日与事件生效日一致，统计日必须仍有完整新段', () => {
  checkInvalidInsertions([
    ['生效日偏晚', n => { n.events[0].effectiveOn = after; }],
    ['未来事件意外提前启用子段', n => { n.events[0].effectiveOn = n.sections[1].until = '2027-01-01'; }],
    ['生效日缺失', n => { delete n.events[0].effectiveOn; }],
    ['旧段未截止', n => { n.sections[1].until = null; }],
    ['新旧重叠', n => { n.sections[1].until = after; }],
    ['前段迟开', n => { n.sections[2].from = after; }],
    ['后段迟开', n => { n.sections[3].from = after; }],
    ['新段已过期', n => { n.sections[3].until = after; }],
    ['物理线已过期', n => { n.lines[0].until = after; }],
  ]);
});
