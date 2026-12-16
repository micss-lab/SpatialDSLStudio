-- Move the placement of model elements out of their presentation, and turn
-- views of schema version 1 into views of schema version 2.
--
-- 1. Element placement, as migrateElementPlacement in shared/placement.ts:
--    presentation.position3D, presentation.size3D (widthMm, heightMm, depthMm)
--    and presentation.rotationZ, and the legacy style.position3D, leave the
--    element. An element of a placed class (2d or 3d, inherited along
--    superTypes) without a placement gets them as placement.position,
--    placement.size (extentXMm, extentYMm, extentZMm) and placement.rotationZ.
--    An element of a class with placement none loses them.
-- 2. Views, as migrateLegacyViews in shared/placement.ts: a view that lists no
--    elements in includedElementIds and keeps its own nodes now lists the
--    model elements of its nodes. A model element without a layout position
--    or size gets the one of its node; an element of a placed class without a
--    placement gets the placement of its node. The first view in ID order,
--    then the first node, wins. The view keeps no nodes and no edges, and its
--    migration warnings count what was left out.

CREATE OR REPLACE FUNCTION pg_temp.placement_position(p jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(p) = 'object'
      AND jsonb_typeof(p->'x') = 'number'
      AND jsonb_typeof(p->'y') = 'number'
      AND (NOT p ? 'z' OR jsonb_typeof(p->'z') = 'number')
    THEN jsonb_build_object('x', p->'x', 'y', p->'y', 'z', COALESCE(p->'z', '0'::jsonb))
  END
$$;

CREATE OR REPLACE FUNCTION pg_temp.placement_size(x jsonb, y jsonb, z jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(x) = 'number' AND jsonb_typeof(y) = 'number' AND jsonb_typeof(z) = 'number'
      AND (x #>> '{}')::numeric >= 0 AND (y #>> '{}')::numeric >= 0 AND (z #>> '{}')::numeric >= 0
    THEN jsonb_build_object('extentXMm', x, 'extentYMm', y, 'extentZMm', z)
  END
$$;

CREATE OR REPLACE FUNCTION pg_temp.placement_object(pos jsonb, ext jsonb, rot jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'position', pos,
    'size', ext,
    'rotationZ', CASE WHEN jsonb_typeof(rot) = 'number' THEN rot END
  ))
$$;

-- The placement of each class: its own setting, otherwise the setting of the
-- first supertype that has one (declared order, searched depth first),
-- otherwise none. This is resolvePlacement in shared/placement.ts.
CREATE TEMP TABLE class_placements AS
WITH RECURSIVE meta_classes AS (
  SELECT DISTINCT ON (m.id, c.value->>'id') m.id AS metamodel_id, c.value->>'id' AS class_id, c.value AS body
  FROM metamodels m
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(m.classes) = 'array' THEN m.classes ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS c(value, ordinality)
  WHERE jsonb_typeof(c.value) = 'object' AND jsonb_typeof(c.value->'id') = 'string'
  ORDER BY m.id, c.value->>'id', c.ordinality
),
class_search AS (
  SELECT metamodel_id, class_id AS start_id, class_id AS current_id, ARRAY[]::bigint[] AS path, ARRAY[class_id] AS seen
  FROM meta_classes
  UNION ALL
  SELECT s.metamodel_id, s.start_id, t.value #>> '{}', s.path || t.ordinality, s.seen || (t.value #>> '{}')
  FROM class_search s
  JOIN meta_classes c ON c.metamodel_id = s.metamodel_id AND c.class_id = s.current_id
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(c.body->'superTypes') = 'array' THEN c.body->'superTypes' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS t(value, ordinality)
  WHERE jsonb_typeof(t.value) = 'string'
    AND NOT (t.value #>> '{}') = ANY(s.seen)
    AND COALESCE(c.body->>'placement', '') NOT IN ('none', '2d', '3d')
)
SELECT DISTINCT ON (s.metamodel_id, s.start_id)
  s.metamodel_id, s.start_id AS class_id, c.body->>'placement' AS placement
FROM class_search s
JOIN meta_classes c ON c.metamodel_id = s.metamodel_id AND c.class_id = s.current_id
WHERE c.body->>'placement' IN ('none', '2d', '3d')
ORDER BY s.metamodel_id, s.start_id, s.path;

-- 1. Element placement.
UPDATE models mo
SET elements = (
  SELECT jsonb_agg(
    CASE
      WHEN jsonb_typeof(e.value) = 'object' AND (
        (jsonb_typeof(e.value->'presentation') = 'object' AND (e.value->'presentation') ?| ARRAY['position3D', 'size3D', 'rotationZ'])
        OR (jsonb_typeof(e.value->'style') = 'object' AND (e.value->'style') ? 'position3D')
      )
      THEN e.value
        || CASE WHEN jsonb_typeof(e.value->'presentation') = 'object'
          THEN jsonb_build_object('presentation', (e.value->'presentation') - 'position3D' - 'size3D' - 'rotationZ')
          ELSE '{}'::jsonb END
        || CASE WHEN jsonb_typeof(e.value->'style') = 'object' AND (e.value->'style') ? 'position3D'
          THEN jsonb_build_object('style', (e.value->'style') - 'position3D')
          ELSE '{}'::jsonb END
        || CASE WHEN p.placement IN ('2d', '3d')
            AND jsonb_typeof(e.value->'placement') IS DISTINCT FROM 'object'
            AND legacy.placement <> '{}'::jsonb
          THEN jsonb_build_object('placement', legacy.placement)
          ELSE '{}'::jsonb END
      ELSE e.value
    END
    ORDER BY e.ordinality
  )
  FROM jsonb_array_elements(mo.elements) WITH ORDINALITY AS e(value, ordinality)
  LEFT JOIN class_placements p
    ON p.metamodel_id = mo."conformsToId" AND p.class_id = e.value->>'modelElementId'
  CROSS JOIN LATERAL (
    SELECT pg_temp.placement_object(
      COALESCE(
        pg_temp.placement_position(e.value->'presentation'->'position3D'),
        pg_temp.placement_position(e.value->'style'->'position3D')
      ),
      pg_temp.placement_size(
        e.value->'presentation'->'size3D'->'widthMm',
        e.value->'presentation'->'size3D'->'heightMm',
        e.value->'presentation'->'size3D'->'depthMm'
      ),
      e.value->'presentation'->'rotationZ'
    ) AS placement
  ) AS legacy
)
WHERE jsonb_typeof(mo.elements) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(mo.elements) AS e(value)
    WHERE jsonb_typeof(e.value) = 'object' AND (
      (jsonb_typeof(e.value->'presentation') = 'object' AND (e.value->'presentation') ?| ARRAY['position3D', 'size3D', 'rotationZ'])
      OR (jsonb_typeof(e.value->'style') = 'object' AND (e.value->'style') ? 'position3D')
    )
  );

-- 2. Views of schema version 1.
CREATE TEMP TABLE legacy_views AS
SELECT d.id AS view_id, d."modelId" AS model_id
FROM diagrams d
JOIN models mo ON mo.id = d."modelId"
WHERE NOT (jsonb_typeof(d."includedElementIds") = 'array' AND jsonb_array_length(d."includedElementIds") > 0)
  AND jsonb_typeof(d.elements) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(d.elements) AS n(value)
    WHERE jsonb_typeof(n.value) = 'object' AND n.value->>'type' = 'node'
  );

CREATE TEMP TABLE legacy_view_items AS
SELECT
  v.view_id,
  v.model_id,
  n.ordinality AS item_index,
  n.value->>'type' AS item_type,
  n.value AS item,
  COALESCE(
    CASE WHEN jsonb_typeof(n.value->'style'->'linkedModelElementId') = 'string' THEN NULLIF(n.value->'style'->>'linkedModelElementId', '') END,
    CASE WHEN jsonb_typeof(n.value->'style'->'modelElementRefId') = 'string' THEN NULLIF(n.value->'style'->>'modelElementRefId', '') END,
    CASE WHEN jsonb_typeof(n.value->'id') = 'string' THEN NULLIF(n.value->>'id', '') END
  ) AS element_id
FROM legacy_views v
JOIN diagrams d ON d.id = v.view_id
CROSS JOIN LATERAL jsonb_array_elements(d.elements) WITH ORDINALITY AS n(value, ordinality)
WHERE jsonb_typeof(n.value) = 'object';

CREATE TEMP TABLE model_element_classes AS
SELECT DISTINCT ON (mo.id, e.value->>'id')
  mo.id AS model_id, e.value->>'id' AS element_id, e.value->>'modelElementId' AS class_id, mo."conformsToId" AS metamodel_id
FROM models mo
CROSS JOIN LATERAL jsonb_array_elements(mo.elements) WITH ORDINALITY AS e(value, ordinality)
WHERE mo.id IN (SELECT model_id FROM legacy_views)
  AND jsonb_typeof(mo.elements) = 'array'
  AND jsonb_typeof(e.value) = 'object' AND jsonb_typeof(e.value->'id') = 'string'
ORDER BY mo.id, e.value->>'id', e.ordinality;

CREATE TEMP TABLE legacy_view_nodes AS
SELECT i.*, mc.class_id, mc.metamodel_id
FROM legacy_view_items i
JOIN model_element_classes mc ON mc.model_id = i.model_id AND mc.element_id = i.element_id
WHERE i.item_type = 'node';

CREATE TEMP TABLE view_layouts AS
SELECT
  mc.model_id,
  mc.element_id,
  (
    SELECT jsonb_build_object('x', n.item->'x', 'y', n.item->'y')
    FROM legacy_view_nodes n
    WHERE n.model_id = mc.model_id AND n.element_id = mc.element_id
      AND jsonb_typeof(n.item->'x') = 'number' AND jsonb_typeof(n.item->'y') = 'number'
    ORDER BY n.view_id COLLATE "C", n.item_index
    LIMIT 1
  ) AS position2d,
  (
    SELECT jsonb_build_object('width', n.item->'width', 'height', n.item->'height')
    FROM legacy_view_nodes n
    WHERE n.model_id = mc.model_id AND n.element_id = mc.element_id
      AND jsonb_typeof(n.item->'width') = 'number' AND jsonb_typeof(n.item->'height') = 'number'
    ORDER BY n.view_id COLLATE "C", n.item_index
    LIMIT 1
  ) AS size2d,
  (
    SELECT node_placement.placement
    FROM legacy_view_nodes n
    CROSS JOIN LATERAL (
      SELECT pg_temp.placement_object(
        pg_temp.placement_position(n.item->'style'->'position3D'),
        pg_temp.placement_size(n.item->'style'->'widthMm', n.item->'style'->'heightMm', n.item->'style'->'depthMm'),
        n.item->'style'->'rotationZ'
      ) AS placement
    ) AS node_placement
    WHERE n.model_id = mc.model_id AND n.element_id = mc.element_id
      AND node_placement.placement <> '{}'::jsonb
    ORDER BY n.view_id COLLATE "C", n.item_index
    LIMIT 1
  ) AS placement,
  COALESCE(cp.placement, 'none') AS class_placement
FROM model_element_classes mc
LEFT JOIN class_placements cp ON cp.metamodel_id = mc.metamodel_id AND cp.class_id = mc.class_id
WHERE EXISTS (
  SELECT 1 FROM legacy_view_nodes n WHERE n.model_id = mc.model_id AND n.element_id = mc.element_id
);

UPDATE models mo
SET elements = (
  SELECT jsonb_agg(
    CASE
      WHEN l.element_id IS NULL OR e.ordinality <> first_element.ordinality THEN e.value
      ELSE e.value
        || CASE
          WHEN (l.position2d IS NOT NULL AND jsonb_typeof(e.value->'presentation'->'position2D') IS DISTINCT FROM 'object')
            OR (l.size2d IS NOT NULL AND jsonb_typeof(e.value->'presentation'->'size2D') IS DISTINCT FROM 'object')
          THEN jsonb_build_object('presentation',
            CASE WHEN jsonb_typeof(e.value->'presentation') = 'object' THEN e.value->'presentation' ELSE '{}'::jsonb END
            || CASE WHEN l.position2d IS NOT NULL AND jsonb_typeof(e.value->'presentation'->'position2D') IS DISTINCT FROM 'object'
              THEN jsonb_build_object('position2D', l.position2d) ELSE '{}'::jsonb END
            || CASE WHEN l.size2d IS NOT NULL AND jsonb_typeof(e.value->'presentation'->'size2D') IS DISTINCT FROM 'object'
              THEN jsonb_build_object('size2D', l.size2d) ELSE '{}'::jsonb END)
          ELSE '{}'::jsonb
        END
        || CASE
          WHEN l.class_placement IN ('2d', '3d') AND l.placement IS NOT NULL
            AND jsonb_typeof(e.value->'placement') IS DISTINCT FROM 'object'
          THEN jsonb_build_object('placement', l.placement)
          ELSE '{}'::jsonb
        END
    END
    ORDER BY e.ordinality
  )
  FROM jsonb_array_elements(mo.elements) WITH ORDINALITY AS e(value, ordinality)
  LEFT JOIN view_layouts l
    ON l.model_id = mo.id AND jsonb_typeof(e.value) = 'object' AND l.element_id = e.value->>'id'
    AND jsonb_typeof(e.value->'id') = 'string'
  LEFT JOIN LATERAL (
    SELECT min(f.ordinality) AS ordinality
    FROM jsonb_array_elements(mo.elements) WITH ORDINALITY AS f(value, ordinality)
    WHERE jsonb_typeof(f.value) = 'object' AND f.value->>'id' = l.element_id AND jsonb_typeof(f.value->'id') = 'string'
  ) AS first_element ON true
)
WHERE mo.id IN (SELECT model_id FROM view_layouts);

UPDATE diagrams d
SET
  elements = '[]'::jsonb,
  "includedElementIds" = COALESCE((
    SELECT jsonb_agg(first_nodes.element_id ORDER BY first_nodes.item_index)
    FROM (
      SELECT element_id, min(item_index) AS item_index
      FROM legacy_view_nodes n
      WHERE n.view_id = d.id
      GROUP BY element_id
    ) AS first_nodes
  ), '[]'::jsonb),
  "schemaVersion" = 2,
  "migrationWarnings" =
    CASE WHEN jsonb_typeof(d."migrationWarnings") = 'array' THEN d."migrationWarnings" ELSE '[]'::jsonb END
    || CASE WHEN counts.unresolved_nodes > 0
      THEN jsonb_build_array('Nodes left out: ' || counts.unresolved_nodes || '. They showed no element of the model.')
      ELSE '[]'::jsonb END
    || CASE WHEN counts.edges > 0
      THEN jsonb_build_array('Edges left out: ' || counts.edges || '. The view now shows the links of the model.')
      ELSE '[]'::jsonb END
FROM (
  SELECT
    v.view_id,
    count(*) FILTER (
      WHERE i.item_type = 'node' AND NOT EXISTS (
        SELECT 1 FROM legacy_view_nodes n WHERE n.view_id = i.view_id AND n.item_index = i.item_index
      )
    ) AS unresolved_nodes,
    count(*) FILTER (WHERE i.item_type = 'edge') AS edges
  FROM legacy_views v
  LEFT JOIN legacy_view_items i ON i.view_id = v.view_id
  GROUP BY v.view_id
) AS counts
WHERE d.id = counts.view_id;

DROP TABLE legacy_view_nodes, model_element_classes, legacy_view_items, legacy_views, view_layouts, class_placements;
DROP FUNCTION pg_temp.placement_object(jsonb, jsonb, jsonb);
DROP FUNCTION pg_temp.placement_size(jsonb, jsonb, jsonb);
DROP FUNCTION pg_temp.placement_position(jsonb);
