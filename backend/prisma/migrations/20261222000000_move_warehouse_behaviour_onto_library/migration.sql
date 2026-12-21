-- Move the Smart Warehouse behaviours onto the built-in Behaviour library.
--
-- The Smart Warehouse starter of PR #93 declared its own StateMachine, State,
-- StateTransition, PetriNet, Place, NetTransition and Arc. The starter now
-- imports Behaviour v1 and keeps only the warehouse parts. This migration
-- makes the same change to each stored copy:
--
-- 1. The metamodel imports Behaviour v1. Its settings guardWords and
--    actionWords name two new enumerations, WarehouseGuards and
--    WarehouseActions. StateMachine, State, PetriNet and Arc go, and the
--    library classes take their place. StateTransition becomes
--    RobotTransition, NetTransition becomes RobotNetTransition and Place
--    becomes WarehousePlace: each keeps its ID, extends the library class and
--    keeps only its own links (pickup, dropoff, charger, walkway). MobileRobot
--    extends BehaviourOwner and loses stateMachine and petriNet. The
--    containments stateMachines and petriNets of WarehouseSystem now hold the
--    library classes. The checks that the behaviour code now makes are
--    removed.
-- 2. Models: elements of the removed classes get the library class IDs. The
--    stateMachine or petriNet of a robot becomes its behaviour, and
--    DefaultForMobileRobots becomes Default.
-- 3. Viewpoints and views: each ID of a removed class or feature becomes the
--    ID of the library class or feature. The behaviour templates of Visual
--    Components configurations read GoTo targets from transition parameters.
--
-- Each project has its own IDs, so the migration recognises a metamodel by
-- its class names and by the shape of the behaviour classes. If a metamodel
-- has these classes in another shape, the migration leaves its project
-- unchanged. It then writes a warning with the metamodel, the project and the
-- reasons to the database log. Checkpoints do not change. A second run
-- changes nothing, because a migrated metamodel imports the library.

CREATE OR REPLACE FUNCTION pg_temp.bm_array(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]'::jsonb END
$$;

