# M03 Syntax and semantic analysis

Requirements FR-09–13 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `SourceParser`, `EntityExtractor`, and five resolvers behind one interface
- **Two parsers, one identity:** Tree-sitter finds entities. The TypeScript checker resolves names. They are joined by file and name position.
- **Attribution:** a call belongs to the nearest named function, component or method around it, or to the file if there is none.

| Resolver | Resolves | Leaves unresolved |
| --- | --- | --- |
| JS/TS | Imports, path aliases, re-exports, CommonJS, calls, JSX, hooks, inheritance | Computed imports, methods on values of unknown type |
| Styles | Linked files, CSS modules, literal classes and IDs in a linked stylesheet | Computed class names, one selector defined in several linked files |
| Express | Routers, nested mounts, `.route()` chains, middleware, inline handlers | Paths built at run time |
| HTTP client | fetch, Axios and `axios.create`, with constants and template strings followed | Unknown base URL, several matching endpoints, RTK Query (D5) |
| MongoDB | Schemas, models, model methods as reads or writes, a model looked up by its literal name (inferred), writes through a document, native driver with a static collection name | Models chosen by a variable name, several models with the name that is looked up |
