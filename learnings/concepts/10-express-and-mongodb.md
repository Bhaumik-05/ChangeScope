# 10. Express and MongoDB links (F11, in progress)

**Summary:** In a MERN app the most important connections are not normal function calls. F11 teaches the engine about routes, handlers, models and schemas.

## Real-life analogy

In a restaurant, the customer never enters the kitchen. The **waiter** carries the order, the **cook** prepares it, and the **storeroom** has shelves with fixed labels.

| Restaurant | MERN |
| --- | --- |
| Customer | React component |
| Waiter's order slip | HTTP request |
| Line on the menu | Endpoint, `POST /api/orders` |
| Cook | Handler, `createOrder` |
| Shelf | Model, `Order` |
| Shelf label rules | Schema, `OrderSchema` |

## Diagram

```mermaid
flowchart LR
    P["placeOrder"] -.->|"REQUESTS<br/>not started"| E["POST /api/orders"]
    E -->|"HANDLED_BY<br/>works"| C["createOrder"]
    C -->|"WRITES<br/>works"| O["Order"]
    O -->|"USES_SCHEMA<br/>works"| S["OrderSchema"]
```

## Progress

| Part | Status |
| --- | --- |
| 1. MongoDB: schemas, models, collections, reads, writes | Done and in `main` |
| 2. Express: endpoints, mounts, handlers | On the feature branch, T11 to T13 done. Next is T14, middleware added with `use`. |
| 3. HTTP clients: `fetch`, Axios, `supertest` | Not started |

## Example 1: building a full path

The path is split over two files:

```ts
// app.ts
app.use('/api/orders', ordersRouter);
// routes/orders.ts
ordersRouter.post('/', createOrder);
```

F11 joins them: `/api/orders` + `/` gives **`POST /api/orders`**. It is like a postal address: the street is in one file, the house number in another.

## Example 2: read or write?

```ts
Order.find({ paid: true });   // READS
Order.create({ items });      // WRITES
```

## Proven and inferred

`HANDLED_BY` is **resolved**, because imports prove it. `REQUESTS` will be **inferred**: the client only holds the text `'/api/orders'`, and matching text is strong evidence but not proof.

If a path is calculated while the program runs, F11 does not guess. It reports `computed-route-path`.

ChangeScope never connects to the project's database. It only reads the code.

**Where in the code:** `packages/engine/src/resolve/express/` and `packages/engine/src/resolve/mongo/`

**Check yourself:** You edit only `'/api/orders'` in `app.ts`. Which endpoint changed? <details><summary>Answer</summary>The endpoint in <code>routes/orders.ts</code>, although that file was not edited. The old path is deleted and a new one is added.</details>
