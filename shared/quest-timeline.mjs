const TYPE_RANK = { AQ: 0, LQ: 1, WQ: 2, EQ: 3, IQ: 4, Unknown: 5 };

function compareText(left = '', right = '') {
  return String(left).localeCompare(String(right), undefined, { numeric: true });
}

function voicedPriority(left, right) {
  // Archon quests keep their known prerequisite/series timeline. For the
  // other task types, voiced entries should be surfaced before silent ones.
  if ((TYPE_RANK[left.type] ?? TYPE_RANK.Unknown) === 0
    && (TYPE_RANK[right.type] ?? TYPE_RANK.Unknown) === 0) return 0;
  return Number(Boolean(right.hasAudio)) - Number(Boolean(left.hasAudio));
}

function taskPriority(left, right) {
  return (TYPE_RANK[left.type] ?? TYPE_RANK.Unknown) - (TYPE_RANK[right.type] ?? TYPE_RANK.Unknown)
    || voicedPriority(left, right)
    || (left.seriesOrder ?? Number.MAX_SAFE_INTEGER) - (right.seriesOrder ?? Number.MAX_SAFE_INTEGER)
    || compareText(left.seriesKey, right.seriesKey)
    || left.id - right.id;
}

function groupPriority(left, right) {
  return left.typeRank - right.typeRank
    || (left.typeRank === 0 && right.typeRank === 0
      ? compareText(left.key, right.key)
      : Number(Boolean(right.hasAudio)) - Number(Boolean(left.hasAudio)))
    || left.seriesOrder - right.seriesOrder
    || compareText(left.key, right.key)
    || left.firstId - right.firstId;
}

function topoSort(items, edges, compare) {
  const byId = new Map(items.map((item) => [item.key, item]));
  const outgoing = new Map(items.map((item) => [item.key, new Set()]));
  for (const [from, to] of edges) {
    if (from === to || !byId.has(from) || !byId.has(to) || outgoing.get(from).has(to)) continue;
    outgoing.get(from).add(to);
  }

  // Quest relationship metadata can contain cycles (for example, mutually
  // suggested quests). Collapse each strongly connected component before
  // sorting so a cycle only makes its own members ambiguous; dependencies
  // before and after that cycle remain respected.
  let nextIndex = 0;
  const indexByKey = new Map();
  const lowLinkByKey = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];
  const visit = (key) => {
    indexByKey.set(key, nextIndex);
    lowLinkByKey.set(key, nextIndex++);
    stack.push(key);
    onStack.add(key);
    for (const next of outgoing.get(key)) {
      if (!indexByKey.has(next)) {
        visit(next);
        lowLinkByKey.set(key, Math.min(lowLinkByKey.get(key), lowLinkByKey.get(next)));
      } else if (onStack.has(next)) {
        lowLinkByKey.set(key, Math.min(lowLinkByKey.get(key), indexByKey.get(next)));
      }
    }
    if (lowLinkByKey.get(key) !== indexByKey.get(key)) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      onStack.delete(member);
      component.push(byId.get(member));
    } while (member !== key);
    component.sort(compare);
    components.push(component);
  };
  for (const item of items) if (!indexByKey.has(item.key)) visit(item.key);

  const componentByKey = new Map();
  components.forEach((component, componentIndex) => {
    for (const item of component) componentByKey.set(item.key, componentIndex);
  });
  const componentOutgoing = components.map(() => new Set());
  const componentIndegree = components.map(() => 0);
  for (const [from, nextItems] of outgoing) {
    const fromComponent = componentByKey.get(from);
    for (const to of nextItems) {
      const toComponent = componentByKey.get(to);
      if (fromComponent === toComponent || componentOutgoing[fromComponent].has(toComponent)) continue;
      componentOutgoing[fromComponent].add(toComponent);
      componentIndegree[toComponent] += 1;
    }
  }
  const compareComponents = (left, right) => compare(components[left][0], components[right][0]);
  const ready = components.map((_, index) => index).filter((index) => componentIndegree[index] === 0).sort(compareComponents);
  const result = [];
  while (ready.length) {
    const componentIndex = ready.shift();
    result.push(...components[componentIndex]);
    for (const next of componentOutgoing[componentIndex]) {
      componentIndegree[next] -= 1;
      if (componentIndegree[next] === 0) {
        ready.push(next);
        ready.sort(compareComponents);
      }
    }
  }
  return result;
}

