# Engineering decisions

**1. Backward search over (beat, stall used, pose).** Constraint: the plan must survive any single stall at the lowest worst cost. Options: search full histories; search these states. Cost so far does not affect what is possible next, so the smaller state is enough. Both public scores need under 600 states and under 60 ms. Reconsider if a rule starts to depend on older history. A four-cube score with no cues is the worst case measured: 238,000 states and about 15 seconds.

**2. Planning on a separate thread (performance assumption).** Constraint: reads must stay quick while a plan is calculated. Options: main thread; separate service; worker thread. The worker needs no extra deployment. Evidence: read p95 under load is in `evidence`. Reconsider if several directors plan large scores at once, because one worker handles one request at a time.

**3. Cache only finished versions.** Constraint: the newest view must show the acknowledged version on both replicas. The starter cached "the show" and could return the wrong version. Options: delete on write; short expiry; immutable keys. Deleting can race with a slow reader. Immutable keys cost one small indexed query per read. Reconsider if that query becomes the limit.

**4. Advisory lock on the show name, then the row.** Constraint: two first commands for a show with no row. A row lock alone cannot protect a row that does not exist. Evidence: 12 simultaneous openings give one acceptance and 11 conflicts.

**5. Linear lighting model.** The quadratic model had nearly the same selection error (0.15654 against 0.15649). The linear one was chosen by the rule fixed beforehand. Reconsider with data from real lamps.

**6. Meaning of "fresh marks".** The paper can be read in two ways. This release counts all marks cast by the current pose, as the starter does. The other reading counts only marks absent from the previous frame. It is one line in `perform` and one in `Planner.loss`, plus the verifier.
