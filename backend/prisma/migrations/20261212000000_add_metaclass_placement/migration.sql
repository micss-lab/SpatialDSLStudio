-- Give every metaclass without a placement setting one: '3d' or 'none'.
--
-- The rule is the same as inferPlacement in shared/placement.ts, which also
-- runs when a metamodel JSON or Ecore file from before this setting is imported:
-- 1. 3d if an element of the class or of a subclass, in a model of the
--    metamodel, has a 3D position (presentation.position3D or the legacy
--    style.position3D).
-- 2. Otherwise 3d if a spatial rule of the metamodel names the class.
-- 3. Otherwise 3d if no model has an element of the class or of a subclass,
--    and the class or a subclass has 3D notation in the metamodel, or in a
--    viewpoint or representation of it.
-- 4. Otherwise none.
--
-- Classes that already have a placement are not changed, and the class order
-- is kept.

WITH RECURSIVE meta_classes AS (
  SELECT m.id AS metamodel_id, c.value AS body, c.value->>'id' AS class_id
  FROM metamodels m
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(m.classes) = 'array' THEN m.classes ELSE '[]'::jsonb END
  ) AS c(value)
  WHERE jsonb_typeof(c.value) = 'object' AND c.value->>'id' IS NOT NULL
),
-- Each class with itself and every subclass, direct or indirect.
class_family AS (
  SELECT metamodel_id, class_id, class_id AS member_id FROM meta_classes
  UNION
  SELECT f.metamodel_id, f.class_id, c.class_id
  FROM class_family f
  JOIN meta_classes c ON c.metamodel_id = f.metamodel_id
  WHERE c.body->'superTypes' @> jsonb_build_array(f.member_id)
),
class_elements AS (
  SELECT
    mo."conformsToId" AS metamodel_id,
    e.value->>'modelElementId' AS class_id,
    bool_or(
      COALESCE(jsonb_typeof(e.value->'presentation'->'position3D') = 'object', false)
      OR COALESCE(jsonb_typeof(e.value->'style'->'position3D') = 'object', false)
    ) AS positioned
  FROM models mo
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(mo.elements) = 'array' THEN mo.elements ELSE '[]'::jsonb END
  ) AS e(value)
  WHERE jsonb_typeof(e.value) = 'object'
  GROUP BY 1, 2
),
notation_maps AS (
  SELECT v."metamodelId" AS metamodel_id, v."sharedConcreteSyntax" AS map
  FROM viewpoints v
  UNION ALL
  SELECT v."metamodelId", r.value->'concreteSyntaxByMetaClassId'
  FROM viewpoints v
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(v."representationDescriptions") = 'array' THEN v."representationDescriptions" ELSE '[]'::jsonb END
  ) AS r(value)
),
class_notation AS (
  SELECT metamodel_id, class_id
  FROM meta_classes
  WHERE jsonb_typeof(body->'concreteSyntax'->'three_d') = 'object'
    AND body->'concreteSyntax'->'three_d' <> '{}'::jsonb
  UNION
  SELECT n.metamodel_id, s.key
  FROM notation_maps n
  CROSS JOIN LATERAL jsonb_each(
    CASE WHEN jsonb_typeof(n.map) = 'object' THEN n.map ELSE '{}'::jsonb END
  ) AS s(key, value)
  WHERE jsonb_typeof(s.value->'three_d') = 'object' AND s.value->'three_d' <> '{}'::jsonb
),
rule_classes AS (
  SELECT m.id AS metamodel_id, ids.class_id
  FROM metamodels m
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(m."spatialRules") = 'array' THEN m."spatialRules" ELSE '[]'::jsonb END
  ) AS r(value)
  CROSS JOIN LATERAL (
    SELECT r.value->>'sourceClassId'
    UNION ALL
    SELECT r.value->>'targetClassId'
    UNION ALL
    SELECT w.value #>> '{}'
    FROM jsonb_each(
      CASE
        WHEN r.value->>'kind' = 'walkwayReachability' AND jsonb_typeof(r.value->'walkwayClasses') = 'object'
        THEN r.value->'walkwayClasses'
        ELSE '{}'::jsonb
      END
    ) AS roles(key, value)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(roles.value) = 'array' THEN roles.value ELSE '[]'::jsonb END
    ) AS w(value)
    WHERE jsonb_typeof(w.value) = 'string'
  ) AS ids(class_id)
  WHERE jsonb_typeof(r.value) = 'object' AND ids.class_id IS NOT NULL
),
decided AS (
  SELECT DISTINCT
    c.metamodel_id,
    c.class_id,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM class_family f
        JOIN class_elements e ON e.metamodel_id = f.metamodel_id AND e.class_id = f.member_id
        WHERE f.metamodel_id = c.metamodel_id AND f.class_id = c.class_id AND e.positioned
      ) THEN '3d'
      WHEN EXISTS (
        SELECT 1 FROM rule_classes r
        WHERE r.metamodel_id = c.metamodel_id AND r.class_id = c.class_id
      ) THEN '3d'
      WHEN NOT EXISTS (
        SELECT 1 FROM class_family f
        JOIN class_elements e ON e.metamodel_id = f.metamodel_id AND e.class_id = f.member_id
        WHERE f.metamodel_id = c.metamodel_id AND f.class_id = c.class_id
      ) AND EXISTS (
        SELECT 1 FROM class_family f
        JOIN class_notation n ON n.metamodel_id = f.metamodel_id AND n.class_id = f.member_id
        WHERE f.metamodel_id = c.metamodel_id AND f.class_id = c.class_id
      ) THEN '3d'
      ELSE 'none'
    END AS placement
  FROM meta_classes c
  WHERE c.body->>'placement' IS NULL
)
UPDATE metamodels m
SET classes = (
  SELECT jsonb_agg(
    CASE
      WHEN d.placement IS NULL THEN c.value
      ELSE c.value || jsonb_build_object('placement', d.placement)
    END
    ORDER BY c.ordinality
  )
  FROM jsonb_array_elements(m.classes) WITH ORDINALITY AS c(value, ordinality)
  LEFT JOIN decided d
    ON d.metamodel_id = m.id
    AND jsonb_typeof(c.value) = 'object'
    AND d.class_id = c.value->>'id'
    AND c.value->>'placement' IS NULL
)
WHERE m.id IN (SELECT metamodel_id FROM decided);