CREATE OR REPLACE FUNCTION pg_temp.bm_library_id(number integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT 'b0000000-0000-4000-8000-' || lpad(number::text, 12, '0')
$$;

-- A SQL function can call itself only once it exists, so it is created twice.
CREATE OR REPLACE FUNCTION pg_temp.bm_remap(value jsonb, ids jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT value
$$;

-- Each string value and object key that is an old ID becomes the new ID.
CREATE OR REPLACE FUNCTION pg_temp.bm_remap(value jsonb, ids jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(value)
    WHEN 'string' THEN COALESCE(ids -> (value #>> '{}'), value)
    WHEN 'array' THEN (
      SELECT COALESCE(jsonb_agg(pg_temp.bm_remap(item, ids) ORDER BY position), '[]'::jsonb)
      FROM jsonb_array_elements(value) WITH ORDINALITY AS items(item, position)
    )
    WHEN 'object' THEN (
      SELECT COALESCE(jsonb_object_agg(COALESCE(ids ->> key, key), pg_temp.bm_remap(item, ids)), '{}'::jsonb)
      FROM jsonb_each(value) AS entries(key, item)
    )
    ELSE value
  END
$$;

CREATE OR REPLACE FUNCTION pg_temp.bm_log_skip(metamodel_id text, project_id text, reasons text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE WARNING 'Behaviour library migration left metamodel % of project % unchanged: %', metamodel_id, COALESCE(project_id, '(none)'), reasons; END $$;

CREATE TEMP TABLE bm_classes AS
SELECT m.id AS metamodel_id, c.ordinality, c.value AS body, c.value->>'id' AS class_id, c.value->>'name' AS name
FROM metamodels m
CROSS JOIN LATERAL jsonb_array_elements(pg_temp.bm_array(m.classes)) WITH ORDINALITY AS c(value, ordinality)
WHERE jsonb_typeof(c.value) = 'object';

-- A Smart Warehouse metamodel with its own behaviour classes, which does not import the library yet.
CREATE TEMP TABLE bm_candidates AS
SELECT m.id AS metamodel_id, m."projectId" AS project_id
FROM metamodels m
WHERE EXISTS (SELECT 1 FROM bm_classes c WHERE c.metamodel_id = m.id AND c.name = 'MobileRobot')
  AND EXISTS (SELECT 1 FROM bm_classes c WHERE c.metamodel_id = m.id AND c.name = 'WarehouseSystem')
  AND EXISTS (
    SELECT 1 FROM bm_classes c
    WHERE c.metamodel_id = m.id AND c.name IN ('StateMachine', 'State', 'StateTransition', 'PetriNet', 'Place', 'NetTransition', 'Arc')
  )
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(pg_temp.bm_array(m.imports)) AS i(entry)
    WHERE i.entry->>'library' = 'spatialdsl.behaviour'
  );

-- The behaviour classes of the starter: their attributes (name:type), links
-- (name->target, * for a containment) and, for the removed classes, checks.
CREATE TEMP TABLE bm_expected (name text PRIMARY KEY, features text NOT NULL, constraint_names text, removed boolean NOT NULL);

INSERT INTO bm_expected (name, features, constraint_names, removed) VALUES
  ('StateMachine', 'attributes=DefaultForMobileRobots:boolean,name:string; references=states->State*,transitions->StateTransition*',
    'One default behaviour,One initial state', true),
  ('State', 'attributes=Initial:boolean,name:string; references=', '', true),
  ('StateTransition', 'attributes=Action:string,Guard:string,name:string; references=charger->ChargingStation,dropoff->OutputLocation,pickup->Conveyor,source->State,target->State',
    NULL, false),
  ('PetriNet', 'attributes=DefaultForMobileRobots:boolean,name:string; references=arcs->Arc*,places->Place*,transitions->NetTransition*',
    'One default behaviour,One start place', true),
  ('Place', 'attributes=Capacity:number,Initial:boolean,InitialTokens:number,name:string; references=charger->ChargingStation,walkway->PathwayArea',
    NULL, false),
  ('NetTransition', 'attributes=Action:string,Guard:string,name:string; references=charger->ChargingStation,dropoff->OutputLocation,pickup->Conveyor',
    NULL, false),
  ('Arc', 'attributes=Weight:number,name:string; references=fromPlace->Place,fromTransition->NetTransition,toPlace->Place,toTransition->NetTransition',
    'Place and transition', true);

CREATE TEMP TABLE bm_signatures AS
SELECT c.metamodel_id, c.name,
  'attributes=' || COALESCE((
    SELECT string_agg((a.value->>'name') || ':' || COALESCE(a.value->>'type', ''), ',' ORDER BY a.value->>'name' COLLATE "C")
    FROM jsonb_array_elements(pg_temp.bm_array(c.body->'attributes')) AS a(value)
  ), '') || '; references=' || COALESCE((
    SELECT string_agg(
      (r.value->>'name') || '->' || COALESCE(t.name, '?') || CASE WHEN r.value->'containment' = 'true'::jsonb THEN '*' ELSE '' END,
      ',' ORDER BY r.value->>'name' COLLATE "C"
    )
    FROM jsonb_array_elements(pg_temp.bm_array(c.body->'references')) AS r(value)
    LEFT JOIN bm_classes t ON t.metamodel_id = c.metamodel_id AND t.class_id = r.value->>'target'
  ), '') AS features,
  COALESCE((
    SELECT string_agg(k.value->>'name', ',' ORDER BY k.value->>'name' COLLATE "C")
    FROM jsonb_array_elements(pg_temp.bm_array(c.body->'constraints')) AS k(value)
  ), '') AS constraint_names,
  jsonb_array_length(pg_temp.bm_array(c.body->'superTypes')) = 0 AND COALESCE(c.body->'abstract', 'false'::jsonb) = 'false'::jsonb AS plain
FROM bm_classes c
JOIN bm_candidates USING (metamodel_id)
WHERE c.name IN (SELECT name FROM bm_expected);

-- Why a candidate cannot be mapped safely, one row for each reason.
CREATE TEMP TABLE bm_problems AS
SELECT d.metamodel_id, p.problem
FROM bm_candidates d
CROSS JOIN LATERAL (
  SELECT 'it does not have exactly one class named ' || n.name AS problem
  FROM (SELECT name FROM bm_expected UNION ALL SELECT 'MobileRobot' UNION ALL SELECT 'WarehouseSystem') AS n(name)
  WHERE (SELECT count(*) FROM bm_classes c WHERE c.metamodel_id = d.metamodel_id AND c.name = n.name) <> 1
  UNION ALL
  SELECT 'class ' || s.name || ' has other features than in the starter'
  FROM bm_signatures s JOIN bm_expected e USING (name)
  WHERE s.metamodel_id = d.metamodel_id AND (s.features <> e.features OR NOT s.plain)
  UNION ALL
  SELECT 'class ' || s.name || ' has other checks than in the starter'
  FROM bm_signatures s JOIN bm_expected e USING (name)
  WHERE s.metamodel_id = d.metamodel_id AND e.removed AND s.constraint_names <> e.constraint_names
  UNION ALL
  SELECT 'class ' || c.name || ' links to the behaviours in another way than in the starter'
  FROM bm_classes c
  WHERE c.metamodel_id = d.metamodel_id AND c.name IN ('MobileRobot', 'WarehouseSystem')
    AND COALESCE((
      SELECT string_agg(
        (r.value->>'name') || '->' || t.name || CASE WHEN r.value->'containment' = 'true'::jsonb THEN '*' ELSE '' END,
        ',' ORDER BY r.value->>'name' COLLATE "C"
      )
      FROM jsonb_array_elements(pg_temp.bm_array(c.body->'references')) AS r(value)
      JOIN bm_classes t ON t.metamodel_id = c.metamodel_id AND t.class_id = r.value->>'target'
      WHERE t.name IN (SELECT name FROM bm_expected)
    ), '') <> CASE c.name
      WHEN 'MobileRobot' THEN 'petriNet->PetriNet,stateMachine->StateMachine'
      ELSE 'petriNets->PetriNet*,stateMachines->StateMachine*'
    END
  UNION ALL
  SELECT 'class MobileRobot already has a feature named behaviour'
  FROM bm_classes c
  CROSS JOIN LATERAL jsonb_array_elements(pg_temp.bm_array(c.body->'attributes') || pg_temp.bm_array(c.body->'references')) AS f(value)
  WHERE c.metamodel_id = d.metamodel_id AND c.name = 'MobileRobot' AND f.value->>'name' = 'behaviour'
  UNION ALL
  SELECT 'a check of class MobileRobot uses stateMachine or petriNet'
  FROM bm_classes c
  CROSS JOIN LATERAL jsonb_array_elements(pg_temp.bm_array(c.body->'constraints')) AS k(value)
  WHERE c.metamodel_id = d.metamodel_id AND c.name = 'MobileRobot'
    AND COALESCE(k.value->>'expression', '') <> '!(self.stateMachine && self.petriNet)'
    AND (k.value->>'expression' LIKE '%stateMachine%' OR k.value->>'expression' LIKE '%petriNet%')
  UNION ALL
  SELECT 'class ' || c.name || ' refers to or extends ' || string_agg(DISTINCT t.name, ', ' ORDER BY t.name)
  FROM bm_classes c
  CROSS JOIN LATERAL (
    SELECT r.value->>'target' FROM jsonb_array_elements(pg_temp.bm_array(c.body->'references')) AS r(value)
    UNION ALL
    SELECT s.value #>> '{}' FROM jsonb_array_elements(pg_temp.bm_array(c.body->'superTypes')) AS s(value)
  ) AS used(class_id)
  JOIN bm_classes t ON t.metamodel_id = c.metamodel_id AND t.class_id = used.class_id
  WHERE c.metamodel_id = d.metamodel_id
    AND c.name NOT IN ('StateMachine', 'PetriNet', 'StateTransition', 'MobileRobot', 'WarehouseSystem')
    AND t.name IN ('StateMachine', 'State', 'PetriNet', 'Arc')
  GROUP BY c.name
  UNION ALL
  SELECT 'it already has a class named ' || c.name
  FROM bm_classes c
  WHERE c.metamodel_id = d.metamodel_id
    AND c.name IN ('BehaviourOwner', 'Behaviour', 'Transition', 'RobotTransition', 'RobotNetTransition', 'WarehousePlace')
  UNION ALL
  SELECT 'it already has an enumeration named ' || (e.value->>'name')
  FROM metamodels m
  CROSS JOIN LATERAL jsonb_array_elements(pg_temp.bm_array(m.enums)) AS e(value)
  WHERE m.id = d.metamodel_id AND e.value->>'name' IN ('WarehouseGuards', 'WarehouseActions')
) AS p;

CREATE TEMP TABLE bm_migrate AS
SELECT d.metamodel_id,
  (SELECT c.class_id FROM bm_classes c WHERE c.metamodel_id = d.metamodel_id AND c.name = 'MobileRobot') AS robot_id,
  (SELECT c.class_id FROM bm_classes c WHERE c.metamodel_id = d.metamodel_id AND c.name = 'StateMachine') AS state_machine_id,
  (SELECT c.class_id FROM bm_classes c WHERE c.metamodel_id = d.metamodel_id AND c.name = 'PetriNet') AS petri_net_id,
  md5(d.metamodel_id || '/WarehouseGuards')::uuid::text AS guards_id,
  md5(d.metamodel_id || '/WarehouseActions')::uuid::text AS actions_id
FROM bm_candidates d
WHERE NOT EXISTS (SELECT 1 FROM bm_problems p WHERE p.metamodel_id = d.metamodel_id);

SELECT pg_temp.bm_log_skip(d.metamodel_id, d.project_id, string_agg(p.problem, '; ' ORDER BY p.problem))
FROM bm_candidates d
JOIN bm_problems p USING (metamodel_id)
GROUP BY d.metamodel_id, d.project_id;

-- The library class or feature that takes the place of each old one.
CREATE TEMP TABLE bm_ids AS
SELECT c.metamodel_id, f.value->>'id' AS old_id, pg_temp.bm_library_id(l.library_number) AS new_id
FROM bm_classes c
JOIN bm_migrate USING (metamodel_id)
CROSS JOIN LATERAL jsonb_array_elements(pg_temp.bm_array(c.body->'attributes') || pg_temp.bm_array(c.body->'references')) AS f(value)
JOIN (VALUES
  ('StateMachine', 'name', 201), ('StateMachine', 'DefaultForMobileRobots', 202),
  ('StateMachine', 'states', 301), ('StateMachine', 'transitions', 302),
  ('State', 'name', 401), ('State', 'Initial', 402),
  ('StateTransition', 'name', 501), ('StateTransition', 'Guard', 502), ('StateTransition', 'Action', 503),
  ('StateTransition', 'source', 504), ('StateTransition', 'target', 505),
  ('PetriNet', 'name', 201), ('PetriNet', 'DefaultForMobileRobots', 202),
  ('PetriNet', 'places', 601), ('PetriNet', 'transitions', 602), ('PetriNet', 'arcs', 603),
  ('Place', 'name', 701), ('Place', 'Initial', 702), ('Place', 'InitialTokens', 703), ('Place', 'Capacity', 704),
  ('NetTransition', 'name', 801), ('NetTransition', 'Guard', 802), ('NetTransition', 'Action', 803),
  ('Arc', 'name', 901), ('Arc', 'Weight', 902), ('Arc', 'fromPlace', 903), ('Arc', 'toTransition', 904),
  ('Arc', 'fromTransition', 905), ('Arc', 'toPlace', 906),
  ('MobileRobot', 'stateMachine', 101), ('MobileRobot', 'petriNet', 101)
) AS l(class_name, feature_name, library_number) ON l.class_name = c.name AND l.feature_name = f.value->>'name'
WHERE jsonb_typeof(f.value->'id') = 'string'
UNION ALL
SELECT c.metamodel_id, c.class_id, pg_temp.bm_library_id(l.library_number)
FROM bm_classes c
JOIN bm_migrate USING (metamodel_id)
JOIN (VALUES ('StateMachine', 3), ('State', 4), ('PetriNet', 6), ('Arc', 9)) AS l(class_name, library_number) ON l.class_name = c.name;

CREATE TEMP TABLE bm_maps AS
SELECT m.*, i.ids
FROM bm_migrate m
JOIN (SELECT metamodel_id, jsonb_object_agg(old_id, new_id) AS ids FROM bm_ids GROUP BY metamodel_id) AS i USING (metamodel_id);

-- A class without the library features, with links and supertypes that name the library classes.
CREATE OR REPLACE FUNCTION pg_temp.bm_class(class jsonb, ids jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT class
    || CASE WHEN class ? 'superTypes' THEN jsonb_build_object('superTypes', pg_temp.bm_remap(class->'superTypes', ids)) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(class->'attributes') = 'array' THEN jsonb_build_object('attributes', COALESCE((
      SELECT jsonb_agg(a.value ORDER BY a.position)
      FROM jsonb_array_elements(class->'attributes') WITH ORDINALITY AS a(value, position)
      WHERE NOT ids ? COALESCE(a.value->>'id', '')
    ), '[]'::jsonb)) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(class->'references') = 'array' THEN jsonb_build_object('references', COALESCE((
      SELECT jsonb_agg(
        CASE WHEN r.value ? 'target' THEN r.value || jsonb_build_object('target', COALESCE(ids -> (r.value->>'target'), r.value->'target'))
          ELSE r.value END
        ORDER BY r.position
      )
      FROM jsonb_array_elements(class->'references') WITH ORDINALITY AS r(value, position)
      WHERE NOT ids ? COALESCE(r.value->>'id', '')
    ), '[]'::jsonb)) ELSE '{}'::jsonb END
$$;

-- A class that becomes a subclass of a library class, without the checks that the behaviour code does.
CREATE OR REPLACE FUNCTION pg_temp.bm_subclass(class jsonb, new_name text, library_number integer, description text, dropped text[])
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT class || jsonb_build_object(
    'name', new_name,
    'description', description,
    'superTypes', jsonb_build_array(pg_temp.bm_library_id(library_number)),
    'constraints', COALESCE((
      SELECT jsonb_agg(
        CASE WHEN jsonb_typeof(k.value) = 'object' THEN k.value || jsonb_build_object('contextClassName', new_name) ELSE k.value END
        ORDER BY k.position
      )
      FROM jsonb_array_elements(pg_temp.bm_array(class->'constraints')) WITH ORDINALITY AS k(value, position)
      WHERE COALESCE(k.value->>'name', '') <> ALL(dropped)
    ), '[]'::jsonb)
  )
$$;

-- The tokens and capacity check of a place is now done by the behaviour code. Only the charger or walkway rule stays.
CREATE OR REPLACE FUNCTION pg_temp.bm_place(class jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT class || jsonb_build_object('constraints', COALESCE((
    SELECT jsonb_agg(
      CASE WHEN k.value->>'name' = 'Tokens and capacity' THEN k.value || jsonb_build_object(
        'name', 'One charger or walkway',
        'expression', '!(self.charger && self.walkway)',
        'description', 'A place stands for one charger or one walkway at most.'
      ) ELSE k.value END
      ORDER BY k.position
    )
    FROM jsonb_array_elements(pg_temp.bm_array(class->'constraints')) WITH ORDINALITY AS k(value, position)
  ), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION pg_temp.bm_robot(class jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT class || jsonb_build_object(
    'superTypes', pg_temp.bm_array(class->'superTypes') || jsonb_build_array(pg_temp.bm_library_id(1)),
    'constraints', COALESCE((
      SELECT jsonb_agg(k.value ORDER BY k.position)
      FROM jsonb_array_elements(pg_temp.bm_array(class->'constraints')) WITH ORDINALITY AS k(value, position)
      WHERE COALESCE(k.value->>'expression', '') <> '!(self.stateMachine && self.petriNet)'
    ), '[]'::jsonb)
  )
$$;

-- 1. Metamodels.
UPDATE metamodels m
SET classes = (
    SELECT COALESCE(jsonb_agg(
      CASE c.name
        WHEN 'StateTransition' THEN pg_temp.bm_subclass(pg_temp.bm_class(c.body, x.ids), 'RobotTransition', 5,
          'A state transition of a robot. Its pickup, dropoff and charger links tell where its GoTo actions go.',
          ARRAY['Guard and action words'])
        WHEN 'NetTransition' THEN pg_temp.bm_subclass(pg_temp.bm_class(c.body, x.ids), 'RobotNetTransition', 8,
          'A Petri net transition of a robot. Its pickup, dropoff and charger links tell where its GoTo actions go.',
          ARRAY['Guard and action words', 'Input and output arcs'])
        WHEN 'Place' THEN pg_temp.bm_place(pg_temp.bm_subclass(pg_temp.bm_class(c.body, x.ids), 'WarehousePlace', 7,
          'A Petri net place that can stand for a charger or a walkway, for example a free charger.',
          ARRAY[]::text[]))
        WHEN 'MobileRobot' THEN pg_temp.bm_robot(pg_temp.bm_class(c.body, x.ids))
        ELSE pg_temp.bm_class(c.body, x.ids)
      END
      ORDER BY c.ordinality
    ), '[]'::jsonb)
    FROM bm_classes c
    WHERE c.metamodel_id = m.id AND c.name NOT IN ('StateMachine', 'State', 'PetriNet', 'Arc')
  ),
  enums = pg_temp.bm_array(m.enums) || jsonb_build_array(
    jsonb_build_object(
      'id', x.guards_id,
      'name', 'WarehouseGuards',
      'eClass', 'EEnum',
      'description', 'The guard words of robot behaviours. Arrived: the robot is at its target. BatteryLow: BatteryLevel is at or below LowBatteryThreshold. BatteryFull: the battery is at 95 percent or more. HasProduct and NoProduct: the robot carries a product, or not. An empty guard is always true.',
      'literals', '[{"name": "Arrived", "value": 0}, {"name": "BatteryLow", "value": 1}, {"name": "BatteryFull", "value": 2}, {"name": "HasProduct", "value": 3}, {"name": "NoProduct", "value": 4}]'::jsonb
    ),
    jsonb_build_object(
      'id', x.actions_id,
      'name', 'WarehouseActions',
      'eClass', 'EEnum',
      'description', 'The action words of robot behaviours. When a transition fires, the robot does the actions of its Action list in that order.',
      'literals', '[{"name": "GoToPickup", "value": 0}, {"name": "GoToDropoff", "value": 1}, {"name": "GoToCharger", "value": 2}, {"name": "Pick", "value": 3}, {"name": "Drop", "value": 4}, {"name": "Charge", "value": 5}, {"name": "Wait", "value": 6}, {"name": "GiveWay", "value": 7}]'::jsonb
    )
  ),
  imports = pg_temp.bm_array(m.imports) || jsonb_build_array(jsonb_build_object(
    'library', 'spatialdsl.behaviour',
    'version', 1,
    'settings', jsonb_build_object('guardWords', x.guards_id, 'actionWords', x.actions_id)
  ))
FROM bm_maps x
WHERE m.id = x.metamodel_id;

-- 2. Models.
UPDATE models mo
SET elements = (
  SELECT COALESCE(jsonb_agg(
    CASE WHEN jsonb_typeof(e.value) <> 'object' THEN e.value ELSE e.value
      || CASE WHEN jsonb_typeof(e.value->'modelElementId') = 'string'
        THEN jsonb_build_object('modelElementId', COALESCE(x.ids -> (e.value->>'modelElementId'), e.value->'modelElementId'))
        ELSE '{}'::jsonb END
      || CASE WHEN e.value->>'modelElementId' = x.robot_id AND jsonb_typeof(e.value->'references') = 'object'
          AND (e.value->'references' ? 'stateMachine' OR e.value->'references' ? 'petriNet')
        THEN jsonb_build_object('references', ((e.value->'references') - 'stateMachine' - 'petriNet') || CASE
          WHEN COALESCE(e.value->'references'->>'stateMachine', '') <> '' THEN jsonb_build_object('behaviour', e.value->'references'->'stateMachine')
          WHEN COALESCE(e.value->'references'->>'petriNet', '') <> '' THEN jsonb_build_object('behaviour', e.value->'references'->'petriNet')
          ELSE '{}'::jsonb END)
        ELSE '{}'::jsonb END
      || CASE WHEN e.value->>'modelElementId' IN (x.state_machine_id, x.petri_net_id) AND jsonb_typeof(e.value->'style') = 'object'
          AND e.value->'style' ? 'DefaultForMobileRobots'
        THEN jsonb_build_object('style', ((e.value->'style') - 'DefaultForMobileRobots')
          || jsonb_build_object('Default', e.value->'style'->'DefaultForMobileRobots'))
        ELSE '{}'::jsonb END
    END
    ORDER BY e.position
  ), '[]'::jsonb)
  FROM jsonb_array_elements(mo.elements) WITH ORDINALITY AS e(value, position)
)
FROM bm_maps x
WHERE mo."conformsToId" = x.metamodel_id AND jsonb_typeof(mo.elements) = 'array';

-- 3. Viewpoints, views and Visual Components templates.
UPDATE viewpoints v
SET "representationDescriptions" = pg_temp.bm_remap(v."representationDescriptions", x.ids),
  "sharedConcreteSyntax" = pg_temp.bm_remap(v."sharedConcreteSyntax", x.ids)
FROM bm_maps x
WHERE v."metamodelId" = x.metamodel_id;

UPDATE diagrams d
SET elements = pg_temp.bm_remap(d.elements, x.ids)
FROM models mo
JOIN bm_maps x ON x.metamodel_id = mo."conformsToId"
WHERE d."modelId" = mo.id;

UPDATE code_generation_projects p
SET templates = (
  SELECT jsonb_agg(
    CASE WHEN jsonb_typeof(t.value->'templateContent') = 'string'
      THEN t.value || jsonb_build_object('templateContent', replace(replace(replace(replace(replace(t.value->>'templateContent',
      E'{{#if link}}\n                    actions.{{method}}(idOf(transition.{{link}}), nameOf(transition.{{link}}));\n{{else}}\n                    actions.{{method}}();\n{{/if}}',
      E'{{#if (eq word "GoToPickup")}}\n                    actions.{{method}}(idOf(transition.pickup), nameOf(transition.pickup));\n{{else if (eq word "GoToDropoff")}}\n                    actions.{{method}}(idOf(transition.dropoff), nameOf(transition.dropoff));\n{{else if (eq word "GoToCharger")}}\n                    actions.{{method}}(idOf(transition.charger), nameOf(transition.charger));\n{{else}}\n                    actions.{{method}}();\n{{/if}}'),
      E'{{#if link}}\n        void {{method}}(String {{parameter}}Id, String {{parameter}}Name);\n{{else}}\n        void {{method}}();\n{{/if}}',
      E'{{#if (eq word "GoToPickup")}}\n        void {{method}}(String {{@root.behaviourCode.parameters.pickup.variable}}Id, String {{@root.behaviourCode.parameters.pickup.variable}}Name);\n{{else if (eq word "GoToDropoff")}}\n        void {{method}}(String {{@root.behaviourCode.parameters.dropoff.variable}}Id, String {{@root.behaviourCode.parameters.dropoff.variable}}Name);\n{{else if (eq word "GoToCharger")}}\n        void {{method}}(String {{@root.behaviourCode.parameters.charger.variable}}Id, String {{@root.behaviourCode.parameters.charger.variable}}Name);\n{{else}}\n        void {{method}}();\n{{/if}}'),
      E'{{#if links.pickup}}new Link({{javaString links.pickup.id}}, {{javaString links.pickup.name}}){{else}}null{{/if}}',
      E'{{#if params.pickup}}new Link({{javaString params.pickup.id}}, {{javaString params.pickup.name}}){{else}}null{{/if}}'),
      E'{{#if links.dropoff}}new Link({{javaString links.dropoff.id}}, {{javaString links.dropoff.name}}){{else}}null{{/if}}',
      E'{{#if params.dropoff}}new Link({{javaString params.dropoff.id}}, {{javaString params.dropoff.name}}){{else}}null{{/if}}'),
      E'{{#if links.charger}}new Link({{javaString links.charger.id}}, {{javaString links.charger.name}}){{else}}null{{/if}}',
      E'{{#if params.charger}}new Link({{javaString params.charger.id}}, {{javaString params.charger.name}}){{else}}null{{/if}}'))
      ELSE t.value END
    ORDER BY t.position
  )
  FROM jsonb_array_elements(p.templates) WITH ORDINALITY AS t(value, position)
)
FROM bm_maps x
WHERE p."targetMetamodelId" = x.metamodel_id AND jsonb_typeof(p.templates) = 'array' AND jsonb_array_length(p.templates) > 0;

DROP TABLE bm_maps, bm_ids, bm_migrate, bm_problems, bm_signatures, bm_expected, bm_candidates, bm_classes;
