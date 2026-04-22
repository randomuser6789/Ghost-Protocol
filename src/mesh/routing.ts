import type { GraphEdge, MeshNode, NodeId } from "./types";

function distance(a: MeshNode, b: MeshNode) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

export function buildOverlayGraph(nodes: MeshNode[], maxNeighbors = 3): GraphEdge[] {
  const active = nodes.filter((node) => node.online);
  const edges = new Map<string, GraphEdge>();

  for (const node of active) {
    const nearest = active
      .filter((candidate) => candidate.id !== node.id)
      .map((candidate) => ({
        candidate,
        weight: distance(node, candidate),
      }))
      .sort((a, b) => a.weight - b.weight)
      .slice(0, maxNeighbors);

    for (const { candidate, weight } of nearest) {
      const key = [node.id, candidate.id].sort().join("::");
      edges.set(key, {
        from: node.id,
        to: candidate.id,
        weight,
      });
    }
  }

  return [...edges.values()];
}

function buildAdjacency(nodes: MeshNode[], maxNeighbors = 3) {
  const adjacency = new Map<NodeId, Array<{ id: NodeId; weight: number }>>();
  const active = nodes.filter((node) => node.online);

  for (const node of active) {
    adjacency.set(node.id, []);
  }

  for (const node of active) {
    const nearest = active
      .filter((candidate) => candidate.id !== node.id)
      .map((candidate) => ({
        id: candidate.id,
        weight: distance(node, candidate),
      }))
      .sort((a, b) => a.weight - b.weight)
      .slice(0, maxNeighbors);

    const list = adjacency.get(node.id);
    if (list) {
      list.push(...nearest);
    }
  }

  for (const [id, list] of adjacency) {
    for (const edge of list) {
      const reverse = adjacency.get(edge.id);
      if (!reverse) {
        continue;
      }
      if (!reverse.some((candidate) => candidate.id === id)) {
        reverse.push({
          id,
          weight: edge.weight,
        });
      }
    }
  }

  return adjacency;
}

export function findShortestPath(
  nodes: MeshNode[],
  startId: NodeId,
  targetId: NodeId,
  maxNeighbors = 3,
  blocked: Set<NodeId> = new Set()
): NodeId[] {
  if (startId === targetId) {
    return [startId];
  }

  const active = nodes.filter((node) => node.online);
  const lookup = new Map(active.map((node) => [node.id, node]));

  if (!lookup.has(startId) || !lookup.has(targetId)) {
    return [];
  }

  const adjacency = buildAdjacency(active, maxNeighbors);
  const distances = new Map<NodeId, number>();
  const previous = new Map<NodeId, NodeId | null>();
  const queue = new Set<NodeId>();

  for (const node of active) {
    distances.set(node.id, Number.POSITIVE_INFINITY);
    previous.set(node.id, null);
    queue.add(node.id);
  }

  distances.set(startId, 0);

  while (queue.size > 0) {
    let current: NodeId | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (const candidate of queue) {
      const candidateDistance = distances.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (candidateDistance < bestDistance) {
        bestDistance = candidateDistance;
        current = candidate;
      }
    }

    if (current === null) {
      break;
    }

    queue.delete(current);

    if (current === targetId) {
      break;
    }

    if (blocked.has(current) && current !== startId && current !== targetId) {
      continue;
    }

    const neighbors = adjacency.get(current) || [];
    for (const neighbor of neighbors) {
      if (queue.has(neighbor.id) === false) {
        continue;
      }

      if (blocked.has(neighbor.id) && neighbor.id !== targetId) {
        continue;
      }

      const alt = (distances.get(current) ?? Number.POSITIVE_INFINITY) + neighbor.weight;
      if (alt < (distances.get(neighbor.id) ?? Number.POSITIVE_INFINITY)) {
        distances.set(neighbor.id, alt);
        previous.set(neighbor.id, current);
      }
    }
  }

  const route: NodeId[] = [];
  let cursor: NodeId | null = targetId;
  while (cursor) {
    route.unshift(cursor);
    cursor = previous.get(cursor) ?? null;
  }

  if (route[0] !== startId) {
    return [];
  }

  return route;
}
