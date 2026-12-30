import type {
  FilterCombinator,
  FilterGroupNode,
  FilterNode,
  FilterQuery,
  FilterRule,
} from "@/components/reui/filters/filters-types"

export function isFilterRule<V>(node: FilterNode<V>): node is FilterRule<V> {
  return node.type === "rule"
}

export function isFilterGroup<V>(
  node: FilterNode<V>
): node is FilterGroupNode<V> {
  return node.type === "group"
}

/**
 * A rule. `id` is passed in, never generated here: a non-deterministic value in
 * a pure function broke hydration. Callers use `createFilterIdFactory`.
 */
export function createFilterRule<V = unknown>(input: {
  id: string
  path: string[]
  operator: string
  value?: V
  negated?: boolean
}): FilterRule<V> {
  const rule: FilterRule<V> = {
    id: input.id,
    type: "rule",
    path: input.path,
    operator: input.operator,
    value: input.value,
  }
  if (input.negated) rule.negated = true
  return rule
}

/** An empty query. The root is always a group, never a bare array. */
export function createFilterQuery<V = unknown>(
  rules: FilterNode<V>[] = [],
  combinator: FilterCombinator = "and",
  id = "root"
): FilterQuery<V> {
  return { id, type: "group", combinator, rules }
}

/** Every rule in the tree, depth first. Groups are flattened away. */
export function flattenFilterRules<V>(query: FilterQuery<V>): FilterRule<V>[] {
  const out: FilterRule<V>[] = []
  const walk = (node: FilterNode<V>) => {
    if (isFilterRule(node)) {
      out.push(node)
      return
    }
    for (const child of node.rules) walk(child)
  }
  walk(query)
  return out
}

/**
 * One rule, flattened for a predicate. `values` is always an array even though
 * `FilterRule.value` is singular, so no caller re-derives arity.
 */
export interface FilterCondition {
  /** Full field path, `["name", "first"]`. */
  path: string[]
  /** First path segment, for the common flat-schema case. */
  field: string
  operator: string
  /** `[]` for an operator that takes no value. */
  values: unknown[]
  negated: boolean
}

/**
 * Whether a rule says anything yet. A rule exists as soon as an attribute is
 * picked, so `operator: ""` is a real state: `flattenFilterConditions` leaves
 * it out and `countFilterRules` still counts it.
 */
export function isFilterRuleComplete<V>(rule: FilterRule<V>): boolean {
  return rule.operator !== ""
}

/**
 * Flattens a query to conditions. Lossy: safe only when the query is flat or
 * every group shares the root's combinator. Read `query.combinator` and walk
 * the tree yourself for anything else. Incomplete rules are left out.
 */
export function flattenFilterConditions<V>(
  query: FilterQuery<V>
): FilterCondition[] {
  return flattenFilterRules(query)
    .filter(isFilterRuleComplete)
    .map((rule) => ({
      path: rule.path,
      field: rule.path[0],
      operator: rule.operator,
      values:
        rule.value === undefined || rule.value === null
          ? []
          : Array.isArray(rule.value)
            ? (rule.value as unknown[])
            : [rule.value],
      negated: Boolean(rule.negated),
    }))
}

/** How many rules the query holds, at any depth. */
export function countFilterRules<V>(query: FilterQuery<V>): number {
  let count = 0
  const walk = (node: FilterNode<V>) => {
    if (isFilterRule(node)) {
      count += 1
      return
    }
    for (const child of node.rules) walk(child)
  }
  walk(query)
  return count
}

/** Whether the query would match everything. */
export function isFilterQueryEmpty<V>(query: FilterQuery<V>): boolean {
  return countFilterRules(query) === 0
}

/** Locates a node and its parent. Returns null when the id is unknown. */
export function findFilterNode<V>(
  query: FilterQuery<V>,
  id: string
): {
  node: FilterNode<V>
  parent: FilterGroupNode<V> | null
  index: number
} | null {
  if (query.id === id) return { node: query, parent: null, index: -1 }

  const walk = (
    group: FilterGroupNode<V>
  ): {
    node: FilterNode<V>
    parent: FilterGroupNode<V>
    index: number
  } | null => {
    for (let i = 0; i < group.rules.length; i++) {
      const child = group.rules[i]
      if (child.id === id) return { node: child, parent: group, index: i }
      if (isFilterGroup(child)) {
        const found = walk(child)
        if (found) return found
      }
    }
    return null
  }

  return walk(query)
}

/** The rule with this id, or null when the id names a group or is unknown. */
export function findFilterRule<V>(
  query: FilterQuery<V>,
  id: string
): FilterRule<V> | null {
  const found = findFilterNode(query, id)
  if (!found || !isFilterRule(found.node)) return null
  return found.node
}

/**
 * Rebuilds the tree, applying `transform` to the group holding `id`. An
 * unchanged subtree comes back BY IDENTITY, so `React.memo` holds for all but
 * the moved chip. Tests assert it with `toBe`. `removeFilterNode` and
 * `detachFilterNode` drop children rather than replace a group, so they
 * hand-roll the same identity-preserving walk.
 */