function taskEdges(tasks) {
  const ids = new Set(tasks.map((task) => task.id));
  const edges = [];
  for (const task of tasks) {
    for (const prerequisite of task.prerequisiteQuestIds ?? []) {
      if (ids.has(prerequisite)) edges.push([prerequisite, task.id]);
    }
    for (const suggested of task.suggestedNextQuestIds ?? []) {
      if (ids.has(suggested)) edges.push([task.id, suggested]);
    }
  }
  return edges;
}

function sortLegacyQuestTimeline(tasks) {
  if (tasks.length < 2) return [...tasks];
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const edges = taskEdges(tasks);
  const groupsByKey = new Map();
  for (const task of tasks) {
    const key = task.seriesKey || `quest:${task.id}`;
    const group = groupsByKey.get(key) ?? [];
    group.push(task);
    groupsByKey.set(key, group);
  }
  const groups = [...groupsByKey].map(([key, groupTasks]) => ({
    key,
    tasks: groupTasks,
    typeRank: Math.min(...groupTasks.map((task) => TYPE_RANK[task.type] ?? TYPE_RANK.Unknown)),
    seriesOrder: Math.min(...groupTasks.map((task) => task.seriesOrder ?? Number.MAX_SAFE_INTEGER)),
    hasAudio: groupTasks.some((task) => task.hasAudio),
    firstId: Math.min(...groupTasks.map((task) => task.id)),
  }));
  const groupKeyByQuestId = new Map(tasks.flatMap((task) => [[task.id, task.seriesKey || `quest:${task.id}`]]));
  const groupEdges = edges.map(([from, to]) => [groupKeyByQuestId.get(from), groupKeyByQuestId.get(to)]);
  const sortedGroups = topoSort(groups, groupEdges, groupPriority);

  return sortedGroups.flatMap((group) => {
    const ids = new Set(group.tasks.map((task) => task.id));
    const innerEdges = edges.filter(([from, to]) => ids.has(from) && ids.has(to));
    const nodes = group.tasks.map((task) => ({ ...task, key: task.id }));
    return topoSort(nodes, innerEdges, taskPriority).map((node) => tasksById.get(node.id));
  });
}

function sortVersionTaskType(tasks, typeRank) {
  if (tasks.length < 2) return [...tasks];
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const edges = taskEdges(tasks);
  const groupsByKey = new Map();
  for (const task of tasks) {
    const key = task.seriesKey || `quest:${task.id}`;
    const group = groupsByKey.get(key) ?? [];
    group.push(task);
    groupsByKey.set(key, group);
  }
  const groups = [...groupsByKey].map(([key, groupTasks]) => ({
    key,
    tasks: groupTasks,
    seriesOrder: Math.min(...groupTasks.map((task) => task.seriesOrder ?? Number.MAX_SAFE_INTEGER)),
    firstId: Math.min(...groupTasks.map((task) => task.id)),
  }));
  const groupKeyByQuestId = new Map(tasks.map((task) => [task.id, task.seriesKey || `quest:${task.id}`]));
  const groupEdges = edges.map(([from, to]) => [groupKeyByQuestId.get(from), groupKeyByQuestId.get(to)]);
  const compareGroups = (left, right) => (typeRank === TYPE_RANK.AQ
    // Chapter keys sort numerically before act metadata. This preserves the
    // pre-1.4 Prologue/Chapter sequence fixed in d5b43cdb.
    ? compareText(left.key, right.key) || left.seriesOrder - right.seriesOrder
    : left.seriesOrder - right.seriesOrder || compareText(left.key, right.key))
    || left.firstId - right.firstId;
  const sortedGroups = topoSort(groups, groupEdges, compareGroups);

  return sortedGroups.flatMap((group) => {
    const ids = new Set(group.tasks.map((task) => task.id));
    const innerEdges = edges.filter(([from, to]) => ids.has(from) && ids.has(to));
    const nodes = group.tasks.map((task) => ({ ...task, key: task.id }));
    return topoSort(nodes, innerEdges, (left, right) => (
      (left.seriesOrder ?? Number.MAX_SAFE_INTEGER) - (right.seriesOrder ?? Number.MAX_SAFE_INTEGER)
      || compareText(left.seriesKey, right.seriesKey)
      || left.id - right.id
    )).map((node) => tasksById.get(node.id));
  });
}

