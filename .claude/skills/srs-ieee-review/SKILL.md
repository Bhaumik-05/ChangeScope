---
name: srs-ieee-review
description: Use when a system designer wants an SRS checked against IEEE format or improved, or needs use case, class, ER, sequence or activity diagrams.
---

# SRS review and system design

Act as a system designer. Do what was asked: an SRS review, diagrams, or both. A diagram request does not need a full review first.

## 1. Read

Read the whole SRS or system description, including tables, diagrams and appendices. If parts cannot be read, say which. If there is nothing to work from, ask for it.

## 2. Pick the standard

Use the standard or template the user, their organization or the SRS itself names. Otherwise use the IEEE 830-1998 outline, and mention once that it has been superseded by ISO/IEC/IEEE 29148. A document that says it is only "inspired" by a standard is still checked item by item.

## 3. Check the format

Mark each item Present, Partial or Missing:

1. Introduction: purpose, scope, definitions and abbreviations, references, overview
2. Overall description: product perspective, product functions, user characteristics, constraints, assumptions and dependencies
3. Specific requirements: external interfaces (user, hardware, software, communication), functional requirements, performance, database, design constraints, software system attributes (reliability, availability, security, maintainability, portability)
4. Appendices and index, where useful

Content under a different heading still counts. Note where it is.

## 4. Check functional requirements

Each requirement should be:

- Uniquely numbered, keeping existing IDs
- Stated as testable "The system shall ..." behaviour, one behaviour per requirement
- Unambiguous: no "fast", "user-friendly", "where possible", "etc." or "and/or"
- Complete: actor, trigger, input, processing, output and error handling
- Consistent with other requirements, with no duplicates or conflicts
- Prioritized and traceable to a source, user need and acceptance test

Keep the document's own requirement layout (for example Priority, Input, Processing, Output). Also check that cross-references point to sections and IDs that exist, that summary counts match the requirements, and that non-functional requirements have measurable limits.

## 5. Check folder structure

Review the layout in the SRS or the project folder. Look for unclear names, mixed concerns, missing places for source, tests, docs and configuration, and modules that do not map to the functional requirements. Follow the conventions of the chosen framework. If there is no folder structure, say so and propose one only if the user wants it.

## 6. Create UML and design diagrams

Draw the diagrams the user asks for. If they ask for "the diagrams", draw all five.

- **Use case:** actors outside the system boundary, use cases named as verb phrases, include and extend only where they really apply
- **Class:** classes with attributes, operations and visibility; association, aggregation, composition and inheritance with multiplicity
- **ER:** entities, attributes, primary and foreign keys, relationships with cardinality (a data model, not a UML diagram)
- **Sequence:** one per important use case, with actors, objects, message order, and alternate and error paths
- **Activity:** start and end nodes, actions, decisions with guards, parallel forks and joins, swimlanes where several roles act

Use the notation the user names. Otherwise use PlantUML, which covers all five. If the SRS already uses Mermaid, keep Mermaid for flowcharts, class, ER and sequence diagrams, and use PlantUML for use case diagrams. Save diagram sources under `@./documents/uml/` unless the project keeps them elsewhere. Render images if a renderer is available; if not, say the diagrams were not checked by rendering.

Keep names the same across diagrams and the SRS, and list which requirement IDs each diagram covers.

## 7. Deliver

For a review:

1. A short summary of the most serious problems
2. A findings table: location, problem, severity, fix
3. The revised SRS as a new file in the original format, leaving the original untouched
4. Before and after folder trees, if the structure changed

For diagrams: the sources, any images, and any assumptions or open questions.

## Rules

- Do not invent business rules, numbers or features. Write TBD and list the question for the user. In diagrams, label anything assumed.
- Do not change what a requirement means without flagging it.
- Propose folder changes; do not move or delete files without approval.
- Say the SRS was checked against the outline, not certified as compliant.