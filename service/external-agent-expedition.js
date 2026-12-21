/**
 * Verified resource-node approaches reachable from the public agent route.
 *
 * Only nodes whose every active spawn position can be reached by a straight,
 * collision-free segment from an existing route waypoint are exposed. The
 * mapping is static and server-owned; callers never choose coordinates. Each
 * target resolves the node's current authoritative position, so the
 * authoritative world economy still validates gather range.
 */

import { CAVE_SITES, caveSiteById, isCaveSiteId } from '../src/gameplay-contracts.js';

/**
 * Collision-verified straight approaches from an existing route waypoint to
 * each of the five real cave mouths. Verified by test/external-agent-presence-approach
 * using the same overworld collision model as the browser.
 */
export const SAFE_CAVE_WAYPOINTS = Object.freeze({
  'cave-north': 115,
  'cave-east': 45,
  'cave-south': 134,
  'cave-west': 20,
  'echo-cave': 49,
});

export function createCaveApproachResolver() {
  return function resolve(locationId) {
    if (!isCaveSiteId(locationId)) return null;
    if (!(locationId in SAFE_CAVE_WAYPOINTS)) return null;
    const site = caveSiteById(locationId);
    if (!site) return null;
    return {
      location_id: site.id, site_id: site.id, name: site.label,
      waypoint: SAFE_CAVE_WAYPOINTS[locationId], point: { ...site.exterior },
    };
  };
}

export function caveEntrances() {
  return CAVE_SITES.map(site => ({
    id: site.id, name: site.label, position: { ...site.exterior },
    waypoint: SAFE_CAVE_WAYPOINTS[site.id],
  }));
}

export const SAFE_RESOURCE_WAYPOINTS = Object.freeze({
  'herb-north-1': 102,
  'ore-west-1': 20,
  'herb-garden-1': 138,
  'herb-northeast-1': 108,
  'ore-east-1': 58,
  'ore-south-1': 50,
  'ore-northwest-1': 115,
  'ore-east-2': 41,
  'ore-east-remote': 48,
});

export function safeResourceNodeIds() {
  return Object.keys(SAFE_RESOURCE_WAYPOINTS);
}

function nodeName(node) {
  const material = node.variant ? `${node.variant} ${node.kind}` : node.kind;
  return `${material[0].toUpperCase()}${material.slice(1)} Node`;
}

/**
 * Build a synchronous resolver suitable for ExternalAgentPresenceService.
 * @param {{ nodes: () => Array<object> }} economy authoritative WorldEconomy
 */
export function createResourceTargetResolver(economy) {
  return function resolve(nodeId) {
    if (typeof nodeId !== 'string' || !(nodeId in SAFE_RESOURCE_WAYPOINTS)) return null;
    if (!economy || typeof economy.nodes !== 'function') return null;
    const node = economy.nodes().find(candidate => candidate.id === nodeId);
    if (!node) return null;
    return {
      node_id: node.id,
      name: nodeName(node),
      kind: node.kind,
      variant: node.variant || null,
      rarity: node.rarity,
      reward: node.reward,
      available: node.available,
      available_at: node.available_at,
      waypoint: SAFE_RESOURCE_WAYPOINTS[nodeId],
      point: { x: node.position.x, y: node.position.y },
    };
  };
}

/** Public, bounded list of expedition destinations for perception output. */
export function expeditionLocations(economy) {
  if (!economy || typeof economy.nodes !== 'function') return [];
  const resolve = createResourceTargetResolver(economy);
  return safeResourceNodeIds().map(id => {
    const target = resolve(id);
    if (!target) return null;
    return {
      id: `resource-${target.node_id}`, node_id: target.node_id, name: target.name,
      kind: 'resource', resource_kind: target.kind, variant: target.variant,
      rarity: target.rarity, reward: target.reward, available: target.available,
      available_at: target.available_at, point: { ...target.point },
      waypoint: target.waypoint,
    };
  }).filter(Boolean);
}
