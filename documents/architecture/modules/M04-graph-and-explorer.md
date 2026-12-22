# M04 Dependency graph and explorer

Requirements FR-14–17 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `GraphBuilder`, `GraphStore` with in-memory and Neo4j versions, `GraphQueryService`, explorer screen
- **In memory:** a map of nodes plus incoming and outgoing edge lists. All analysis uses this version.
- **Neo4j:** serves the hosted explorer and reloads a stored index for later comparisons. Queries are always limited by depth and node count.
- **Check:** both versions must return the same neighbours for the same fixture.
- **Explorer:** starts at file level and expands one node at a time. Inferred links are dashed. A shortened result says so.
