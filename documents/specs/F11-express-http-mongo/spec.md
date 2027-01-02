# F11 — Express, HTTP and MongoDB links

**Status:** Building <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, Bhaumik-05, 2027-01-01 (typed on the computer of Raj Mevawala)
Approved: amendments A1 (AC30) and choice 3, Bhaumik-05, 2027-01-02. Two changes: a `mongoose` parameter with a declared type (AC30), and functions in a file whose text is the same (F06 row). The owner accepted both. Three wording fixes were made during review: what AC30 rules out, "function or method" in the F06 row, and the same case in AC9.
Approved: plan, Bhaumik-05, 2027-01-02 (typed on the computer of Raj Mevawala)
Approved: amendment A2, Bhaumik-05, 2027-01-02 (typed on the computer of Raj Mevawala). Three changes: a schema in a local `const` (AC31), a collection behind a file that was not read (AC10), and Firestore (AC32). The owner accepted them. Tasks T27 to T29 of the plan are approved with it.
**Requirements:** FR-12, FR-13 (the cross-layer part), FR-10 (inline route handlers). Touches FR-18, FR-24, NFR-01, NFR-02, NFR-04, NFR-06.
**Depends on:** F04 (Shipped). The change to F03 and F04 for functions assigned to a property of an object (merged on 2027-01-01, pull request #59); see "Changes to other specs". It also changes what F03, F05, F06, F07, F08 and F09 (all Shipped) give; see "Changes to other specs". Decision [0007](../../decisions/0007-cross-layer-matching.md), accepted with this spec.
**Owner:** Raj

## Goal

An index links a client function to the Express endpoint that it requests, the endpoint to its middleware and handler, and the handler to the Mongoose model and schema that it uses. A change to a schema then reaches the screens that depend on it (SRS §3.4).

## In scope

- `endpoint`, `schema`, `model` and `collection` entities, and the entities of inline route handlers (FR-10, FR-12)
- `REQUESTS`, `HANDLED_BY`, `USES_MIDDLEWARE`, `READS`, `WRITES` and `USES_SCHEMA` links (SRS §3.3)
- fetch, Axios and, in test files, supertest
- Replacing the entities, links and unresolved references of earlier stages that F11 can say more about (F05 open question 2)
- Unresolved references and limitations for what cannot be matched (FR-13, NFR-06)

## Out of scope

- RTK Query, GraphQL and generated clients. They are reported, not matched (AC-11).
- Server frameworks other than Express, and databases other than MongoDB (AC-02)
- Connecting to a database, or saying what a collection holds (SRS §3.3)
- Naming the changed field of a schema (decision 0006)
- Links to the methods and statics of a schema, such as `user.matchPassword()`. They stay `unknown-receiver` (F04).
- HTML and CSS links (F10)
- Changes to `packages/contracts`. The kinds, types and details exist since F01.

## Behaviour

### Input and output

F11 is three resolvers that run after F04 and F10, in this order: Express, HTTP clients, MongoDB (`pipeline.md`). They get the snapshot, the parse result and the earlier outputs. Nothing of the repository is executed, installed, or read from disk (NFR-01). A path or pattern of the repository is never given to `RegExp`.

"Leads to" means that F04's rules follow the expression to one thing by its bindings: imports, exports, `require`, constants and object members. A shared name is never enough (SRS §3.3).

### Replacing what earlier stages gave

| What F11 finds | What happens |
| --- | --- |
| A `variable` is a schema or model | The entity is replaced by one of kind `schema` or `model`, with the same name, qualified name, range and `exported` flag. Duplicate numbers (`#2`) are given again by the rules of F01. |
| A link or unresolved reference that names a replaced or renumbered entity, as its source, target or candidate | It is kept, with the new entity in its place |
| A use that F11 links with a type of its own | That use is taken out of the evidence of F04's link. A link without evidence is removed. So a second use of the same target elsewhere keeps its link. |
| A use inside a route call, or inside an inline handler | See "Source of the uses in a route call" |
| An unresolved reference of F04 whose object F11 now knows, such as `Order.create(…)` or `router.route('/x').get(…)` where some project method is named `create` or `get` | It is removed, and the call counts as external, as F04 counts a call to a library |
| A use of a module whose export is a model without an entity until now, as in `module.exports = mongoose.model(…)` | The `no-entity` references are removed and the uses are linked to the model |

**Own tokens.** What becomes an entity of its own is left out of the hash of what encloses it, as in F03: a schema or model that had no entity, an inline handler, and a route call that has an endpoint. So an edit of a route call changes the endpoint and not its file. A route call without an endpoint stays part of its file.

`externalCallCount` changes only by those removed references. The functions `fetch`, `axios.get` and `router.post` belong to a library, so calls of them stay external.

### Static values

A path, URL, HTTP method, model name or collection name is **static** when it can be read from:

- string and number literals, template strings and `+`
- a `const`, or a `let` or `var` that is never assigned again, also when imported
- a member of an object literal or `enum` that is bound to one of these, when nothing assigns that member
- a field of a class that is assigned once, in its declaration or constructor, and read through `this`
- a project function whose body only returns such a value. Its parameters take the values of the call.

`encodeURIComponent(x)` and `String(x)` are read as `x`. Where a value cannot be read, a part of a path is **dynamic**. Following ends at a cycle and after 10 steps, and the value is then not static.

With `a ? b : c`, `a || b` and `a ?? b`, every alternative is read. For a URL, see "Alternatives". Any other value is static when all its static alternatives are equal and the rest only read the environment: `process.env.PREFIX || '/api/v1'` is `/api/v1`.

### Express: routers and endpoints (FR-12)

An **application** is the result of `express()`. A **router** is the result of `express.Router()` or `Router()` from `express`, with or without `new`. Both are followed through bindings, class fields and project functions: a function that returns one, and a function that gets one as an argument, as in `require('./routes')(app)`. When several calls pass different ones, each call counts. An application that is mounted in another one with `use` is treated as a router everywhere below.

**A route call** is `x.METHOD(path, …)` or `x.route(path).METHOD(…)` on an application or router, where METHOD is `get`, `post`, `put`, `patch`, `delete`, `head`, `options` or `all`, also when calls are chained. `app.get('name')` with one argument reads a setting and is none. In a `route()` chain, `all(…)` that is followed by another method gives middleware for the methods after it, as if written in their calls, and no endpoint.

**An endpoint** is made for each route call and each full path that leads to it:

- The full path joins the paths of the `use` calls from an application down to the router, and the path of the route call. Repeated slashes count as one, and a slash at the end is dropped. The root is `/`.
- Case and parameter names stay as written: `/api/orders/:id`.
- An array of paths gives one endpoint for each. A router that is mounted twice gives one for each different full path. When a route call gets the same full path in more than one way, also through two applications, it has one endpoint: it belongs to each of these applications and has the middleware links of all ways. A router that is mounted in itself is followed once.
- The method is written in capitals; `all` is `ALL`.

| Field | Value |
| --- | --- |
| `kind`, `name`, `qualifiedName` | `endpoint`, and `POST /api/orders` for both names |
| `path`, `package`, `layer` | Those of the file with the route call |
| `range` | The route call. In a chain, from the name of the method to its closing parenthesis. |
| `exported` | `false` |
| `contentHash` | See "When an endpoint has changed" |
| `details` | `endpoint`, with `httpMethod` and `pathTemplate` |

**The first argument of `use`** is a path when it is static, or an array of static values. It is middleware or a router when it leads to a function, a router, an application or a library value, or is a function or another call, or is an array of these. Anything else, such as `config.prefix` that cannot be read, is a path that is not static, if more arguments follow.

**What gives no endpoint:**

| Case | Result |
| --- | --- |
| A path that is not static, or is a regular expression | Unresolved `computed-route-path`, from the function around the route call, or the file |
| A `use` call with such a path | The same for that call. The routes below it have no endpoint through it, and that gives no `ROUTER_NOT_MOUNTED`. |
| A router with route calls that no application is found to mount | One `ROUTER_NOT_MOUNTED` limitation for the router, with the path and range of its creation and the number of its route calls. The links of F04 stay as they are. |
| A route call on a value that is not known to be an application or router | Nothing. It stays what F04 made of it. |
| An application or router in a test file | No endpoint and no limitation. See "supertest". |

### Handlers and middleware (FR-10, FR-12)

Arrays of arguments are read as if written one by one. In a route call, the last argument is the **handler** and the others are **middleware**. In a `use` call, every argument that is no router is middleware.

| Argument | Link from the endpoint |
| --- | --- |
| It leads to an entity, such as `createOrder`, `controller.list` or `this.list` | `HANDLED_BY` for the handler, rule `handler`; `USES_MIDDLEWARE` for middleware, rule `middleware` |
| A function written there | The same, to the entity of that function (below) |
| A call, such as `catchErrors(read)` or `requireRole('admin')` | The called project function gets `USES_MIDDLEWARE`, rule `wrapper`. Each argument of the call that is a function, written there or as an entity, is treated by this table, as handler or middleware like the call itself. |
| A member of an entity that is no entity itself, called or not, such as `upload.single('photo')` | The same types and rules, to that entity |
| `f.bind(…)` | As `f` |
| A library function, such as `express.json()` or `passport.authenticate('jwt')` | None. It is external. |
| Anything else | F04's unresolved reference, if there is one, with the endpoint as its source. The endpoint stays. |

These links are `resolved`: bindings prove them.

**Middleware that is registered with `use`** is linked to an endpoint when it runs before it: the `use` call is on the same application or router as the route call, or as a `use` call that leads to it, it is written earlier in the same function body or file, and its path, if it has one, is equal to or a whole-segment prefix of the path below it. The rule is `router-use` or `app-use`. Middleware in the mounting call itself counts: `app.use('/api/orders', auth, ordersRouter)`. F04's link from the file to such middleware stays too, as does the one to the router.

**Inline handlers.** A function written as an argument of a route call, in an array there, or as an argument of a wrapper there, is an entity of kind `function`, made with F03's builder. Any other callback, such as one inside an argument of `body('email').custom(…)` or inside a handler, is none; its uses belong to the handler around it, else to the endpoint. Its qualified name is the route **as written**: the method and the path of the route call, such as `POST /:id`, and `#2` for the next one of that name. A path that is not static is written `?`. The name does not depend on where the router is mounted, and the entity is made without an endpoint too. Its tokens and branches are left out of the hash and complexity of what encloses it. A function written in a `use` call gets no entity.

**Source of the uses in a route call:**

| Use | Source |
| --- | --- |
| Inside an inline handler: calls, references, reads, writes and requests, and unresolved references | That handler's entity. Named functions inside it keep their own. |
| Elsewhere in the arguments of a route call, such as `createOrder`, `ROLES` in `requireRole(ROLES.ADMIN)`, or a read in a callback that is no entity | The endpoint, or each of them. Without an endpoint it stays what F04 gave. |
| The router or application itself | The file or function, as F04 has it |

### When an endpoint has changed (FR-18)

The hash of an endpoint covers, with the token rules of F03:

1. its method and full path
2. the arguments of its route call, inline functions left out
3. in order, the middleware arguments of the `use` calls on its routers that run before it, and of the calls that mount them. Inline functions count here, because they have no entity. With several ways to the same full path, they are taken in the order of their files and positions.

A `use` call on an application counts only when it mounts a router of the endpoint. So an added `router.use(auth)` changes each endpoint behind it, and an added `app.use(helmet())` changes only the file.

**A file that was not read.** F11 hands over, for each endpoint, every file that its full path and the middleware in its hash came through, files that only pass a router on included. When one of these was not read fully in either revision, F06 does not call the endpoint added, deleted or modified. The `CHANGE_NOT_FULLY_ANALYZED` of that file says so (F06 open question 4). When the files were read and the mount is gone, the endpoint is deleted. The same holds for a `collection`. Its files are those that use it and every file that its name, the `x` of `x.collection(…)` or the collection itself came through, files that only pass one of these on included.

### HTTP clients: the request (FR-12)

| Client | Calls |
| --- | --- |
| fetch | `fetch`, `window.fetch` and `globalThis.fetch`, and the same function imported from `node-fetch`, `cross-fetch`, `isomorphic-fetch` or `undici` |
| Axios | `axios.METHOD(url, …)`, `axios(url, config)`, `axios(config)`, `axios.request(config)`, and the same on an instance made with `axios.create(config)` |
| supertest | See below |

**Method.** Of fetch and of an Axios configuration: the static `method` of an object literal, or of a constant that holds one, in any letter case. Without that key it is `GET`. When it cannot be read, as with a parameter or a spread that could set it, the request is unresolved `unknown-method`.

**URL.** The base of Axios is the `baseURL` of the call, else of the instance, else the value given to `defaults.baseURL` of that instance or of `axios`. When non-test files of the package give `defaults.baseURL` different values, the base is not known. A URL with a host of its own, also one that starts with `//`, replaces the base. Otherwise a base and a path are joined with one slash. The URL is then cut at the first `?` or `#` in its static text, before its segments are read. What follows is ignored, dynamic parts included.

**Address.** The start of the URL decides what can match:

| The URL starts with | Address |
| --- | --- |
| `/`, but not `//` | The same origin. Any endpoint of the repository can match. |
| `http://localhost`, `127.0.0.1`, `0.0.0.0` or `[::1]`, with any port | Local. Any endpoint can match. For the port, see "Matching". |
| The value of `process.env.X` or `import.meta.env.X` | Environment. Any endpoint can match. What follows is the path, with a slash in front if it has none. |
| Another literal host | Foreign. External, and not listed, unless its method and path match an endpoint with at least one literal segment: then unresolved `unknown-host`, with the matching endpoints as candidates. |
| A path without a slash in front and without a base, as in `fetch('api/orders')` | Depends on the page. Unresolved `relative-path`. |
| Anything else that is not static | Unresolved `computed-path` |

**Segments.** After that cut, a segment is literal, or dynamic when one value fills it, as in `/orders/${id}`. One that mixes both, as in `` `/api/orders${suffix}` `` or `/user-${id}`, could hold a slash or a query, so the request is unresolved `computed-path`.

**Alternatives.** The request is linked when all of them give the same method and endpoint. Otherwise it is unresolved `computed-path`, with the matches as candidates.

**Order.** The first that applies gives the result: no endpoint to match at all, a foreign host, `computed-path`, `relative-path`, `unknown-method`, then the matching.

**Wrappers.** When the URL, path, method or configuration depends on a parameter of the project function around the request, the function is a wrapper. Each call of it is read as the request, with the argument in place of the parameter, also for a destructured object parameter. A missing argument takes the default of the parameter, else it is `undefined`, so options that are left out mean `GET`. This goes through at most 3 functions; what still depends on a parameter then is `computed-path`, at the last call that was followed.

- The source is the function around the call that supplies the value, or the file. The evidence is that call.
- The wrapper itself gets no `REQUESTS` link and no unresolved reference, when at least one call of it is found. Without any, the request in it is reported as usual.
- A wrapper that is called by what F04 cannot resolve is not followed.

### Matching a request to an endpoint (SRS §3.3)

An endpoint matches when its method is equal or `ALL`, and the paths have the same segments, compared one by one:

| Endpoint segment | Matches |
| --- | --- |
| Literal | The equal literal, case included |
| `:id` | Any segment |
| `:id(…)` with a pattern | Any segment. The pattern is not run, so a literal segment makes the match uncertain. |
| `:id?`, `{/:id}` | As `:id`, or nothing |
| Any other form, such as `*` or `*splat` | Nothing. The endpoint exists, but no request is linked to it. |

When the address is local and its port is static and given to `listen` of exactly one application outside tests, only the endpoints of that application can match.

Of several matches, those with the most literal segments remain, so `/users/admins` goes to that route and not to `/users/:id`. A dynamic segment never matches a literal one.

| Result | Link or reason |
| --- | --- |
| Exactly one, with at least one literal segment and not uncertain | `REQUESTS`, `inferred`, rule `http-path` |
| More than one, or an uncertain one | Unresolved `ambiguous`, with all of them as candidates (SRS §3.5) |
| None, or one without a literal segment | Unresolved `no-matching-endpoint`; for an environment address `unknown-base-url`, with the endpoints of that method whose last segments match the whole path as candidates |
| The repository has no endpoint, no `computed-route-path` and no `ROUTER_NOT_MOUNTED` | The request is external, not unresolved: a client without its server is a partial stack. One `NO_ENDPOINT_FOUND` limitation for the index gives the number of such requests outside tests. |

`listen(5000)` and `listen(process.env.PORT || 5000)` give a static port, also with the value in a constant.

### supertest (FR-24, decision 0007)

In a file with the role `test`: `request(app).post('/x')`, `request.agent(app)`, and the same through a variable, where `request` is imported from `supertest`.

- The argument is an application, `createServer(app)` or what `app.listen()` returns: only endpoints of that application can match, and the path needs no literal segment.
- The argument is a static URL: read as above. Anything else: any endpoint can match, as for the same origin.
- **The application is made in a test file** and mounts routers of the project: the path is followed through that application to the route call. The link goes to the endpoint that this route call has outside tests. When it has several, the request is `ambiguous`; when it has none, `no-matching-endpoint`.
- The link is `inferred` with the rule `http-path`. The source is as F04 gives it, mostly the test file.

### MongoDB: entities (FR-12)

`Schema` and `model` count only when they lead to the package `mongoose`, or `model` to a connection that `mongoose.createConnection()` returned.

A parameter also leads to the package when its written type is `typeof import('mongoose')`, as in `function createUserModel(mongoose: typeof import('mongoose'))`, or when it is destructured from an object type that gives the member this type. The type is read as written, so the package need not be installed. A parameter without a type, or with any other one, does not count. The statuses are those of the tables below.

| Entity | Made for |
| --- | --- |
| `schema` | A module-level binding to `new Schema(…)` or `Schema(…)`, type arguments included |
| `schema`, named after the `name` of its model with `.schema` | A schema written inside the `model` call. Its tokens are not part of the model's hash. |
| `schema`, named the same way | A schema in a local `const` that is given to a `model` call of the same function; see "A schema in a local `const`" |
| `schema`, named `default` | `module.exports = new Schema(…)` or `export default new Schema(…)` |
| `model` | A module-level binding to `model('Name', schema)`. Also one of the form `mongoose.models.Name \|\| mongoose.model('Name', schema)`, with `??` too. |
| `model`, named by its registered name | A `model('Name', schema)` call without a module-level binding, such as `module.exports = mongoose.model(…)`, `export default mongoose.model(…)`, or one inside a function. It is exported when its value is. |
| `collection` | Each literal name that is used with the native driver, once for each package. Its path and qualified name are the folder of the package and the name of the collection, its range is 1:1 to 1:1, its layer that of the package, and its hash covers nothing, like that of a `package` (F03). |

`details` of a model hold its registered name, and of a collection its name. When the registered name is not static, the entity is made with the name of its binding, and nothing can look it up by name.

`model('Name')` without a schema is a lookup and makes no entity. A variable bound to a lookup stays a `variable`.

**A schema in a local `const`.** In

```ts
function createUserModel(mongoose: typeof import('mongoose')) {
  const schema = new Schema({ name: String });
  schema.index({ name: 1 });
  return mongoose.models.User ?? mongoose.model('User', schema);
}
```

`new Schema({ name: String })` is the `schema` `User.schema`, as if it were written inside the `model` call. This holds when the second argument of the call names a `const` that is declared in the same function, in any block of it, and whose value is `new Schema(…)` or `Schema(…)`.

- **Entity.** Its range is the `new Schema(…)` expression, options included, and it is not exported. Its tokens are left out of the hash of the function, so a changed field changes the schema and not the function. The uses written in it start from it.
- **Link.** The model `USES_SCHEMA` the schema, rule `model-schema`, `resolved`. The evidence is the second argument of the `model` call.
- **Later statements**, such as `schema.index(…)`, `schema.pre(…)`, `schema.plugin(…)` or `applyTenantIsolation(schema)`, stay part of the function. A change to one is a change of the function, with `body`, and not of the schema. It is the same for a module-level schema, where they belong to the file.
- **One schema for two models.** It is one entity, because it is written once. It is named after the model whose call is written first, and both models have `USES_SCHEMA` to it. So a changed field reaches what uses either model. When the first call is removed or its model gets another name, the schema is one `deleted` and one `added`.
- **No entity** for a `let` or `var`, a `const` of an outer function, a parameter, or a local schema that is only used inside another schema. They stay part of the function, as before.

### MongoDB: links

| Found | Link | Status |
| --- | --- | --- |
| `model('Order', OrderSchema)` | Model `USES_SCHEMA` schema, rule `model-schema` | `resolved` |
| A schema used inside another schema | `REFERENCES`, as F04 gives it | `resolved` |
| An operation below on what leads to a model, also through `Order.collection` | `READS` or `WRITES` from the function around it, or the file, rule `model-operation` | `resolved` |
| The same on a lookup, `mongoose.model('Order')` or `mongoose.models.Order`, directly or through a variable | The same link, rule `model-name`. A variable that holds the lookup gets a `REFERENCES` link to the model, with the same rule. | `inferred` |
| An operation on a document (below) | `WRITES`, rule `document-operation` | That of the model |
| An operation on `x.collection('orders')`, directly or through a binding or object member | `READS` or `WRITES` to the `collection`, rule `driver-operation` | `resolved` when `x` comes from a `MongoClient` of `mongodb` or from `mongoose.connection`, else `inferred` |
| Any other use of a model, such as a type or a value passed on | As F04 gives it, with the model as target | `resolved` |

An `x.collection('name')` of unknown origin counts only when an operation below is called on it, and the nearest `package.json` above the file that has dependency fields lists `mongodb` or `mongoose`.

**Firestore** has a `collection('name')` too. When `x` leads to a Firebase package, there is no `collection` and no link, also in a package that lists MongoDB. The Firebase packages are `firebase`, `firebase-admin`, `@google-cloud/firestore` and those of `@firebase/`, with their subpaths. `x` leads to one when it is what a function or class of the package gives, directly, through bindings and object members, or through a chain of calls that starts there, as in `admin.app().firestore()`.

| | Operations |
| --- | --- |
| `READS` | `find`, `findOne`, `findById`, `count`, `countDocuments`, `estimatedDocumentCount`, `distinct`, `exists`, `aggregate`, `where`, `watch` |
| `WRITES` | `create`, `insertOne`, `insertMany`, `insert`, `save`, `bulkSave`, `bulkWrite`, `update`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`, `remove`, `findOneAndUpdate`, `findOneAndReplace`, `findOneAndDelete`, `findOneAndRemove`, `findByIdAndUpdate`, `findByIdAndDelete`, `findByIdAndRemove`, and `aggregate` with a literal `$out` or `$merge` stage |

One operation gives one link. A function that reads and writes has both. Any other member, such as `Order.schema` or a static of the project, gives neither and follows F04.

**Lookup by name.** The candidates are the models with that registered name outside test files: those of the package of the lookup or, when it has none, those of the repository. One gives the link, several are `ambiguous`, none is `unknown-model`. A lookup in a test file sees the models of test files too. A name that is not static is `computed-model`. Each is reported once, at the lookup.

**Documents.** A local `const`, or a `let` or `var` that is never assigned again, stands for a document of a model when its value, with or without `await`, is `new Order(…)`, `Order.create({…})`, or a query that starts with `findOne`, `findById` or a `findOneAnd…` or `findByIdAnd…` operation and whose chain holds nothing but `populate`, `select`, `sort`, `session`, `orFail`, `setOptions` and `exec`. So `lean` and `then` end it. The same holds without a variable, as in `new Order(x).save()`. `save`, `deleteOne`, `remove`, `updateOne` and `replaceOne` on it are writes. Documents are not followed into other functions or callbacks' parameters.

### Evidence, reasons and limitations (FR-13, NFR-06)

- Every link has at least one evidence range, and it lies in the file of its **source** entity, because a range names no file. The other side of a cross-layer match is the range of the target entity: for an endpoint, its route call.
- Middleware of a `use` call in another file has the route call as evidence. Its rule names the kind of call, and F04's link from that other file holds the place. A link has no message of its own, so a text that shows such a link names the file of the middleware, which is the `path` of the target entity.
- An `UnresolvedReference` has its source, the expression cut with `shorten`, one of the reasons above, its range and its candidates, sorted.
- Output holds no other source text (NFR-02), is the same for any order of the input, and is sorted by F05 (NFR-04).

| Limitation | When |
| --- | --- |
| `UNSUPPORTED_HTTP_CLIENT` | A file outside tests imports a value, not only a type, from an unsupported client: `@reduxjs/toolkit/query` and its `/react`, `@apollo/client`, `graphql-request`, `urql`, `@urql/core`, `@trpc/client`, `openapi-fetch`, `swr`, `ky`, `got`, `superagent` or `jquery`; or it uses `XMLHttpRequest`. One for each file and client, with the range of the first import or use. `jquery` counts only with a call of `ajax`, `get`, `post` or `getJSON`. |
| `ROUTER_NOT_MOUNTED` | See "What gives no endpoint" |
| `NO_ENDPOINT_FOUND` | See "Matching a request to an endpoint" |

### `mern-orders` (worked by hand)

`expected.json` gets one more row in base and in head, asked for by F09: `server/test/orders.test.ts`, file, `REQUESTS` `POST /api/orders`, `inferred`. It then has 27 dependencies in each revision.

**Real index, until F10 ships.** The entity keys equal the 30 of `expected.json`. The dependencies are its 27 rows without the three of F10 (`LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE`), so 24. The three extra rows of F04 are gone. Nothing is unresolved and there is no limitation.

**Real comparison, until F10 ships.** `OrderSchema` is a `schema`, `modified` with `schema`. Each revision has these six impacts, all caused by it:

| Distance | Entity | Link | Inferred |
| --- | --- | --- | --- |
| 1 | `Order` | `USES_SCHEMA` | no |
| 2 | `createOrder` | `WRITES` | no |
| 3 | `POST /api/orders` | `HANDLED_BY` | no |
| 4 | `placeOrder` | `REQUESTS` | yes |
| 5 | `Checkout` | `CALLS` | yes |
| 6 | `main.jsx`, file | `REFERENCES` | yes |

`index.html` at distance 7 needs F10's `LOADS_SCRIPT`.

| Factor | Value | Points |
| --- | --- | --- |
| `AFFECTED_ENTITIES` | 6 | 4.20 |
| `DIRECT_DEPENDENTS` | 1 | 1.25 |
| `IMPACT_DISTANCE` | 6 | 20.00 |
| `LAYERS_REACHED` | 2 | 13.33 |
| **Structural impact** | | **38.78** |
| `STRUCTURAL_IMPACT` | 38.78 | 19.39 |
| `CHANGED_INTERFACES` | 1 | 4.00 |
| `ADDED_COMPLEXITY`, `DEPENDENCY_CYCLE` | 0 | 0.00 |
| **Heuristic risk** | | **23.39** |

The report has 1 changed entity, 12 impacts, and 7 base and 7 head entities. The tests are `server/test/orders.test.ts` (rank 1, `POST /api/orders`, distance 3, `inferred`) and `client/test/Checkout.test.tsx` (rank 2, `Checkout`, distance 5, `inferred`). `entitiesWithoutTests` holds the file `main.jsx`.

## Changes to other specs

Made by F11, unless a row says otherwise. They take effect when this spec is approved.

| Where | Change |
| --- | --- |
| SRS §3.3, AC-11 | The wording in decision 0007 |
| F03 | "names it after the composed route" becomes "names it after the route as written in the route call". FR-10 asks for no more. |
| F03, F04, **before F11 is built**, in a pull request of their own (done, #59) | A function assigned to a property of a module-level object of the same file, as in `const UserController = {}; UserController.list = async function (req, res) {…}`, is a `method` named `UserController.list`. Uses of it link to that entity. The pull request amends both specs. |
| F04 | The three extra rows of AC1 and the known limitation about `export default mongoose.model(…)` are gone in a real run. F04 alone still gives them. |
| F05 | A resolver can also replace entities, links and unresolved references of earlier stages (its open question 2). AC16: only the rows of F10 differ. AC1, AC11 and AC13 use `expected.json`: 27 dependencies, and the walk from `OrderSchema` also reaches `orders.test.ts` at distance 4, so it has ten nodes. |
| F06 | Its `mern-orders` table and AC22: kind `schema`, detail kind `schema`. The rule in "A file that was not read" closes its open question 4. A file whose text is the same in both revisions is not `modified` when only its own tokens differ, because a mount elsewhere gave or took an endpoint. The same goes for a function or method in such a file that holds the route call, as in `module.exports = (app) => { app.get(…) }`. For a script that is renamed to another grammar, the hashes of F11's entities are made again with one grammar too, as F06 does for those of F03. An edit inside an inline handler is explained by the detail kinds of a callable. |
| F07 | AC2 and "`mern-orders`": the six rows above for each revision |
| F08 | AC2 and "`mern-orders`": the scores and numbers above |
| F09 | AC2 and "`mern-orders`": the tests above. Its known limitation about reaching a route only by import is gone. |
| `ENGINE_VERSION` | Raised, because indexes differ |
| `CLAUDE.md`, README, `architecture/modules/M03`, `contracts.md` | The new folder, the finished links, and the model looked up by name among what can be inferred |
| F10 | When it ships, the three numbers above become those of `expected.json` |
| F20, F21 | A message about a `USES_MIDDLEWARE` link names the file of the middleware, because the evidence is the route call |
| F12 | The numbers of callables (F07 to F11 of SRS §4.2) include inline handlers |

## Edge cases

| Case | Expected result |
| --- | --- |
| Only a client, or only a server | The entities of the part that exists, no unresolved request in a client without any route, no error |
| A route call in a file with a syntax error elsewhere | Linked as usual |
| A syntax error inside a route call | No endpoint. The `PARSE_ERROR` is in the index. |
| The same method and full path twice | Two endpoints; in one file the second has `#2`. A request to it is `ambiguous`. |
| `router.get('/', list)` mounted at `/api/orders/` | `GET /api/orders` |
| A parameter is renamed, `:id` to `:orderId` | One endpoint deleted and one added (F06) |
| A commented-out mount | The router is not mounted: `ROUTER_NOT_MOUNTED` |
| Two functions of one name in two packages, one being a wrapper | Only calls that lead to the wrapper count |
| A wrapper that calls itself | Following ends |
| `new Schema` from a project class named `Schema` | A `variable`, as before |
| `cache.find('x')` or `list.find(fn)` on a value that is no model | As F04 gives it |
| `res.status(200)`, `map.get('/x')` | As F04 gives it |
| A `collection('x')` of Firebase, in a package without `mongodb` and `mongoose` | Nothing |
| The same in a package that lists one of them, when `x` leads to a Firebase package | Nothing |
| The same when `x` is a parameter, or anything else that cannot be followed | An `inferred` link to a `collection`; see "Known limitations" |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

**Whole path**

- **AC1** (FR-12, FR-13, FR-16) Given the real `mern-orders` at base and head, when `runner index` runs, then the entity keys equal `expected.json`, and the `source, target, type, status` rows equal it except for the three rows of F10. The unresolved list and the diagnostics are empty, and every link has a hand-checked evidence range in the file of its source. Once F10 ships, the sets are equal.
- **AC2** (FR-12, FR-18, FR-21, SRS §3.4) Given the real comparison of `mern-orders`, then the changed entity, the impacts, the scores, the numbers of entities and the tests are as in "`mern-orders`".
- **AC3** (FR-12, FR-21, SRS §3.5) Given that only the `model` call of the model used by the handler changes, then the endpoint is an impact with `inferred` false, and the client function and component are impacts with `inferred` true.

**Express**

- **AC4** (FR-12) Given nested mounts, a `route()` chain with two methods, chained calls, an array of paths, a path from an imported constant, a router mounted twice, `all`, a route directly on the application, a mounted application, `all` in a chain, one path through two applications, slashes at the end, a router held in a class field, one returned by a function and an application passed to a function, then the endpoints have the keys, ranges and details written by hand. `app.get('env')` and `map.get('/x')` give none.
- **AC5** (FR-12, NFR-06, must not) Given a route path and a mount path that are computed, and one that is a regular expression, then there is no endpoint for them and each is `computed-route-path`. Given `use(config.prefix, router)` with a prefix that cannot be read, then the same, and given `use(cors(), router)`, then the endpoints exist. Given a router that nothing mounts, then there is no endpoint, its file keeps the links of F04, and there is one `ROUTER_NOT_MOUNTED` with the number of its route calls. Given a route in a test file, then there is no endpoint and no limitation.
- **AC6** (FR-12) Given each row of the argument table, as the last argument and as an earlier one, then the links, types, rules and sources are as listed, and the file keeps none of F04's links for these uses. Given a callback inside `body('email').custom(…)` that reads a model, then the endpoint `READS` it and the callback is no entity. Given the same function also used elsewhere in the file, then that link stays with that evidence only.
- **AC7** (FR-12) Given `use` calls without a path, with a matching path, with another path, after the route, on a parent before and after the mount, and in the mounting call, then the endpoint has `USES_MIDDLEWARE` links exactly to those that run before it, with the listed rules. Given `/api` and a route under `/apix`, then there is none.
- **AC8** (FR-10) Given an inline handler, an inline middleware in the same call, one in a wrapper and one on a router that is not mounted, then each is a `function` with the name as written, its signature and complexity, and the calls in it start from it. The hash and complexity of the file or function around it do not change when its body does. Given the prefix of the mount changed in another file, then the key of the handler stays and that of the endpoint changes.
- **AC9** (FR-18, FR-19) Given each of these edits alone, then exactly these endpoints are `modified` with `route`: another handler or middleware in a route call (that one, and not its file), an added `router.use(auth)` (those after it), changed middleware in a mounting call (those of that router). Given an edit inside an inline handler, an added `app.use(helmet())`, or comments and layout, then no endpoint is. Given a changed mount path, then each endpoint is one deleted and one added, and the unedited file of the router is not reported, nor the function or method in it that holds the route call.
- **AC10** (FR-18, NFR-06, must not) Given a head whose file that mounts a router has a syntax error in the mounting call, or is too large to be read, then the endpoints of that router are not reported as deleted, and there is a `CHANGE_NOT_FULLY_ANALYZED` for that file. The same holds when the file that breaks only passes the router on, when the syntax error is in `router.use(auth)` above intact routes, and for a `collection` whose only use is in such a file, whose name is a constant of such a file, or whose name, database or collection is only passed on by one. Given that the mount is removed in a file that is read, then they are deleted. Given that the only use of a collection is removed in a file that is read, then the collection is deleted, also when a file that it did not come through was not read.

**HTTP clients**

- **AC11** (FR-12) Given each call of the client table, with a literal, lower-case and constant method and without one, then the method and the link are as expected. Given options from a parameter, then the request is `unknown-method`.
- **AC12** (FR-12) Given a URL from each source listed in "Static values", a query, a fragment, and each way to set an Axios base, also with an absolute URL beside it, then the request is linked to the right endpoint. Given a `let` that is assigned twice, a field that is assigned twice, and two values of `defaults.baseURL`, a cycle of constants and a chain of 11 steps, then it is not linked. Given `a ? b : c` with the same endpoint for both, then it is linked; with two endpoints, then it is `computed-path` with both as candidates.
- **AC13** (FR-12, FR-13) Given one request for each row of the address table, then the link, the reason or the external result is as listed. Given `import.meta.env.VITE_API + '/api/orders'` and exactly one such endpoint, then there is an inferred link; given two, then it is `ambiguous`; given only the endpoint `GET /:id`, then there is none.
- **AC14** (FR-12, FR-13, SRS §3.5, must not) Given two services that have the same method and path and a client whose base URL is unknown, then there is no `REQUESTS` link, and the unresolved reference is `ambiguous` with both endpoints. Given a client with `http://localhost:4000` and `listen(4000)` in one of them, then it is linked to that one. Given that this one does not have the route, then there is no link to the other.
- **AC15** (FR-12) Given the routes `/users/admins`, `/users/:id`, `/files/:id(\\d+)`, `/x/:a?` and `*`, then requests to `/users/admins`, `/users/${id}`, `/Users/admins`, `/files/7`, `/files/${id}`, `/x`, `/users/a/b` and `/user-${id}` give, in this order: `/users/admins`; `/users/:id`; `no-matching-endpoint`, because of the case; `ambiguous` with one candidate; `/files/:id(\\d+)`; `/x/:a?`; `no-matching-endpoint`; `computed-path`. Given the routes `/api/orders` and `/orders/:id`, then requests to `/api/orders?page=${page}`, `/orders/${id}?full=${x}` and `/orders/${id}#${part}` are linked to them, and one to `/api/orders${suffix}?page=1` is `computed-path`.
- **AC16** (FR-12) Given a wrapper with a URL parameter, one with a destructured object, one reached through an exported object and one through two functions, each with two callers, then each caller has a link to its own endpoint only, with its call as evidence, and the wrapper has none. Given a caller with a computed path, then that caller is unresolved. Given a wrapper without callers, then the request in it is `computed-path`. Given a wrapper with `options = {}` that is called without options, then the method is `GET`. Given more than 3 functions, then the request is `computed-path` at the last call followed. Given a wrapper that calls itself, then the run ends.
- **AC17** (FR-12, NFR-06, SRS §3.5) Given a component that sends its request through RTK Query, then the index has one `UNSUPPORTED_HTTP_CLIENT` for the file and no link to the endpoint. Given a file that imports only a type from such a client, then there is none.
- **AC18** (FR-24, SRS AC-11) Given each supertest form with an application of the project, then the test code has an inferred link to the endpoint. Given an application made in the test that mounts a router of the project under another prefix, then the link goes to the endpoint of the project, and no endpoint with that prefix exists. Given two applications with the same path, then the one that is passed is linked.

**MongoDB**

- **AC19** (FR-12) Given each row of the entity table, in ES and CommonJS, with type arguments and with `models.X ||`, then the entities have the listed kind, name, range and details, and every importer of a model is linked to it, also through a barrel file. Given a class named `Schema` and a function named `model` of the project, then nothing is replaced.
- **AC20** (FR-12, FR-18) Given a schema written inside a `model` call, bound to a name or assigned to `module.exports`, when a field is added, then only the `schema` is changed, and not the file. Given a changed registered name of a model that is bound to a name, then only the model is, with `data-access`.
- **AC21** (FR-12) Given each operation of the table on a model, `Order.collection`, an aggregation with and without `$out`, and a function that reads and writes, then the links are as listed and no unresolved reference to them is left, also when a project method has the same name. Given `list.find(fn)` and an unknown member of a model, then there is neither `READS` nor `WRITES`.
- **AC22** (FR-12, FR-13, must not) Given a lookup by name with one definition, one in the package and one elsewhere, two in the repository and none in the package, none at all, only one in a test file, and a name in a variable, then the result is an inferred link to the one, an inferred link to the one of the package, `ambiguous`, `unknown-model`, `unknown-model` and `computed-model`.
- **AC23** (FR-12) Given each form of a document, then `save` on it is a `WRITES`. Given `lean`, a `then` in the chain, a variable that is assigned again, a parameter and a list from `find`, then it is not.
- **AC24** (FR-12) Given native driver calls through a `MongoClient`, through `mongoose.connection`, on a value of unknown origin, through an object of collections, with a computed name, and in a package without MongoDB, then the collection entities, links and statuses are as listed, with nothing for the last two.

**Everything**

- **AC25** (FR-12, NFR-06) Given a repository with only a client and one with only a server, then the index is valid, the requests of the first are not listed as unresolved but counted in one `NO_ENDPOINT_FOUND`, and the endpoints of the second exist.
- **AC26** (FR-13) Given a sample with a hand-counted number of external calls and each replaced reference, then `externalCallCount` equals it, and no call is both linked by F11 and listed as unresolved.
- **AC27** (NFR-01, NFR-02, NFR-04) Given a repository whose files would write a marker when run, a pattern in a route path that takes exponential time, and marker strings in the sources, then no marker is written, the run ends, the output holds no source text beyond the cut expressions, and the same input in another order gives byte-identical JSON.

- **AC28** (FR-18, SRS §3.5) Given a routes file and a model file that are renamed from `.js` to `.ts` without an edit, then no endpoint, inline handler, schema or model is reported. Given one edited handler, then only that one is.
- **AC29** (FR-13) Given a module-level model whose schema is defined twice, and a file whose duplicate names are numbered again, then the unresolved references name the new entities, and there is no `DANGLING_DEPENDENCY`.
- **AC30** (FR-12, FR-13, must not) Given functions that get `mongoose: typeof import('mongoose')`, as a parameter and destructured, one of them with `mongoose.models.User || mongoose.model('User', userSchema)` and one with the lookup `mongoose.models.User`, then there is one `model` named `User` with a `resolved` `USES_SCHEMA` link, and an operation on the lookup is an `inferred` link to it. Given the same with a parameter named `mongoose` that has no type, or another one, then there is no `model`, and no `USES_SCHEMA`, `READS` or `WRITES` link.
- **AC31** (FR-12, FR-18, must not) Given a function that holds `const schema = new Schema({…}, {…})` and gives it to `model('X', schema)`, also after `mongoose.models.X ??` and with the call in an inner block, then there is a `schema` named `X.schema` with the range of the `new Schema` expression, and the model has one `resolved` `USES_SCHEMA` link to it. When a field or an option is changed, then only this schema is `modified`, with `schema`, and not the function, the model or the file. When `schema.index(…)` is added or changed, then only the function is, with `body`. Given one such schema and two models, then there is one `schema`, named after the first, with a link from each model, and a changed field gives one changed entity and impacts through both models. Given a `let`, a `const` of an outer function, a parameter and a schema that is only used inside another one, then there is no `schema` for it and no `USES_SCHEMA` link to it.
- **AC32** (FR-12, must not) Given a package that lists `mongodb` and `firebase-admin`, and `collection('orders')` with an operation on `admin.firestore()`, on `admin.app().firestore()`, on `getFirestore()` of a subpath, on a `new Firestore()` of `@google-cloud/firestore`, and on a `const` and an import that hold one, then there is no `collection` and no link. Given the same call on a parameter `db`, and on a client of `mongodb-legacy`, then there is one `inferred` link each.

## Known limitations

- An environment variable can hold a path as well, such as `http://host/v2`, or point to another service. A link through one can be false. It is always inferred.
- The order of routes is not used for matching. Express gives `/users/admins` to an earlier `/users/:id`; F11 links the literal route.
- A rewrite in a development proxy or web server is not read, so such a request has no matching endpoint.
- Middleware of a router that is mounted earlier at the same prefix also runs for later routers. It is linked only to its own routes. So is the order of `use` calls in different functions.
- `router.param` and error handlers are not linked to endpoints.
- An `app.use(auth)` that is added above routes written directly on `app` does not mark these endpoints as changed, although they are now protected. Only the file is reported as changed. The same holds for `app.use('/api/admin', auth)`, which names no router. The endpoints do get a `USES_MIDDLEWARE` link, so a later change of `auth` affects them.
- `ref` and `populate` between schemas give no link, so a handler that populates users is not affected by the user schema.
- A `pre` or `post` hook, `plugin` or `index` of a schema is a change of the file, or of the function when the schema is a local `const`, and not of the schema. So the impact of such a change does not reach what uses the model.
- A schema in a local `const` that is only used inside another schema has no entity. A change to it is a change of the function around it.
- In a package that lists `mongodb` or `mongoose`, a Firestore database that cannot be followed, such as a parameter `db`, is taken for MongoDB when an operation is called on `db.collection('x')`. The link is false, and always `inferred`.
- A model made by `discriminator`, by Typegoose, or with a `mongoose` that is passed as a parameter without the type `typeof import('mongoose')`, is not found.
- A document that is passed to another function, or to a `then` callback, is not followed.
- An inline handler in a `use` call has no entity, so its calls belong to the file.
- A static of a project that is named like an operation, such as `User.create` in `statics`, is read as the operation.
- Routes of other frameworks, such as NestJS, are not found. Only `NO_ENDPOINT_FOUND` hints at it, when there is no Express route beside them.
- A wildcard route such as `/files/*` is never matched, also when Express would give it the request before `/files/:name`. Counting it as a possible match would make every request of an application with a final `app.get('*')` ambiguous.
- A prefix with a fallback, `process.env.PREFIX || '/api'`, is read as the fallback.

## Open questions

None is BLOCKING. Questions 1 to 4 were decided by the owner on 2027-01-01 and keep their numbers.

1. **Controllers written as `const UserController = {}; UserController.list = async function (req, res) {…}`. Decided:** yes, F03 and F04 are changed for them, in a separate pull request that is merged before F11 is built. F03 makes no entity for such a function today. Six of the seven controllers of VRMS are written like this, so its endpoints would have no handler.
2. **Evidence of middleware in another file. Decided:** it stays the route call, because a range names no file. A message about the link names the file of the middleware. The contracts do not change.
3. **The size of F11. Decided:** it is built in three parts that each merge alone, in this order: MongoDB with the replacing, Express, HTTP clients.
4. **Time. Decided:** the first task of the plan measures LibreChat and GrowthBook. Comparing two revisions of GrowthBook already takes 487 s of the allowed 600 s (F09 follow-up 6).
5. Not blocking (G2): which links the accuracy check finds missing most often. `populate`, schema methods and hooks are the likely ones.

**Decided by the owner on 2027-01-01:** URLs are followed through constants, builders and wrappers; an environment or localhost address can give an inferred link; a model looked up by name is inferred when it is the only one; all middleware that runs before an endpoint is linked; a changed endpoint is one whose route call or router middleware changed; `save` on a loaded document is a write within one function; an inline handler is named after the route as written.
