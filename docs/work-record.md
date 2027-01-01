# Individual work record

Anshara Zahoor, 241802, Section 5C.

## Definition of done

Built and type-checked; rule covered by a test with an independent expected result; reviewed; pipeline green; running in the stack; documented.

## Board

| Story                                      | Acceptance                                             | Depends on | Commit   |
| ------------------------------------------ | ------------------------------------------------------ | ---------- | -------- |
| Director gets a plan that survives a stall | equals exhaustive search on seeded shows               | none       | Module 1 |
| Council sees proof of success or failure   | separate verifier accepts it and rejects tampering     | plan       | Module 1 |
| Artist gets the smallest concession        | equals brute force; original unchanged                 | plan       | Module 1 |
| A command counts exactly once              | 12 parallel openings give one acceptance               | none       | Module 2 |
| Critic can rebuild any version             | restored backup replays without divergence             | journal    | Module 2 |
| Loss reflects visibility                   | sessions kept whole; final set untouched until the end | none       | Module 2 |
| Three desks work independently             | browser journey from opening to publication            | API        | Module 3 |
| The show goes on when a replica fails      | no acknowledged decision lost                          | stack      | Module 4 |

`git log --oneline` links each module to its commit. The tag `baseline` is the supplied starter.

## Self-review

To be completed by the student in her own words: what I checked myself, what I changed, and what I would improve.
