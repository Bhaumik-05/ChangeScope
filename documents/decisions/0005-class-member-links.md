# 0005 — Links from a class to its own methods

**Status:** Proposed (F07 spec, 30 December 2026)

The SRS and the F04 spec are not edited until the team accepts this. F07's spec cannot be approved before that.

## Decision

1. A **class component** has a `REFERENCES` link to each of its own methods, its constructor included.
2. **Any other class** has a `REFERENCES` link to its own constructor only. Its other methods are reached through calls.
3. The rule is `member` and the status is `resolved`. The evidence is the range of the method.
4. "Own" is decided by position: the method is written directly in the body of that class. A shared name is never enough. A method of a class nested in a method belongs to the nested class.
5. F04's resolver makes the link, so the graph, the evidence path and every reader treat it like any other. The contracts do not change.

### Wording for SRS §3.3

Added at the end of the row `IMPORTS`, `CALLS`, `REFERENCES`:

> A class component also references each of its own methods, and any other class its own constructor, with rule `member`.

"File containment provides navigation only" stays as it is: this link joins a class and its method, not a file and its contents.

### Wording for the F04 spec

A new row in the table "Which edge":

> | A class component and each of its own methods; any other class and its own constructor. This is not a use: it follows from the declaration. | `REFERENCES` | `member` |

A new row in the table "The source of a link":

> | `member` | The class or class component. The evidence is the range of the method. |

In "Evidence and unresolved references", the first sentence becomes:

> Every dependency has at least one evidence range: the use, the import statement or, for `member`, the method.

A new criterion:

> - **AC17** (FR-11, SRS §3.3) Given a class component with a constructor, a `render` and a function-valued field, then it has one `REFERENCES` with the rule `member` to each. Given an ordinary class with a constructor and a method, then it has one to the constructor and none to the method. Given two classes of one name in a file, and a class nested in a method, then each links only to the methods written in its own body.

Its open question 5 is closed with a reference to this decision.

## Why

- Without the link, impact stops at the method. When `Panel.render` calls a helper that changed, the pages that render `Panel` are not found.
- The shipped resolver links `new Svc()` to `Svc` and not to `Svc.constructor` (checked on a sample). An edit to a constructor therefore reaches none of the code that creates the object.

## Rejected

- A second kind of step in `EvidencePath`: changes the contract, and F07, F08, F09 and F20 would all have to handle it.
- A link to every method of an ordinary class: a change to one method would mark every user of the class.
- No link: impact on class components and constructors is missed.

## What it changes in shipped features

Found by reading the tests that contain a class. The full test run after the change confirms the list.

| Feature | Test or expected result | Effect |
| --- | --- | --- |
| F04 | `test/resolve/jsx.test.ts`, "gives each use the type and rule of the table" | One more row: `Old` → `Old.render` |
| F04 | `test/resolve/calls.test.ts`, "includes `super` of a class of a package" | `links` is no longer empty: `Page` → `Page.constructor` and `Page` → `Page.componentDidMount`. The external count stays 2. |
| F04 | AC1 and the `mern-orders` rows | None: the fixture has no class |
| F05 | All tests and `expected.json` | None: no test data has a class |
| F06 | All tests | None. `detectChanges` reads only `RENDERS` and `IMPORTS` links. |
| F06 | `member`, AC12 and AC13 | Kept as they are. `member` is no longer needed for impact to reach the component, but it is a correct detail kind, and it puts the component at distance 0, so what renders it is at distance 1. An ordinary class is still not reported as changed when its constructor is edited; it becomes an impact. |
| F06 | Spec text: "Nothing links a class component to its own methods", and open question 5 | Out of date. Gets a reference to this decision. |

## Consequences

- A step is added: what renders a class component is two steps from an affected method.
- An edit to a method of a class component makes the component both changed (`member`, F06) and an impact at distance 1 of its method. F08 and F12 decide whether such entities count towards their totals.
- When a constructor changes, code that only refers to the class, such as a type annotation, is reported as affected too.
- More entities are in a dependency cycle, such as a constructor that uses a static member of its own class. Fan-out of these classes grows. Both reach the scores (F08, SRS §3.6) and the features F17, F18 and F20 (F12, SRS §4.2).
- Indexes differ from earlier ones, so `ENGINE_VERSION` is raised with it (see the F06 follow-ups).
- The link is made in a pull request of its own, before F07's tests of it.