/** Sorts the rows shown inside one version, with the list's hard priorities. */
export function sortVersionQuestTimeline(tasks) {
  if (tasks.length < 2) return [...tasks];

  const getTypeRank = (task) => TYPE_RANK[task.type] ?? TYPE_RANK.Unknown;
  const archonTasks = tasks.filter((task) => getTypeRank(task) === TYPE_RANK.AQ);
  const archonAudioStates = new Set(archonTasks.map((task) => Boolean(task.hasAudio)));
  if (archonAudioStates.size > 1) {
    const version = tasks.find((task) => task.version)?.version ?? '未知版本';
    throw new Error(`版本 ${version} 的主线任务配音状态不一致，无法同时保证配音优先和主线剧情顺序。`);
  }
  if (archonAudioStates.has(false) && tasks.some((task) => getTypeRank(task) !== TYPE_RANK.AQ && task.hasAudio)) {
    const version = tasks.find((task) => task.version)?.version ?? '未知版本';
    throw new Error(`版本 ${version} 存在无配音主线和有配音支线，无法同时满足配音优先与主线置顶。`);
  }

  const ordered = [];
  for (const hasAudio of [true, false]) {
    for (let typeRank = TYPE_RANK.AQ; typeRank <= TYPE_RANK.Unknown; typeRank += 1) {
      const bucket = tasks.filter((task) => Boolean(task.hasAudio) === hasAudio && getTypeRank(task) === typeRank);
      ordered.push(...sortVersionTaskType(bucket, typeRank));
    }
  }

  let sawSilent = false;
  let sawNonArchon = false;
  for (const task of ordered) {
    if (!task.hasAudio) sawSilent = true;
    else if (sawSilent) throw new Error('本地任务排序异常：有配音任务出现在无配音任务之后。');
    if (getTypeRank(task) !== TYPE_RANK.AQ) sawNonArchon = true;
    else if (sawNonArchon) throw new Error('本地任务排序异常：主线任务出现在其他任务之后。');
  }
  return ordered;
}

/** Returns independently ordered version blocks while retaining each version key. */
export function sortQuestCatalogVersions(catalog) {
  const byVersion = new Map();
  for (const quest of catalog) {
    const group = byVersion.get(quest.version) ?? [];
    group.push(quest);
    byVersion.set(quest.version, group);
  }
  return [...byVersion.entries()]
    .sort(([left], [right]) => right.localeCompare(left, undefined, { numeric: true }))
    .map(([version, quests]) => [version, sortVersionQuestTimeline(quests)]);
}

export function sortQuestCatalogTimeline(catalog) {
  const byVersion = new Map();
  for (const quest of catalog) {
    const quests = byVersion.get(quest.version) ?? [];
    quests.push(quest);
    byVersion.set(quest.version, quests);
  }
  const baseline = [...byVersion.entries()]
    .sort(([left], [right]) => right.localeCompare(left, undefined, { numeric: true }))
    .flatMap(([, quests]) => sortLegacyQuestTimeline(quests));

  // Keep the existing newest-version catalog order as the tie-breaker, while
  // sorting each complete Series and honoring quest links that cross versions.
  const groupsByKey = new Map();
  const groupKeyByQuestId = new Map();
  const baselineIndex = new Map(baseline.map((quest, index) => [quest.id, index]));
  for (const quest of baseline) {
    const key = quest.seriesKey || `quest:${quest.id}`;
    groupKeyByQuestId.set(quest.id, key);
    const tasks = groupsByKey.get(key) ?? [];
    tasks.push(quest);
    groupsByKey.set(key, tasks);
  }
  const groups = [...groupsByKey].map(([key, tasks]) => ({
    key,
    tasks,
    firstOrder: Math.min(...tasks.map((quest) => baselineIndex.get(quest.id))),
    typeRank: Math.min(...tasks.map((task) => TYPE_RANK[task.type] ?? TYPE_RANK.Unknown)),
    seriesOrder: Math.min(...tasks.map((task) => task.seriesOrder ?? Number.MAX_SAFE_INTEGER)),
    hasAudio: tasks.some((task) => task.hasAudio),
    firstId: Math.min(...tasks.map((task) => task.id)),
  }));
  const groupEdges = taskEdges(baseline).map(([from, to]) => [groupKeyByQuestId.get(from), groupKeyByQuestId.get(to)]);
  const sortedGroups = topoSort(groups, groupEdges, (left, right) => left.firstOrder - right.firstOrder || groupPriority(left, right));
  // This global series pass is for cross-version searches. Version screens
  // use the separately stored per-version order and must not inherit it.
  return sortedGroups.flatMap((group) => sortLegacyQuestTimeline(group.tasks));
}