function rewriteGroup<V>(
  group: FilterGroupNode<V>,
  shouldRewrite: (group: FilterGroupNode<V>) => boolean,
  transform: (group: FilterGroupNode<V>) => FilterGroupNode<V>
): FilterGroupNode<V> {
  if (shouldRewrite(group)) return transform(group)

  let changed = false
  const rules = group.rules.map((child) => {
    if (!isFilterGroup(child)) return child
    const next = rewriteGroup(child, shouldRewrite, transform)
    if (next !== child) changed = true
    return next
  })

  return changed ? { ...group, rules } : group
}

/** Replaces a rule's fields. Unknown ids return the query unchanged. */
export function updateFilterRule<V>(
  query: FilterQuery<V>,
  id: string,
  updates: Partial<Omit<FilterRule<V>, "id" | "type">>
): FilterQuery<V> {
  return rewriteGroup(
    query,
    (group) =>
      group.rules.some((child) => child.id === id && isFilterRule(child)),
    (group) => ({
      ...group,
      rules: group.rules.map((child) =>
        child.id === id && isFilterRule(child)
          ? { ...child, ...updates }
          : child
      ),
    })
  ) as FilterQuery<V>
}

/**
 * Removes a node, plus any group it empties, all the way up (not the root): an
 * empty group is invisible in the flat UI yet still compiles to parentheses.
 */
export function removeFilterNode<V>(
  query: FilterQuery<V>,
  id: string
): FilterQuery<V> {
  const prune = (group: FilterGroupNode<V>): FilterGroupNode<V> => {
    let changed = false
    const rules: FilterNode<V>[] = []

    for (const child of group.rules) {
      if (child.id === id) {
        changed = true
        continue
      }
      if (isFilterGroup(child)) {
        const next = prune(child)
        if (next !== child) changed = true
        if (next.rules.length === 0) continue
        rules.push(next)
        continue
      }
      rules.push(child)
    }

    return changed ? { ...group, rules } : group
  }

  return prune(query) as FilterQuery<V>
}

/** Appends a node to a group, defaulting to the root. */
export function insertFilterNode<V>(
  query: FilterQuery<V>,
  node: FilterNode<V>,
  parentId?: string,
  index?: number
): FilterQuery<V> {
  const targetId = parentId ?? query.id
  return rewriteGroup(
    query,
    (group) => group.id === targetId,
    (group) => {
      const rules = [...group.rules]
      const at =
        index === undefined
          ? rules.length
          : Math.max(0, Math.min(index, rules.length))
      rules.splice(at, 0, node)
      return { ...group, rules }
    }
  ) as FilterQuery<V>
}

/**
 * A deep copy under fresh ids, the whole way down: children keeping their old
 * ids would give two live nodes one id, and every lookup here is by id.
 */
function cloneFilterNode<V>(
  node: FilterNode<V>,
  nextId: () => string
): FilterNode<V> {
  return isFilterRule(node)
    ? { ...node, id: nextId() }
    : {
        ...node,
        id: nextId(),
        rules: node.rules.map((child) => cloneFilterNode(child, nextId)),
      }
}

/** Copies a node in beside the original. */
export function duplicateFilterNode<V>(
  query: FilterQuery<V>,
  id: string,
  nextId: () => string
): FilterQuery<V> {
  const found = findFilterNode(query, id)
  if (!found || !found.parent) return query

  return insertFilterNode(
    query,
    cloneFilterNode(found.node, nextId),
    found.parent.id,
    found.index + 1
  )
}

/** Moves a node within its own group. Out of range moves are no-ops. */
export function moveFilterNode<V>(
  query: FilterQuery<V>,
  id: string,
  delta: number
): FilterQuery<V> {
  const found = findFilterNode(query, id)
  if (!found || !found.parent) return query

  const from = found.index
  const to = from + delta
  if (to < 0 || to >= found.parent.rules.length || delta === 0) return query

  return rewriteGroup(
    query,
    (group) => group.id === found.parent!.id,
    (group) => {
      const rules = [...group.rules]
      const [moved] = rules.splice(from, 1)
      rules.splice(to, 0, moved)
      return { ...group, rules }
    }
  ) as FilterQuery<V>
}

/** Empties the query, keeping the root's identity fields. */
export function clearFilterQuery<V>(query: FilterQuery<V>): FilterQuery<V> {
  return query.rules.length === 0 ? query : { ...query, rules: [] }
}

/**
 * Drops empty groups and collapses a group whose only child is a group. Not
 * automatic: a user mid-edit may hold an almost-empty group. Call on persist.
 */
export function pruneFilterQuery<V>(query: FilterQuery<V>): FilterQuery<V> {
  const prune = (node: FilterNode<V>): FilterNode<V> | null => {
    if (isFilterRule(node)) return node

    const rules: FilterNode<V>[] = []
    for (const child of node.rules) {
      const next = prune(child)
      if (next) rules.push(next)
    }

    if (rules.length === 0) return null
    if (rules.length === 1 && isFilterGroup(rules[0])) return rules[0]
    return { ...node, rules }
  }

  const rules: FilterNode<V>[] = []
  for (const child of query.rules) {
    const next = prune(child)
    if (next) rules.push(next)
  }
  return { ...query, rules }
}