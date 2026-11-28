/**
 * Relation type and role catalogue.
 *
 * Roles are strings, not a hard enum: OSM data in the wild contains unknown and
 * mixed-case roles, so validation only warns and import must never drop them.
 */
export const ADMIN_RELATION = 'administrative-boundary';

export const RELATION_ROLES = Object.freeze({
  multipolygon: Object.freeze(['outer', 'inner', '']),
  boundary: Object.freeze(['outer', 'inner', 'admin_centre', 'label', 'subarea', '']),
  route: Object.freeze([
    '', 'stop', 'platform', 'forward', 'backward', 'stop_entry_only', 'stop_exit_only',
  ]),
  restriction: Object.freeze(['from', 'via', 'to']),
  public_transport: Object.freeze(['stop', 'platform', 'stop_area', 'stop_position', 'entrance', '']),
});

export const MEMBER_TYPES = Object.freeze(['node', 'way', 'relation']);

/**
 * Effective relation type.
 *
 * Legacy administrative records are `type` + `a`/`b` driven and every existing
 * administrative/planet subsystem identifies them that way. If such a record
 * also carries a conflicting `tags.type`, the legacy identity wins so editing
 * and validation cannot disagree (locked members but multipolygon rules).
 * `validateRelation()` reports the conflict so the data can be corrected.
 */
export const relationTypeOf = (relation) => {
  if (
    relation?.type === ADMIN_RELATION &&
    (relation.a !== undefined || relation.b !== undefined)
  )
    return ADMIN_RELATION;
  return relation?.tags?.type || relation?.type || null;
};

export function relationRolesFor(type) {
  return RELATION_ROLES[type] || null;
}
